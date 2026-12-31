import {fullNarration,narrationSignature} from './full-audio.mjs';
import {INSPECTION_MODEL} from './audio-inspection.mjs';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {stat} from 'node:fs/promises';
import {musicSignature,musicTimeline,MUSIC_MODEL} from './music.mjs';
import {randomBytes,randomUUID,timingSafeEqual,createHash} from 'node:crypto';
import {readFile,realpath,mkdir,cp,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {NarrationSession,SAMPLE_SETTINGS,VOICE_GENDERS,previewFingerprint} from './core.mjs';
import {themeTokens,THEME_NAMES} from './themes.mjs';
import {ProductionInputs,DEFAULT_CUT_PAUSE_SECONDS,MAX_ASSET_BYTES,isHiraganaReading,normalizeReview,normalizeBrief,normalizeDraftRecord,bindVoiceChoice,voiceScriptHash,validateAsset,safeText,normalizeBookends,normalizeScriptReadings,isScriptReadingReady,isCutVideo} from './production.mjs';
import {assertScriptOperation,parseScriptParts,FRESH_BRIEF,FRESH_PRESENTATION} from './script-flow.mjs';
import {VoiceSamples} from './samples.mjs';
import {StudioVideo,findRendererRoot,mediaRange} from './video.mjs';
import {VIDEO_TEMPLATES} from './designs.mjs';
import {atomicWrite} from './atomic-write.mjs';
import {preparePromo,promoVisual,promoVoice} from './promo.mjs';
import {captureRecording,normalizeRecording,videoDuration} from './demo-recording.mjs';
import {Cinema} from './cinema.mjs';
import {makeSkillArchive} from '../mcp/skill-archive.mjs';
import {FFMPEG_SKILL_ACTIONS,FFMPEG_SKILL_TARGETS,isPathInside,loadFfmpegSkillModule,normalizeSkillStatus,outputDownloadName,resolveBundledFfmpegDir,validateSkillOutputPath} from './ffmpeg-skill-host.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
async function body(req,limit=2_000_000){let bytes=0,parts=[];for await(const chunk of req){bytes+=chunk.length;if(bytes>limit)throw new Error('BODY_TOO_LARGE');parts.push(chunk);}return JSON.parse(Buffer.concat(parts).toString('utf8'));}
export async function startServer({session,port=6181,startupMode='resume',fixedProjectId,sampleDir=path.join(session.outputDir,'..','voice-samples'),bundledSampleDir=path.join(here,'vendor','voice-samples'),videoRendererRoot,downloadsDir,videoRunner,launcherStatus,musicFactory,recording,hyperframes,ffmpegSkill}) {
  if(!['new','resume'].includes(startupMode))throw new Error('INVALID_STARTUP_MODE');
  const root=session.outputDir,projectsDir=path.join(root,'projects'),pointer=path.join(root,'active-project.json');
  await mkdir(projectsDir,{recursive:true});if(path.dirname(await realpath(projectsDir))!==await realpath(root))throw new Error('INVALID_PROJECT');const projectPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  const projectPath=async id=>{
    if(id==='original')return root;
    if(!projectPattern.test(id))throw new Error('INVALID_PROJECT');
    const target=await realpath(path.join(projectsDir,id)),parent=await realpath(projectsDir);
    if(path.dirname(target)!==parent)throw new Error('INVALID_PROJECT');return target;
  };
  let projectId='original';try{const saved=JSON.parse(await readFile(pointer,'utf8'));await projectPath(saved.id);projectId=saved.id;}catch(error){if(error.code!=='ENOENT')throw new Error('SAVED_PROJECT_INVALID');}
  if(fixedProjectId!==undefined&&(startupMode!=='resume'||!projectPattern.test(fixedProjectId)||projectId!==fixedProjectId))throw new Error('PROJECT_SCOPE_MISMATCH');
  if(startupMode==='new'){
    const id=randomUUID(),destination=path.join(projectsDir,id);await mkdir(destination);
    session=await session.openRelated(destination);projectId=id;await atomicWrite(pointer,JSON.stringify({id}));
  }else if(projectId!=='original')session=await session.openRelated(await projectPath(projectId));
  const rendererRoot=videoRendererRoot||await findRendererRoot(root);
  let production=await ProductionInputs.open(session.outputDir);
  const hadJob=await stat(path.join(session.outputDir,'job.json')).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;});if(!hadJob){await session.setPresentation(FRESH_PRESENTATION);await production.saveBrief(FRESH_BRIEF);await production.savePause(DEFAULT_CUT_PAUSE_SECONDS);}
  let unsavedDraft=null,draftCanceled=false,adoptionError=null;let resumed=hadJob;
  const sourceMediaOptions=rendererRoot?{videoDuration:async(file,signal)=>videoDuration(rendererRoot,await production.assetPath(file),signal)}:{};
  const validateStoryboardMedia=async plan=>{
    const assets=production.status().assets, durations=new Map();
    for(const scene of plan?.scenes||[]){
      const file=scene.videoClip?.file||scene.imageFile;
      if(!file)continue;
      if(!assets.some(asset=>asset.file===file))throw new Error('INVALID_CUT_IMAGE');
      if(scene.videoClip&&sourceMediaOptions.videoDuration){
        if(!durations.has(file))durations.set(file,await sourceMediaOptions.videoDuration(file));
        if(scene.videoClip.endSeconds>durations.get(file)+.05)throw new Error('INVALID_VIDEO_CLIP');
      }
    }
  };
  const recoverAdoption=async()=>{const pending=production.status().authoring?.pendingAdoption;if(!pending)return;const actual=session.rowsHash();if(actual===pending.desiredRowsHash){const {pendingAdoption,...authoring}=production.status().authoring;await production.saveAuthoring(authoring);}else if(actual!==pending.baseRowsHash)adoptionError='ADOPTION_CONFLICT';};
  await recoverAdoption();
  let video=await StudioVideo.open({sourceDir:session.outputDir,rendererRoot,downloadsDir,runner:videoRunner});
  const openPromo=()=>StudioVideo.open({sourceDir:path.join(session.outputDir,'promo'),rendererRoot,downloadsDir,runner:videoRunner});
  let promo=await openPromo();
  let cinema=await new Cinema(session,production).open();
  const filmBusy=()=>cinema.state.running||cinema.locked;
  const filmAction=async(input,remote)=>{
    if(!['status','cancel'].includes(input.op)){
      if(skillBusy||inputBusy||session.busy||video.status(session.revision()).running||promo.state.running||recordingJob)throw new Error('BUSY');
      if(!['catalog','detect'].includes(input.op))production.assertWritable();
    }
    if(remote&&input.op==='cancel'&&!cinema.mcp)throw new Error('NOT_MCP_RENDER');
    return cinema.action(input,remote);
  };
  let mcpAllowed=false,mcpAttached=false,mcpRender=null,mcpGrant=0;
  const promoStatus=()=>({...promo.status(promo.state.result?.revision),hyperframesVersion:hyperframes?.version||null});
  const mcpStatus=()=>({allowed:mcpAllowed,attached:mcpAttached,projectId,ownsRender:!!mcpRender&&mcpRender.target.completion===mcpRender.completion&&mcpRender.target.state.running});
  const samples=await new VoiceSamples([sampleDir,bundledSampleDir]).load();let inputBusy=false,skillController=null,skillBusy=false,sampleProgress=null,bankCanceled=false,bankError=null,narrationStage=null,narrationError=null,narrationCanceled=false;
  const skillOutputs=new Map();
  const getSkillStatus=async()=>{
    const mod=await loadFfmpegSkillModule(ffmpegSkill);
    if(!mod)return {...normalizeSkillStatus(null,false),busy:skillBusy};
    return {...normalizeSkillStatus(await mod.skillStatus(),true),busy:skillBusy};
  };
  const resolveExportedMp4=async(target,input)=>{
    if(target==='video'){
      const saved=video.status(session.revision(),production.finalInputsHash()).result;
      if(!saved)throw new Error('VIDEO_NOT_READY');
      if(input.file&&input.file!==saved.file)throw new Error('STALE_REVISION');
      await video.media(session.revision());
      return {inputPath:await realpath(path.join(session.outputDir,'video',saved.file)),baseFilename:saved.filename||'Narration-Video.mp4'};
    }
    if(target==='promo'){
      const saved=promo.state.result;
      if(!saved)throw new Error('VIDEO_NOT_READY');
      if(input.file&&input.file!==saved.file)throw new Error('STALE_REVISION');
      await promo.media(saved.revision);
      return {inputPath:await realpath(path.join(promo.sourceDir,'video',saved.file)),baseFilename:saved.filename||'product-intro.mp4'};
    }
    if(target==='cinema'){
      const saved=cinema.result;
      if(!saved)throw new Error('VIDEO_NOT_READY');
      if(input.id&&input.id!==saved.id)throw new Error('STALE_REVISION');
      const cinemaRoot=await realpath(cinema.dir),filePath=await realpath(cinema.movie());
      if(!isPathInside(cinemaRoot,filePath))throw new Error('INVALID_VIDEO_PATH');
      return {inputPath:filePath,baseFilename:'studio-film.mp4'};
    }
    throw new Error('INVALID_FFMPEG_SKILL_TARGET');
  };
  let fullAudioCache=null,imageProposal=null,authoringProgress=null;
  let recordingJob=null,recordingResult=null,recordingGrant=null,editGrant=null,editState=null;
  const recordingStatus=()=>({setup:recording?.status()||'unavailable',running:!!recordingJob,...recordingResult,edit:editState});
  let token=randomBytes(32).toString('hex'),instanceId=randomBytes(16).toString('hex'),url;
  const status=()=>{const current=session.status();return {...current,cinema:cinema.info(),mcp:mcpStatus(),promo:promoStatus(),recording:recordingStatus(),authoringProgress:authoringProgress?{...authoringProgress,...(current.progress?.phase?{phase:current.progress.phase}:{})}:null,imageProposal:currentImageProposal(),fullAudioRevision:narrationSignature(current,production.status().pauseSeconds),voiceConfirmed:production.status().voiceConfirmation===previewFingerprint(current.settings)||(production.status().voiceConfirmation===undefined&&current.rows.some(r=>r.audioCurrent)),projectId,video:video.status(current.revision,production.finalInputsHash()),voiceGenders:VOICE_GENDERS,sampleSettings:session.supplier==='openai'?[]:SAMPLE_SETTINGS,titleReadingPreparationRequired:titleReadingPreparationRequired(),rows:current.rows.map(row=>{const ready=row.id===production.status().bookends?.titleRowId?isHiraganaReading(row.speech):isScriptReadingReady(row),candidate={...row,reviewed:row.reviewed&&ready};return {...candidate,readingPreparationRequired:!ready,...production.cutInfo(candidate)};}),skillBusy,busy:session.busy||inputBusy||skillBusy,error:narrationError||bankError||session.error,progress:narrationStage?{...current.progress,phase:narrationStage}:current.progress,instanceId,resumed,adoptionError,unsavedDraft,production:production.status(),productionRevision:production.finalInputsHash(),musicCurrent:production.status().musicEnabled===false||!production.status().music||production.status().music.signature===musicSignature(current),samples:samples.status(),sampleProgress,sampleLibraryTotal:SAMPLE_SETTINGS.length};};
  function makeImageProposal(scenes,rows){
    if(!Array.isArray(scenes)||scenes.length!==rows.length)throw new Error('INVALID_IMAGE_PLAN');
    const assets=production.status().assets,provided=production.status().brief.assetMode==='provided';
    const choices=scenes.map((scene,i)=>{if(scene.caption!==rows[i].caption)throw new Error('STALE_STORYBOARD');const file=scene.imageFile||'',prompt=safeText(scene.imagePrompt||'',3000),references=scene.imageReferences||[];if(file&&!assets.some(a=>a.file===file&&/\.(png|jpe?g|webp)$/.test(file)))throw new Error('INVALID_CUT_IMAGE');if(file&&prompt||provided&&prompt||!Array.isArray(references)||references.length>3||references.some(f=>!assets.some(a=>a.file===f&&/\.(png|jpe?g|webp)$/.test(f))))throw new Error('INVALID_IMAGE_PLAN');return {id:rows[i].id,caption:rows[i].caption,imageFile:file,imagePrompt:prompt,imageReferences:references,reason:safeText(scene.imageReason|| (file?'提供素材を使用':prompt?'内容に合う画像を新規作成':'文字と図解で構成'),500)};});
    return {id:randomUUID(),revision:session.revision(),productionRevision:production.finalInputsHash(),scenes:choices};
  }
  function currentImageProposal(){
    if(production.status().finalization)return null;
    const saved=imageProposal||production.status().imageProposal;
    if(saved&&(saved.revision!==session.revision()||saved.productionRevision!==production.finalInputsHash()||!imageProposal)){
      imageProposal=null;
      try{const scenes=saved.scenes.filter(s=>session.status().rows.some(r=>r.id===s.id&&r.caption===s.caption&&!isCutVideo(production.cutMedia(r)?.file))),targets=scenes.map(s=>session.status().rows.find(r=>r.id===s.id));
        if(scenes.length){const checked=makeImageProposal(scenes.map(s=>({...s,imageReason:s.reason})),targets);imageProposal={...checked,...(saved.revision===checked.revision&&saved.productionRevision===checked.productionRevision?{id:saved.id}:{}),scenes:checked.scenes.map((s,i)=>({...s,...(scenes[i].generationPrompt?{generationPrompt:safeText(scenes[i].generationPrompt,3000)}:{})}))};}
      }catch{}
    }
    if(!imageProposal){const rows=session.status().rows.filter(r=>r.id!==production.status().bookends?.titleRowId),scenes=production.status().brief.storyboard?.scenes;if(rows.length&&scenes?.length===rows.length&&rows.some(r=>!production.cutMedia(r)&&production.imagePlan(r)))try{const remaining=rows.map((row,index)=>({row,scene:scenes[index]})).filter(({row})=>!isCutVideo(production.cutMedia(row)?.file));imageProposal=makeImageProposal(remaining.map(({row,scene})=>production.cutImage(row)?{...scene,imageFile:production.cutImage(row).file,imagePrompt:'',imageReferences:[]}:scene),remaining.map(({row})=>row));}catch{}}
    return imageProposal;
  }
  async function queueImageCandidates(scenes){
    const prior=currentImageProposal(),targets=scenes.map(s=>session.status().rows.find(r=>r.id===s.id));
    const prepared=makeImageProposal(scenes.map(s=>({...s,imagePrompt:'',imageReferences:[],imageReason:s.reason})),targets);
    imageProposal={...prepared,scenes:[...(prior?.scenes||[]).filter(s=>!scenes.some(c=>c.id===s.id)),...prepared.scenes.map((s,i)=>({...s,...(scenes[i].generationPrompt?{generationPrompt:scenes[i].generationPrompt}:{})}))]};
    await production.saveImageProposal(imageProposal);
  }
  async function musicDependency(){if(musicFactory)return;if(!rendererRoot)throw new Error('VIDEO_RENDERER_UNAVAILABLE');await stat(path.join(rendererRoot,'node_modules','@remotion','compositor-win32-x64-msvc',process.platform==='win32'?'ffprobe.exe':'ffprobe'));}
  async function createMusic(direction){
    const current={...session.status(),pauseSeconds:production.status().pauseSeconds,bookends:production.ending()};musicTimeline(current);direction=safeText(direction||'',2000);await musicDependency();
    const result=musicFactory?await musicFactory({current,direction}):await session.generateMedia('music',{current,direction});
    if(narrationCanceled)throw new Error('CANCELED');
    const extension=result.extension==='wav'?'.wav':'.mp3';
    await production.addAsset('生成BGM-'+Date.now()+extension,result.bytes,{origin:'generated-music'});
    const file=createHash('sha256').update(result.bytes).digest('hex')+extension;let durationSeconds=result.durationSeconds;
    if(!musicFactory){const probe=path.join(rendererRoot,'node_modules','@remotion','compositor-win32-x64-msvc',process.platform==='win32'?'ffprobe.exe':'ffprobe');try{const decoded=await promisify(execFile)(probe,['-v','error','-show_format','-of','json',path.join(session.outputDir,'materials',file)],{windowsHide:true,maxBuffer:1024*1024});durationSeconds=Number(JSON.parse(decoded.stdout).format.duration);}catch{throw new Error('MUSIC_DECODE_FAILED');}}
    await production.saveMusic({file,signature:musicSignature(current),direction,model:result.model??MUSIC_MODEL,durationSeconds,level:.16});
  }
  const switchProject=async(id,{fresh=false}={})=>{
    const outputDir=await projectPath(id),next=await session.openRelated(outputDir,{fresh});
    const nextProduction=await ProductionInputs.open(outputDir),nextVideo=await StudioVideo.open({sourceDir:outputDir,rendererRoot,downloadsDir,runner:videoRunner});
    await atomicWrite(pointer,JSON.stringify({id}));session=next;production=nextProduction;video=nextVideo;projectId=id;bankError=null;sampleProgress=null;narrationError=null;narrationStage=null;narrationCanceled=false;
    skillOutputs.clear();imageProposal=null;fullAudioCache=null;token=randomBytes(32).toString('hex');instanceId=randomBytes(16).toString('hex');unsavedDraft=null;resumed=!fresh;adoptionError=null;promo=await openPromo();cinema=await new Cinema(session,production).open();recordingResult=null;editState=null;allowMcp(false);await recoverAdoption();
  };
  const titleReadingPreparationRequired=()=>{
    const current=session.status(),{brief,bookends}=production.status(),prepared=brief.titleReading;
    const row=current.rows.find(r=>r.id===bookends?.titleRowId);
    if(brief.openingTitleRequired&&current.rows.length&&(!row?.caption?.trim()||!isHiraganaReading(row.speech)))return true;
    return !!(prepared?.caption===current.title&&!(row?.caption===prepared.caption&&isHiraganaReading(row.speech)));
  };
  const assertReadyReadings=ids=>{if((ids===undefined||ids.includes(production.status().bookends?.titleRowId))&&titleReadingPreparationRequired())throw new Error('TITLE_READING_REQUIRED');for(const row of session.status().rows.filter(r=>ids===undefined||ids.includes(r.id))){if(row.id===production.status().bookends?.titleRowId){if(!isHiraganaReading(row.speech))throw new Error('HIRAGANA_READING_REQUIRED');}else normalizeScriptReadings(row.caption,[row]);}};
  const assertAdopted=()=>{if(production.status().authoring?.pendingAdoption)throw new Error('ADOPTION_CONFLICT');const brief=production.status().brief,body=session.status().rows.filter(r=>r.id!==production.status().bookends?.titleRowId).map(r=>r.caption).join('\n');if(brief.scriptEdited===true&&parseScriptParts(brief.script).join('\n')!==body)throw new Error('SCRIPT_ADOPTION_REQUIRED');};
  let previewEpoch=0;
  const startPreviewVideo=async()=>{
    const epoch=previewEpoch;
    assertReadyReadings();
    if(session.status().rows.some(row=>row.audioCurrent&&!row.listenedCurrent&&row.audioReview?.status==='needs_listening'))throw new Error('AUDIO_LISTEN_REQUIRED');
    assertAdopted();production.assertNoCorrections();production.assertNoPendingImages(session.status());production.assertBookends(session.status());production.assertMusicCurrent(session.status());
    const manifest=await session.exportPreviewManifest({persist:false}),inputsHash=production.finalInputsHash();
    await atomicWrite(path.join(session.outputDir,'narration-preview-manifest.json'),JSON.stringify({...manifest,productionRevision:inputsHash},null,2));
    if(epoch!==previewEpoch)throw new Error('CANCELED');
    return video.start({revision:session.revision(),title:session.status().title,preview:true,inputsHash});
  };
  const reviewedManifest=async()=>{assertAdopted();assertReadyReadings();if(session.busy||inputBusy)throw new Error('BUSY');production.assertNoCorrections();production.assertCutsConfirmed(session.status().rows);production.assertFinalization(session.status());return session.exportManifest();};
  const startPromo=async input=>{
    if(skillBusy||session.busy||inputBusy||video.state.running||promo.state.running)throw new Error('BUSY');
    if(input.projectId!==projectId||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
    inputBusy=true;
    try{
      const draft=await preparePromo(promo.sourceDir,input,production,rendererRoot,!!hyperframes,{
        planDirection:async script=>(await session.planScenarioDirection({script,voiceMode:'manual'})).direction,
        generateMusic:options=>musicFactory?musicFactory(options):session.generateMedia('music',options),
        ...(musicFactory?{inspectMusic:(_target,result)=>result.durationSeconds}:{}),
      });
      return {...promo.start({...draft,promo:true}),renderer:draft.renderer};
    }
    finally{inputBusy=false;}
  };
  const assertRecordingIdle=()=>{
    if(skillBusy||inputBusy||session.busy||video.state.running||promo.state.running)throw new Error('BUSY');
    production.assertWritable();
  };
  const startRecording=input=>{
    assertRecordingIdle();
    if(input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
    if(!recording?.chromium)throw new Error('RECORDING_SETUP_REQUIRED');
    const target=normalizeRecording(input).url;
    if(target.origin===url)throw new Error('INVALID_RECORDING_URL');
    const controller=new AbortController(),owner=production;
    recordingJob=controller;recordingResult=null;inputBusy=true;
    void (async()=>{
      try{
        const {bytes,...metadata}=await captureRecording({input,chromium:recording.chromium,rendererRoot,outputDir:session.outputDir,signal:controller.signal});
        controller.signal.throwIfAborted();
        const name='操作録画-'+new Date().toISOString().replace(/[:.]/g,'-')+'.mp4';
        await owner.addAsset(name,bytes,{origin:'operation-recording',recording:metadata});
        recordingResult={asset:createHash('sha256').update(bytes).digest('hex')+'.mp4'};
      }catch(error){recordingResult={error:controller.signal.aborted?'CANCELED':/^[A-Z][A-Z_]+$/.test(error.message)?error.message:'RECORDING_FAILED'};}
      finally{inputBusy=false;recordingJob=null;recordingGrant=null;}
    })();
    return recordingStatus();
  };
  const startRecordingEdit=input=>{
    assertRecordingIdle();
    if(input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
    if(input.sendOperationNamesToGemini!==true)throw new Error('RECORDING_EDIT_CONSENT_REQUIRED');
    if(!session.status().keyConfigured)throw new Error('API_KEY_REQUIRED');
    const asset=production.status().assets.find(a=>a.file===input.file&&a.recording);
    if(!asset)throw new Error('INVALID_RECORDING_ASSET');
    editState={running:true,file:asset.file};
    inputBusy=true;
    void (async()=>{
      try{editState={file:asset.file,cuts:await session.editRecording(asset.recording,asset.file)};}
      catch(error){editState={file:asset.file,error:/^[A-Z][A-Z_]+$/.test(error.message)?error.message:'RECORDING_EDIT_FAILED'};}
      finally{inputBusy=false;editGrant=null;}
    })();
    return recordingStatus();
  };
  const allowMcp=allowed=>{
    if(recordingGrant===mcpGrant)recordingJob?.abort();
    if(editGrant===mcpGrant)session.cancel();
    if(cinema.mcp)cinema.cancel();mcpGrant+=1;mcpAllowed=allowed;mcpAttached=false;
    if(mcpRender&&mcpRender.target.completion===mcpRender.completion)mcpRender.target.cancel();
    mcpRender=null;
  };
  const trackMcpRender=(target,result,grant)=>{
    if(result.started){
      if(grant!==mcpGrant)target.cancel();
      else mcpRender={target,completion:target.completion};
    }
  };
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try{
      if(req.headers.host!==new URL(url).host)return json(res,403,{error:'INVALID_HOST'});
      const route=new URL(req.url,url).pathname;
      if(req.headers.origin&&req.headers.origin!==url)return json(res,403,{error:'FOREIGN_ORIGIN'});
      if(req.method==='GET'){
        if(route==='/mcp-guide.html'){
          const bytes=await readFile(path.join(here,'ui','mcp-guide.html'));
          res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(bytes);
        }
        if(route==='/narrated-video-production.zip'){
          const bytes=await makeSkillArchive(path.join(here,'..'));
          res.setHeader('Content-Type','application/zip');
          res.setHeader('Content-Disposition','attachment; filename="narrated-video-production.zip"');return res.end(bytes);
        }
        if(route==='/api/cinema-video'){
          if(!cinema.result||new URL(req.url,url).searchParams.get('id')!==cinema.result.id)return json(res,404,{error:'VIDEO_NOT_READY'});
          const file=cinema.movie(),size=(await stat(file)).size;
          let range;try{range=mediaRange(req.headers.range,size)}catch{res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end()}
          const start=range?.start??0,end=range?.end??size-1;
          res.setHeader('Content-Type','video/mp4');res.setHeader('Accept-Ranges','bytes');
          if(new URL(req.url,url).searchParams.has('download'))res.setHeader('Content-Disposition','attachment; filename="studio-film.mp4"');
          if(range.partial)res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size);
          res.writeHead(range.partial?206:200,{'Content-Length':end-start+1});
          const {createReadStream}=await import('node:fs');const stream=createReadStream(file,{start,end});res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);return;
        }
        if(route==='/api/promo-video'){
          if(!promo.state.result)return json(res,404,{error:'VIDEO_NOT_READY'});
          const {bytes}=await promo.media(promo.state.result.revision);
          const range=mediaRange(req.headers.range,bytes.length);
          if(range===null){res.writeHead(416,{'Content-Range':'bytes */'+bytes.length});return res.end();}
          res.setHeader('Content-Type','video/mp4');
          res.setHeader('Accept-Ranges','bytes');
          if(new URL(req.url,url).searchParams.has('download'))res.setHeader('Content-Disposition','attachment; filename="product-intro.mp4"');
          if(range){const {start,end}=range;res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${bytes.length}`,'Content-Length':end-start+1});return res.end(bytes.subarray(start,end+1));}
          res.setHeader('Content-Length',bytes.length);return res.end(bytes);
        }
        if(['/narration-guide.pdf','/narration-api-guide.pdf','/narration-openai-guide.pdf'].includes(route)){
          if(!rendererRoot)return json(res,404,{error:'MANUAL_NOT_FOUND'});
          let bytes;try{bytes=await readFile(path.join(rendererRoot,'docs',route.slice(1)));}catch(error){if(error.code==='ENOENT')return json(res,404,{error:'MANUAL_NOT_FOUND'});throw error;}
          res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Length',bytes.length);
          res.setHeader('Content-Disposition','inline; filename="'+route.slice(1)+'"');
          return res.end(bytes);
        }
        if(route==='/api/bootstrap')return json(res,200,{token,instanceId});
        if(route==='/api/status')return json(res,200,{...status(),audioInspection:{available:true,model:INSPECTION_MODEL,maxAudioBytes:10_000_000}});
        if(route==='/api/ffmpeg-skill/status')return json(res,200,await getSkillStatus());
        if(route==='/api/ffmpeg-skill-output'){
          const params=new URL(req.url,url).searchParams,id=params.get('id')||'';
          if(!/^[a-f0-9-]{36}$/.test(id)||!skillOutputs.has(id))return json(res,404,{error:'VIDEO_NOT_FOUND'});
          const entry=skillOutputs.get(id),projectRoot=await realpath(session.outputDir);
          const actual=await realpath(entry.path).catch(()=>null);
          if(!actual||actual!==entry.path||!isPathInside(projectRoot,actual))return json(res,404,{error:'VIDEO_NOT_FOUND'});
          const size=(await stat(actual)).size;
          let range;try{range=mediaRange(req.headers.range,size);}catch{res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end();}
          const start=range.start,end=range.end;
          res.setHeader('Content-Type','video/mp4');res.setHeader('Accept-Ranges','bytes');
          if(params.has('download'))res.setHeader('Content-Disposition',`attachment; filename="ffmpeg-skill-output.mp4"; filename*=UTF-8''${encodeURIComponent(entry.filename)}`);
          if(range.partial)res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size);
          res.writeHead(range.partial?206:200,{'Content-Length':end-start+1});
          const {createReadStream}=await import('node:fs');const stream=createReadStream(actual,{start,end});res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);return;
        }
        if(route==='/api/production')return json(res,200,production.status());
        if(route==='/api/themes')return json(res,200,await Promise.all(THEME_NAMES.map(themeTokens)));
        if(route==='/api/launcher-status'&&launcherStatus)return json(res,200,launcherStatus);
        if(route==='/api/designs')return json(res,200,VIDEO_TEMPLATES);
        if(route==='/api/full-audio'){
          const current=session.status(),params=new URL(req.url,url).searchParams,signature=narrationSignature(current,production.status().pauseSeconds);
          if(params.get('revision')!==current.revision||(params.has('audio')&&params.get('audio')!==signature))throw new Error('STALE_REVISION');
          if(session.busy||inputBusy)throw new Error('BUSY');
          if(!fullAudioCache||fullAudioCache.signature!==signature){const bytes=await fullNarration(current,session.outputDir,production.status().pauseSeconds);fullAudioCache={signature,bytes};}
          const bytes=fullAudioCache.bytes;let range;try{range=mediaRange(req.headers.range,bytes.length);}catch{res.writeHead(416,{'Content-Range':`bytes */${bytes.length}`});return res.end();}
          res.setHeader('Content-Type','audio/wav');res.setHeader('Accept-Ranges','bytes');res.setHeader('Content-Length',range.end-range.start+1);if(range.partial)res.setHeader('Content-Range',`bytes ${range.start}-${range.end}/${bytes.length}`);res.writeHead(range.partial?206:200);return res.end(bytes.subarray(range.start,range.end+1));
        }
        if(route==='/api/audio-download'){
          if(video.status(session.revision()).result?.reviewState==='pending'){if(!status().video.result)throw new Error('STALE_AUDIO_MANIFEST');production.assertNoCorrections();production.assertMusicCurrent(session.status());}else production.assertFinalization(session.status());const {bytes,result}=await video.media(session.revision(),'audio');res.setHeader('Content-Type','audio/mp4');res.setHeader('Content-Length',bytes.length);res.setHeader('Content-Disposition',`attachment; filename="Narration-Audio.m4a"; filename*=UTF-8''${encodeURIComponent(result.filename)}`);return res.end(bytes);
        }
        if(route==='/api/manifest')return json(res,200,await reviewedManifest());
        if(route==='/api/video-download'||/^\/video\/[a-f0-9]{64}\.mp4$/.test(route)){
          if(video.status(session.revision()).result?.reviewState==='pending'){if(!status().video.result)throw new Error('STALE_AUDIO_MANIFEST');production.assertNoCorrections();production.assertMusicCurrent(session.status());}else production.assertFinalization(session.status());const {bytes,result}=await video.media(session.revision());
          if(route!=='/api/video-download'&&route!=='/video/'+result.file)return json(res,404,{error:'VIDEO_NOT_FOUND'});
          let range;try{range=mediaRange(req.headers.range,bytes.length);}catch{res.writeHead(416,{'Content-Range':`bytes */${bytes.length}`});return res.end();}
          res.setHeader('Content-Type','video/mp4');res.setHeader('Accept-Ranges','bytes');res.setHeader('Content-Length',range.end-range.start+1);
          if(route==='/api/video-download')res.setHeader('Content-Disposition',`attachment; filename="Narration-Video.mp4"; filename*=UTF-8''${encodeURIComponent(result.filename)}`);
          if(range.partial)res.setHeader('Content-Range',`bytes ${range.start}-${range.end}/${bytes.length}`);
          res.writeHead(range.partial?206:200);return res.end(bytes.subarray(range.start,range.end+1));
        }
        if(route==='/script-flow.mjs'){res.setHeader('Content-Type','text/javascript; charset=utf-8');return res.end(await readFile(path.join(here,'script-flow.mjs')));}
        if(route==='/cinema-timing.mjs'){res.setHeader('Content-Type','text/javascript; charset=utf-8');return res.end(await readFile(path.join(here,'cinema-timing.mjs')));}
        if(route==='/motion.mjs'){res.setHeader('Content-Type','text/javascript; charset=utf-8');return res.end(await readFile(path.join(here,'motion.mjs')));}
        const assets={'/cinema-panel.mjs':'cinema-panel.mjs','/ffmpeg-skill.mjs':'ffmpeg-skill.mjs','/':'index.html','/app.mjs':'app.mjs','/promo-tools.mjs':'promo-tools.mjs','/style.css':'style.css'};
        if(assets[route]){res.setHeader('Content-Type',route==='/'?'text/html; charset=utf-8':route.endsWith('.mjs')?'text/javascript; charset=utf-8':'text/css; charset=utf-8');return res.end(await readFile(path.join(here,'ui',assets[route])));}
        if(/^\/samples\/[a-f0-9]{64}\.wav$/.test(route)){res.setHeader('Content-Type','audio/wav');return res.end(await samples.read(route.slice(9,-4)));}
        if(route==='/api/music-audio'){const music=production.status().music;if(!music)return json(res,404,{error:'MUSIC_REQUIRED'});production.assertMusicCurrent(session.status());res.setHeader('Content-Type',music.file.endsWith('.wav')?'audio/wav':'audio/mpeg');return res.end(await production.readAsset(music.file));}
        if(['/api/recording-media','/api/cut-media'].includes(route)){
          const file=new URL(req.url,url).searchParams.get('file');
          if(!production.status().assets.some(asset=>asset.file===file&&(route==='/api/recording-media'?asset.recording:isCutVideo(asset.file))))return json(res,404,{error:'ASSET_NOT_FOUND'});
          const bytes=await production.readAsset(file);
          let range;try{range=mediaRange(req.headers.range,bytes.length);}catch{res.writeHead(416,{'Content-Range':`bytes */${bytes.length}`});return res.end();}
          res.setHeader('Content-Type',file.endsWith('.webm')?'video/webm':'video/mp4');res.setHeader('Accept-Ranges','bytes');res.setHeader('Content-Length',range.end-range.start+1);
          if(range.partial)res.setHeader('Content-Range',`bytes ${range.start}-${range.end}/${bytes.length}`);
          res.writeHead(range.partial?206:200);return res.end(bytes.subarray(range.start,range.end+1));
        }
        if(route.startsWith('/materials/')){const file=route.slice(11),asset=production.status().assets.find(a=>a.file===file);if(!asset)return json(res,404,{error:'ASSET_NOT_FOUND'});res.setHeader('Content-Type','application/octet-stream');res.setHeader('Content-Disposition','attachment');return res.end(await production.readAsset(file));}
        if(/^\/audio\/[a-f0-9]{64}\.wav$/.test(route)){
          const file=route.slice(7);if(!session.status().rows.some(r=>r.audio?.file===file||r.audioReview?.previous?.file===file))return json(res,404,{error:'AUDIO_NOT_FOUND'});
          const target=await realpath(path.join(session.outputDir,'audio',file)),root=await realpath(path.join(session.outputDir,'audio'));
          if(path.dirname(target)!==root)return json(res,404,{error:'AUDIO_NOT_FOUND'});
          res.setHeader('Content-Type','audio/wav');return res.end(await readFile(target));
        }
        return json(res,404,{error:'NOT_FOUND'});
      }
      if(req.method!=='POST')return json(res,405,{error:'METHOD_NOT_ALLOWED'});
      const supplied=Buffer.from(String(req.headers['x-narration-token']||'')),expected=Buffer.from(token);
      if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))return json(res,403,{error:'CSRF_TOKEN_REQUIRED'});
      if(route==='/api/cinema'||route==='/api/supplier'){
        if(!String(req.headers['content-type']||'').startsWith('application/json'))throw new Error('JSON_REQUIRED');
        const data=await body(req,180000);if(token!==expected.toString()||data.projectId!==projectId)throw new Error('STALE_REVISION');
        if(route==='/api/cinema')return json(res,200,await filmAction(data,false));
        if(skillBusy||filmBusy()||inputBusy||session.busy||video.state.running||promo.state.running||recordingJob)throw new Error('BUSY');
        production.assertWritable();
        if(data.revision!==session.revision())throw new Error('STALE_REVISION');
        await session.selectSupplier(data.supplier);return json(res,200,status());
      }
      if(filmBusy()&&!['/api/mcp-action','/api/mcp-access','/api/cancel'].includes(route))throw new Error('BUSY');
      if(['/api/ffmpeg-skill/install','/api/ffmpeg-skill/run'].includes(route)){
        if(req.headers.origin!==url)return json(res,403,{error:'FFMPEG_SKILL_BROWSER_ONLY'});
        if(!String(req.headers['content-type']||'').startsWith('application/json'))return json(res,415,{error:'JSON_REQUIRED'});
        const input=await body(req,16_000);
        if(token!==expected.toString())return json(res,403,{error:'CSRF_TOKEN_REQUIRED'});
        if(input.projectId!==projectId)throw new Error('STALE_REVISION');
        if(skillBusy||inputBusy||session.busy||video.state.running||promo.state.running||filmBusy()||recordingJob)throw new Error('BUSY');
        skillBusy=true;
        skillController=new AbortController();
        const {signal}=skillController;
        try{
          const mod=await loadFfmpegSkillModule(ffmpegSkill);
          if(!mod)throw new Error('FFMPEG_SKILL_UNAVAILABLE');
          if(route==='/api/ffmpeg-skill/install'){
            if(input.consent!==true)throw new Error('FFMPEG_SKILL_INSTALL_CONSENT_REQUIRED');
            const currentStatus=normalizeSkillStatus(await mod.skillStatus(),true);
            if(!currentStatus.supported)throw new Error('FFMPEG_SKILL_UNSUPPORTED');
            try{
              signal.throwIfAborted();
              const installed=await mod.installSkill({signal});
              return json(res,200,{...normalizeSkillStatus(installed,true),busy:false});
            }catch(error){
              if(signal.aborted)throw new Error("CANCELED");
              const code=String(error?.message||'');
              throw new Error(/^[A-Z][A-Z_]+$/.test(code)?code:'FFMPEG_SKILL_INSTALL_FAILED');
            }
          }
          const {target,action}=input;
          if(!FFMPEG_SKILL_TARGETS.includes(target))throw new Error('INVALID_FFMPEG_SKILL_TARGET');
          if(!FFMPEG_SKILL_ACTIONS.includes(action))throw new Error('INVALID_FFMPEG_SKILL_ACTION');
          const currentStatus=normalizeSkillStatus(await mod.skillStatus(),true);
          if(!currentStatus.supported)throw new Error('FFMPEG_SKILL_UNSUPPORTED');
          if(!currentStatus.installed)throw new Error('FFMPEG_SKILL_NOT_INSTALLED');
          const {inputPath,baseFilename}=await resolveExportedMp4(target,input);
          if(!isPathInside(await realpath(session.outputDir),inputPath))throw new Error('INVALID_VIDEO_PATH');
          const ffmpegDir=await resolveBundledFfmpegDir({rendererRoot,hyperframes});
          try{
            signal.throwIfAborted();
            const result=await mod.runSkill(inputPath,action,{ffmpegDir,signal});
            const summary=safeText(String(result?.summary||''),2000);
            const report=result?.report&&typeof result.report==='object'?result.report:undefined;
            let output;
            if(action!=='check'||result?.output){
              const verified=await validateSkillOutputPath({outputPath:result?.output,inputPath,projectRoot:session.outputDir});
              const outputId=randomUUID(),filename=outputDownloadName(baseFilename,action);
              skillOutputs.set(outputId,{path:verified.path,filename,action,target,bytes:verified.bytes,createdAt:new Date().toISOString()});
              output={id:outputId,url:'/api/ffmpeg-skill-output?id='+outputId,downloadUrl:'/api/ffmpeg-skill-output?id='+outputId+'&download=1',filename,path:verified.path,bytes:verified.bytes};
            }
            return json(res,200,{target,action,summary,...(report!==undefined?{report}:{}),...(output?{output}:{})});
          }catch(error){
            if(signal.aborted)throw new Error("CANCELED");
            const code=String(error?.message||'');
            if(code.includes('音声トラックがありません'))throw new Error('FFMPEG_SKILL_NO_AUDIO');
            throw new Error(/^[A-Z][A-Z_]+$/.test(code)?code:'FFMPEG_SKILL_RUN_FAILED');
          }
        }finally{skillController=null;skillBusy=false;}
      }
      if(['/api/mcp-access','/api/mcp-action','/api/promo'].includes(route)){
        if(!String(req.headers['content-type']||'').startsWith('application/json'))return json(res,415,{error:'JSON_REQUIRED'});
        const input=await body(req,180_000);
        if(token!==expected.toString())return json(res,403,{error:'CSRF_TOKEN_REQUIRED'});
        if(route==='/api/promo')return json(res,202,await startPromo(input));
        if(route==='/api/mcp-access'){
          if(req.headers.origin!==url||typeof input.enabled!=='boolean'||input.projectId!==projectId)return json(res,403,{error:'MCP_BROWSER_APPROVAL_REQUIRED'});
          allowMcp(input.enabled);return json(res,200,status());
        }
        if(req.headers.origin)return json(res,403,{error:'MCP_LOCAL_CLIENT_ONLY'});
        if(!mcpAllowed)return json(res,403,{error:'MCP_ENABLE_IN_STUDIO'});
        mcpAttached=true;
        if(input.action==='project'){
          return json(res,200,{app:'ナレーション動画メーカー',supplier:session.supplier,keyConfigured:session.status().keyConfigured,cinema:cinema.info(),projectId,title:session.status().title,revision:session.revision(),productionRevision:production.finalInputsHash(),assets:production.status().assets.filter(a=>promoVisual.test(a.file)||promoVoice.test(a.file)).map(({file,name,recording:metadata})=>({file,name,...(metadata?{recording:metadata}:{})})),watermarkEnabled:production.status().watermarkEnabled,video:video.status(session.revision(),production.finalInputsHash()),promo:promoStatus(),recording:recordingStatus()});
        }
        if(input.projectId!==projectId||input.productionRevision!==production.finalInputsHash()||input.revision!==session.revision())throw new Error('STALE_REVISION');
        const grant=mcpGrant;
        if(input.action==='cinema')return json(res,200,await filmAction(input,true));
        if(skillBusy||filmBusy())throw new Error('BUSY');
        if(input.action==='recording'){
          const result=startRecording(input);recordingGrant=grant;return json(res,202,result);
        }
        if(input.action==='recording-edit'){
          const result=startRecordingEdit(input);editGrant=grant;return json(res,202,result);
        }
        if(input.action==='promo'){
          const result=await startPromo(input);trackMcpRender(promo,result,grant);return json(res,202,result);
        }
        if(input.action==='preview'){
          if(skillBusy||session.busy||inputBusy||video.state.running||promo.state.running)throw new Error('BUSY');
          inputBusy=true;
          try{
            const result=await startPreviewVideo();
            trackMcpRender(video,result,grant);
            return json(res,202,result);
          }finally{inputBusy=false;}
        }
        return json(res,400,{error:'INVALID_MCP_ACTION'});
      }
      if(route==='/api/project')return json(res,404,{error:'NOT_FOUND'});
      if(['/api/recording-setup','/api/recording','/api/recording-edit'].includes(route)){
        if(req.headers.origin!==url)return json(res,403,{error:'RECORDING_BROWSER_ONLY'});
        if(!String(req.headers['content-type']||'').startsWith('application/json'))return json(res,415,{error:'JSON_REQUIRED'});
        const input=await body(req,16_000);
        if(token!==expected.toString()||input.projectId!==projectId)return json(res,403,{error:'CSRF_TOKEN_REQUIRED'});
        if(!recording)throw new Error('RECORDING_SETUP_FAILED');
        if(route==='/api/recording-setup'){void recording.prepare();return json(res,202,status());}
        return json(res,202,route==='/api/recording'?startRecording(input):startRecordingEdit(input));
      }
      const draftRoute=['/api/draft','/api/source-plan','/api/prepare-readings'].includes(route);
      if((skillBusy||(inputBusy&&!draftRoute))&&route!=='/api/cancel')throw new Error('BUSY');
      if((video.status(session.revision()).running||promo.state.running)&&!['/api/key','/api/connection-check','/api/cancel'].includes(route))throw new Error('BUSY');
      if(!['/api/audio-inspect','/api/key','/api/connection-check','/api/cancel','/api/preview','/api/prepare-samples','/api/render-video','/api/new-project','/api/revision-project'].includes(route))production.assertWritable();
      if(route==='/api/material'){
        if(session.busy)throw new Error('BUSY');inputBusy=true;
        try{const parts=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>MAX_ASSET_BYTES)throw new Error('ASSET_TOO_LARGE');parts.push(chunk);}await production.addAsset(new URL(req.url,url).searchParams.get('name'),Buffer.concat(parts));return json(res,200,status());}finally{inputBusy=false;}
      }
      if(!String(req.headers['content-type']||'').startsWith('application/json'))return json(res,415,{error:'JSON_REQUIRED'});
      const input=await body(req,route==='/api/audio-inspect'?14_000_000:2_000_000);
      const currentToken=Buffer.from(token);if(supplied.length!==currentToken.length||!timingSafeEqual(supplied,currentToken))return json(res,403,{error:'CSRF_TOKEN_REQUIRED'});
      if((skillBusy||(inputBusy&&!draftRoute))&&route!=='/api/cancel')throw new Error('BUSY');
      if(route==='/api/audio-inspect'){
        if(input.sessionId!==session.status().sessionId)throw new Error('SESSION_MISMATCH');
        if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');
        inputBusy=true;try{return json(res,200,await session.inspectAudio(input));}finally{inputBusy=false;}
      }
      if(route==='/api/new-project'||route==='/api/revision-project'){
        if(fixedProjectId!==undefined)return json(res,403,{error:'PROJECT_SCOPE_FIXED'});
        if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');
        if(input.sessionId!==session.status().sessionId)throw new Error('SESSION_MISMATCH');if(input.revision!==session.revision())throw new Error('STALE_REVISION');
        if(route==='/api/new-project'&&input.discardPrevious!==true)throw new Error('PROJECT_CLEAR_CONFIRMATION_REQUIRED');
        inputBusy=true;
        try{const previousId=projectId;let id=input.id;if(route==='/api/new-project'||route==='/api/revision-project'){
          id=randomUUID();const destination=path.join(projectsDir,id);await mkdir(destination);
          if(route==='/api/revision-project'){
            const source=await realpath(session.outputDir);production.assertFinalization(session.status());
            const job=JSON.parse(await readFile(path.join(source,'job.json'),'utf8'));job.title=(job.title+'（修正版）').slice(0,200);await atomicWrite(path.join(destination,'job.json'),JSON.stringify(job,null,2));
            for(const name of ['audio','materials']){const folder=await realpath(path.join(source,name));if(path.dirname(folder)!==source)throw new Error('INVALID_PROJECT');await cp(folder,path.join(destination,name),{recursive:true});}
            const creationYear=production.status().creationYear||production.status().bookends?.creationYear||Number(new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Asia/Tokyo'}).format((await stat(path.join(source,'job.json'))).birthtime));
            const revisedProduction={...production.status(),creationYear,cutConfirmations:[],finalization:null,requiresFinalization:true};if(revisedProduction.music)revisedProduction.music.signature=musicSignature({...session.status(),title:job.title});
            await atomicWrite(path.join(destination,'production.json'),JSON.stringify(revisedProduction,null,2));
            try{await atomicWrite(path.join(destination,'video-scenes.json'),await readFile(path.join(source,'video-scenes.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
          }
        }await switchProject(id,{fresh:route==='/api/new-project'});if(route==='/api/new-project'){await session.setPresentation(FRESH_PRESENTATION);await production.saveBrief(FRESH_BRIEF);await production.savePause(DEFAULT_CUT_PAUSE_SECONDS);if(previousId!=='original')await rm(await projectPath(previousId),{recursive:true});}}finally{inputBusy=false;}
        return json(res,200,status());
      }
      if(!['/api/key','/api/connection-check','/api/cancel','/api/preview','/api/prepare-samples','/api/render-video'].includes(route))production.assertWritable();
      if(['/api/plan-images','/api/prepare-images','/api/regenerate-image','/api/approve-images','/api/remove-material'].includes(route)){
        if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');
        if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        if(route==='/api/remove-material'){
          if(inputBusy)throw new Error('BUSY');
          inputBusy=true;
          try{await production.removeAsset(input.file,session.status().rows);imageProposal=null;}
          finally{inputBusy=false;}
          return json(res,200,status());
        }
        if(input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');
        inputBusy=true;try{
          if(route==='/api/regenerate-image'&&input.draftIndex!==undefined){
            const brief=production.status().brief,attempt=production.status().authoring?.lastAttempt,index=input.draftIndex;
            if(!Number.isSafeInteger(index)||index<0||!brief.storyboard?.scenes[index]||attempt?.result?.script!==brief.script)throw new Error('STALE_IMAGE_PROPOSAL');
            if(brief.assetMode==='provided')throw new Error('IMAGE_GENERATION_NOT_ALLOWED');
            const scene=brief.storyboard.scenes[index],prompt=(scene.imagePrompt||'台本の場面を説明する画像：'+scene.caption)+'。共通の視覚方針：'+(brief.storyboard.visualStyle||'')+'。変更希望：'+safeText(input.instructions||'同じ内容と雰囲気を保ち、構図を変えてください。',2000),files=scene.imageFile?[scene.imageFile]:scene.imageReferences||[];
            const references=await Promise.all(files.map(async file=>({bytes:await production.readAsset(file),extension:file.split('.').at(-1)}))),image=await session.generateMedia('image',{prompt,references});
            await production.addAsset('台本画像-'+attempt.id+'-'+index+'.'+image.extension,image.bytes,{origin:'generated-image'});scene.imageFile=createHash('sha256').update(image.bytes).digest('hex')+'.'+image.extension;delete scene.imagePrompt;delete scene.imageReferences;delete scene.imageFocus;
            const result={...attempt.result,storyboard:brief.storyboard},remaining=brief.assetMode!=='provided'&&brief.storyboard.scenes.some(s=>!s.imageFile),finished={...attempt,result,state:remaining||result.warnings.length?'partial':'complete'};if(!remaining)delete finished.error;
            await production.saveAuthoring({...production.status().authoring,version:1,lastAttempt:finished},brief);return json(res,200,status());
          }
          const rows=session.status().rows.filter(r=>r.id!==production.status().bookends?.titleRowId);
          if(route==='/api/regenerate-image'){
            const row=rows.find(r=>r.id===input.id);if(!row)throw new Error('ROW_NOT_FOUND');
            const prior=currentImageProposal()?.scenes.find(s=>s.id===row.id),plan=production.imagePlan(row),file=prior?.imageFile||production.cutImage(row)?.file;
            const prompt=(prior?.generationPrompt||plan?.imagePrompt||'台本の場面を説明する画像：'+row.caption)+'。変更希望：'+safeText(input.instructions||'同じ内容と雰囲気を保ち、構図を変えてください。',2000);
            const candidate=makeImageProposal([{caption:row.caption,imagePrompt:prompt,imageReferences:input.references??(file?[file]:[]),imageReason:'指定したカットだけの再生成'}],[row]);
            if(imageProposal){imageProposal.scenes=[...imageProposal.scenes.filter(s=>s.id!==row.id),...candidate.scenes];imageProposal.id=randomUUID();}else imageProposal=candidate;
          }else if(route==='/api/plan-images'||route==='/api/prepare-images'&&!currentImageProposal()){
            const targets=input.id?rows.filter(r=>r.id===input.id):rows.filter(r=>!isCutVideo(production.cutMedia(r)?.file));if(!targets.length)throw new Error('ROW_NOT_FOUND');
            const brief={...production.status().brief,scriptMode:'existing',script:targets.map(r=>r.caption).join('\n'),instructions:'台本の字幕を一字も変更せず、各カットに使う画像だけを提案してください。提供素材を内容に合う場面へ割り当て、不足する場合だけ新規画像の指示を作成します。'+safeText(input.instructions||'',2000),autoDirection:false,references:{text:targets.map(r=>r.caption).join('\n'),urls:[]}};
            const images=production.status().assets.filter(a=>/\.(png|jpe?g|webp)$/.test(a.file));const plan=await session.planSources(brief,images,file=>production.readAsset(file),sourceMediaOptions);imageProposal=makeImageProposal(plan.storyboard?.scenes,targets);
          }
          if(imageProposal)await production.saveImageProposal(imageProposal);
          if(route==='/api/plan-images')return json(res,200,status());
          const proposal=currentImageProposal();if(!proposal)throw new Error('STALE_IMAGE_PROPOSAL');
          if(route==='/api/approve-images'){
            if(proposal.id!==input.proposalId)throw new Error('STALE_IMAGE_PROPOSAL');const choices=input.id?proposal.scenes.filter(s=>s.id===input.id):proposal.scenes;if(!choices.length)throw new Error('ROW_NOT_FOUND');
            if(choices.some(s=>s.imagePrompt))throw new Error('IMAGE_CANDIDATE_REQUIRED');
            await production.applyImageChoices(choices,rows);proposal.scenes=proposal.scenes.filter(s=>!choices.some(c=>c.id===s.id));proposal.productionRevision=production.finalInputsHash();proposal.id=randomUUID();if(!proposal.scenes.length)imageProposal=null;await production.saveImageProposal(imageProposal||undefined);return json(res,200,status());
          }
          for(const scene of proposal.scenes){if(!scene.imagePrompt||route==='/api/regenerate-image'&&scene.id!==input.id)continue;
            const references=await Promise.all(scene.imageReferences.map(async file=>({bytes:await production.readAsset(file),extension:file.split('.').at(-1)})));
            const image=await session.generateMedia('image',{prompt:scene.imagePrompt,references});await production.addAsset('生成画像-'+scene.id+'.'+image.extension,image.bytes,{origin:'generated-image'});
            scene.generationPrompt=scene.imagePrompt;scene.imageFile=createHash('sha256').update(image.bytes).digest('hex')+'.'+image.extension;scene.imagePrompt='';scene.imageReferences=[];proposal.productionRevision=production.finalInputsHash();await production.saveImageProposal(proposal);
          }
          return json(res,200,status());
        }finally{inputBusy=false;}
      }
      if(route==='/api/cut-image'){
        if(input.draftIndex!==undefined){
          if(session.busy||input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
          const brief=production.status().brief,attempt=production.status().authoring?.lastAttempt,index=input.draftIndex;
          if(!Number.isSafeInteger(index)||index<0||!brief.storyboard?.scenes[index]||attempt?.result?.script!==brief.script)throw new Error('STALE_IMAGE_PROPOSAL');
          if(input.file!==''&&!production.status().assets.some(a=>a.file===input.file&&/\.(png|jpe?g|webp)$/.test(a.file)))throw new Error('INVALID_CUT_IMAGE');
          const scene=brief.storyboard.scenes[index];scene.imageFile=input.file;delete scene.imagePrompt;delete scene.imageReferences;delete scene.imageFocus;
          const result={...attempt.result,storyboard:brief.storyboard},remaining=brief.assetMode!=='provided'&&brief.storyboard.scenes.some(s=>!s.imageFile),finished={...attempt,result,state:remaining||result.warnings.length?'partial':'complete'};if(!remaining)delete finished.error;
          await production.saveAuthoring({...production.status().authoring,version:1,lastAttempt:finished},brief);return json(res,200,status());
        }
        if(session.busy)throw new Error('BUSY');if(input.revision!==session.revision())throw new Error('STALE_REVISION');const row=session.status().rows.find(r=>r.id===input.id);if(!row)throw new Error('ROW_NOT_FOUND');if(rendererRoot&&isCutVideo(input.file)&&production.status().assets.some(a=>a.file===input.file))await videoDuration(rendererRoot,await production.assetPath(input.file));await production.assignCutImage(row,input.file);if(imageProposal){imageProposal.scenes=imageProposal.scenes.filter(s=>s.id!==row.id);imageProposal.productionRevision=production.finalInputsHash();imageProposal.id=randomUUID();if(!imageProposal.scenes.length)imageProposal=null;}await production.saveImageProposal(imageProposal||undefined);return json(res,200,status());
      }
      if(route==='/api/bookends'){
        if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');
        if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        const previous=production.status().bookends,caption=safeText(input.title,200),speech=safeText(input.speech,4000);
        const prepared=production.status().brief.titleReading,readingCandidate=input.readingCandidate===true&&prepared?.caption===caption&&prepared?.speech===speech;
        if(!caption||!isHiraganaReading(speech)&&!readingCandidate)throw new Error('HIRAGANA_READING_REQUIRED');
        const bookends=normalizeBookends({titleRowId:previous?.titleRowId||'title-'+randomUUID(),endLabel:input.endLabel,endUrl:input.endUrl,owner:input.owner,creationYear:previous?.creationYear||production.status().creationYear||Number(new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Asia/Tokyo'}).format((await stat(path.join(session.outputDir,'job.json'))).birthtime)),endSeconds:input.endSeconds});
        if(previous&&session.status().rows[0]?.id!==previous.titleRowId)throw new Error('STALE_BOOKENDS');
        inputBusy=true;try{if(previous)await session.updateRow(bookends.titleRowId,{caption,speech});else await session.appendRow({id:bookends.titleRowId,caption,speech,...(!speech?{readingState:'pending'}:{}),scene:'タイトルコール'},{prepend:true});await production.saveBookends(bookends);if(isHiraganaReading(speech))await production.saveBrief({...production.status().brief,titleReading:{caption,speech}});return json(res,200,status());}finally{inputBusy=false;}
      }
      if(route==='/api/watermark-preference'){if(session.busy||inputBusy||video.status(session.revision()).running)throw new Error('BUSY');if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');inputBusy=true;try{await production.saveWatermarkEnabled(input.enabled);return json(res,200,status());}finally{inputBusy=false;}}
      if(route==='/api/music-preference'){
        if(session.busy||inputBusy||video.status(session.revision()).running)throw new Error('BUSY');
        if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        inputBusy=true;
        try{await production.saveMusicEnabled(input.enabled);}
        finally{inputBusy=false;}
        return json(res,200,status());
      }
      if(route==='/api/cut-pause'){if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');inputBusy=true;try{await production.savePause(input.seconds);return json(res,200,status());}finally{inputBusy=false;}}
      if(route==='/api/confirm-video'){
        if(input.confirmReviewed!==true)throw new Error('FINAL_CONFIRMATION_REQUIRED');
        if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');
        const current=session.status();if(input.revision!==current.revision||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        if(video.status(current.revision,production.finalInputsHash()).result?.reviewState!=='pending')throw new Error('VIDEO_NOT_READY');
        inputBusy=true;try{for(const row of current.rows)if(!production.cutInfo(row).cutConfirmed)await production.confirmCut(row,production.cutFingerprint(row));
        for(const row of session.status().rows)if(!row.listenedCurrent)await session.markListened(row.id,session.revision());
        await production.finalize(session.status());await video.confirmReview({revision:session.revision(),inputsHash:production.finalInputsHash()});}finally{inputBusy=false;}
        return json(res,200,status());
      }
      if(route==='/api/render-preview'){
        if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');
        if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        inputBusy=true;try{return json(res,202,await startPreviewVideo());}finally{inputBusy=false;}
      }
      if(route==='/api/render-video'){
        if(input.revision!==session.revision())throw new Error('STALE_REVISION');if(!production.status().finalization)throw new Error('FINAL_CONFIRMATION_REQUIRED');await reviewedManifest();
        return json(res,202,video.start({revision:session.revision(),title:session.status().title}));
      }
      if(route==='/api/prepare-samples'){
        if(session.supplier==='openai')throw new Error('INDIVIDUAL_PREVIEW_REQUIRED');
        const missing=SAMPLE_SETTINGS.filter(s=>!samples.find(s));if(!missing.length)return json(res,200,{started:false});
        if(input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');if(!session.status().keyConfigured)throw new Error('API_KEY_REQUIRED');if(session.busy)throw new Error('BUSY');
        inputBusy=true;bankCanceled=false;bankError=null;sampleProgress={running:true,completed:0,total:missing.length};
        (async()=>{try{for(const config of missing){if(bankCanceled)break;sampleProgress.settings=config;await samples.save(await session.voicePreview(config));sampleProgress.completed++;}}catch(e){bankError=/^[A-Z_]+(?:: HTTP \d{3})?$/.test(e.message)?e.message:'PROVIDER_FAILED';}finally{sampleProgress.running=false;inputBusy=false;}})();
        return json(res,202,{started:true,total:missing.length});
      }
      if(route==='/api/preview'){
        const existing=samples.find(input.settings);if(existing)return json(res,200,{sample:existing.id,cached:true});
        if(input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');
        inputBusy=true;try{const item=await samples.save(await session.voicePreview(input.settings));return json(res,200,{sample:item.id,cached:false});}finally{inputBusy=false;}
      }
      if(route==='/api/connection-check')return json(res,200,await session.checkConnection());
      if(route==='/api/generation-check')return json(res,200,await session.probeGeneration(input));
      if(route==='/api/source-inspect'){
        if(input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');
        if(input.revision!==session.revision())throw new Error('STALE_REVISION');
        return json(res,200,await session.inspectSources(input.brief,production.status().assets,file=>production.readAsset(file),sourceMediaOptions));
      }
      if(draftRoute){
        if(input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');
        const operation=route==='/api/prepare-readings'?'prepare-readings':input.operation;if(operation==='prepare-readings')assertAdopted();
        if(operation==='prepare-readings'&&input.brief?.autoDirection===true)throw new Error('SCRIPT_OPERATION_NOT_ALLOWED');
        let brief=normalizeBrief(operation==='prepare-readings'?{scriptMode:'existing',assetMode:'provided',instructions:'',script:input.brief?.script,autoDirection:false,themeAuto:false,references:{text:'',urls:[]}}:{...input.brief,sourceEvidence:undefined,storyboard:undefined,direction:undefined,readings:undefined});const assets=production.status().assets,hasReferences=!!(brief.references?.text||brief.references?.urls?.length||assets.some(a=>!['generated-music','operation-recording'].includes(a.origin)));
        const readingRows=operation==='prepare-readings'?session.status().rows.filter(r=>r.id!==production.status().bookends?.titleRowId):[],readingTargets=readingRows.filter(r=>!isScriptReadingReady(r));
        if(operation==='prepare-readings'&&parseScriptParts(brief.script).join('\n')!==readingRows.map(r=>r.caption).join('\n'))throw new Error('STALE_SCRIPT_READINGS');
        assertScriptOperation({operation,brief:{...brief,hasReferences}});
        if(operation==='compose')brief=normalizeBrief({...brief,script:'',readings:undefined,storyboard:undefined,direction:undefined,scriptMode:'ai'});
        const inputHash=createHash('sha256').update(JSON.stringify({operation,brief})).digest('hex'),last=production.status().authoring?.lastAttempt;
        if(last&&input.sequence===last.sequence){if(input.requestId!==last.id||inputHash!==last.inputHash||input.projectId!==projectId)throw new Error('DRAFT_REQUEST_CONFLICT');return json(res,200,{...(unsavedDraft?.result||last.result||{}),attempt:last,saved:!unsavedDraft,model:'gemini-helium'});}
        if(!/^[a-f0-9-]{36}$/.test(input.requestId)||input.sequence!==(last?.sequence||0)+1)throw new Error('DRAFT_REQUEST_CONFLICT');
        if(input.projectId!==projectId||input.instanceId!==instanceId)throw new Error('SESSION_MISMATCH');
        if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        if(inputBusy||session.busy||video.status(session.revision()).running)throw new Error('BUSY');
        if(!session.status().keyConfigured)throw new Error('API_KEY_REQUIRED');
        if(operation==='prepare-readings'&&!readingTargets.length)throw new Error('READING_PREPARATION_NOT_NEEDED');
        const target=session,targetProduction=production,targetProject=projectId,previousDraft=production.status().brief;
        const attempt={id:input.requestId,sequence:input.sequence,operation,inputHash,projectId,baseRevision:session.revision(),baseProductionRevision:production.finalInputsHash(),request:brief,previousDraft,state:'running'};
        inputBusy=true;unsavedDraft=null;draftCanceled=false;authoringProgress={operation,phase:operation==='prepare-readings'?'読み候補を準備しています…':'台本と読みを作成しています…'};
        try{
          const failures=[...(production.status().authoring?.failures||[])];if(last?.error&&!failures.some(f=>f.id===last.id))failures.push({id:last.id,sequence:last.sequence,state:last.state,error:last.error});
          await production.saveAuthoring({...production.status().authoring,version:1,failures:failures.slice(-10),lastAttempt:attempt},brief);
          const baseline=production.finalInputsHash();
          const generated=operation==='prepare-readings'?await session.draftScript({...brief,script:readingTargets.map(r=>r.caption).join('\n'),instructions:'字幕の各行を一文字も変えず、対応するひらがなの読みだけを用意してください。'},[]):hasReferences?await session.planSources(brief,assets,file=>production.readAsset(file),sourceMediaOptions):await session.draftScript(brief,[]);
          const draft=normalizeDraftRecord(operation==='prepare-readings'?{...generated,script:brief.script,readings:readingRows.map(r=>{const i=readingTargets.findIndex(t=>t.id===r.id);return {caption:r.caption,speech:i<0?r.speech:generated.readings[i]?.speech};})}:generated);
          if(draftCanceled)throw new Error('CANCELED');
          if(target!==session||targetProduction!==production||targetProject!==projectId||attempt.baseRevision!==session.revision()||baseline!==production.finalInputsHash())throw new Error('STALE_REVISION');
          let imageError;
          const draftBrief=()=>normalizeBrief({... (operation==='prepare-readings'?previousDraft:brief),script:draft.script,readings:draft.readings,titleReading:operation==='prepare-readings'?previousDraft.titleReading:draft.titleReading,storyboard:operation==='prepare-readings'?previousDraft.storyboard:draft.storyboard,direction:operation==='prepare-readings'?previousDraft.direction:draft.direction,voiceChoice:operation==='prepare-readings'?previousDraft.voiceChoice:draft.voiceChoice?bindVoiceChoice(draft.voiceChoice,draft.script):undefined,sourceEvidence:operation==='prepare-readings'?previousDraft.sourceEvidence:draft.verifiedSources?{sources:draft.verifiedSources,bindings:draft.sourceBindings}:undefined,scriptEdited:true});
          if(operation!=='prepare-readings'){
            try{
              await production.saveAuthoring({...production.status().authoring,version:1,lastAttempt:{...attempt,state:'running',result:draft}},draftBrief());
              if(!draft.storyboard&&brief.assetMode!=='provided'){
                if(draft.visualPlanStatus==='needs-review')throw new Error('IMAGE_PLAN_REQUIRED');
                const artwork=await session.planSources({...brief,scriptMode:'existing',script:draft.script,autoDirection:false,themeAuto:false,instructions:'字幕段落を一文字も変更せず、各場面の画像を割り当て、提供画像がない場面には具体的なimagePromptを用意してください。',references:{text:draft.script,urls:[]}},assets,file=>production.readAsset(file),sourceMediaOptions);
                if(artwork.script!==draft.script||!artwork.storyboard)throw new Error('IMAGE_PLAN_REQUIRED');draft.storyboard=normalizeDraftRecord({...draft,storyboard:artwork.storyboard}).storyboard;
              }
              const missingImages=(draft.storyboard?.scenes||[]).filter(s=>!s.imageFile&&!s.videoClip&&brief.assetMode!=='provided');let completedImages=0;
              for(const [index,scene]of (draft.storyboard?.scenes||[]).entries()){
                if(scene.imageFile||scene.videoClip){if(!production.status().assets.some(a=>a.file===(scene.videoClip?.file||scene.imageFile)))throw new Error('INVALID_CUT_IMAGE');continue;}
                if(brief.assetMode==='provided')continue;
                if(draftCanceled)throw new Error('CANCELED');
                authoringProgress={operation,phase:'画像を作成しています（'+(completedImages+1)+'/'+missingImages.length+'）',completed:completedImages,total:missingImages.length};
                const prompt=scene.imagePrompt||'動画用の挿絵。次の台本の場面を具体的に描いてください。文字や字幕は画像へ入れないでください。共通の視覚方針：'+(draft.storyboard.visualStyle||'動画全体で統一した自然な構図と配色。')+'。台本：'+scene.caption;
                const references=await Promise.all((scene.imageReferences||[]).map(async file=>({bytes:await production.readAsset(file),extension:file.split('.').at(-1)})));
                const image=await session.generateMedia('image',{prompt,references});if(draftCanceled)throw new Error('CANCELED');
                await production.addAsset('台本画像-'+attempt.id+'-'+index+'.'+image.extension,image.bytes,{origin:'generated-image'});
                completedImages++;authoringProgress.completed=completedImages;
                scene.imageFile=createHash('sha256').update(image.bytes).digest('hex')+'.'+image.extension;delete scene.imagePrompt;delete scene.imageReferences;
                await production.saveAuthoring({...production.status().authoring,version:1,lastAttempt:{...attempt,state:'running',result:draft}},draftBrief());
              }
            }catch(error){if(error.message==='CANCELED')throw error;imageError={stage:'images',code:/^[A-Z_]+$/.test(error.message)?error.message:'IMAGE_PREPARATION_FAILED'};}
          }
          authoringProgress={operation,phase:'結果を保存しています…'};
          const finished={...attempt,result:draft,state:imageError||draft.warnings.length?'partial':'complete',...(imageError?{error:imageError}:{})};
          const nextBrief=draftBrief();
          try{await production.saveAuthoring({...production.status().authoring,version:1,lastAttempt:finished},nextBrief);}catch{unsavedDraft={attempt:finished,result:draft,brief:nextBrief};return json(res,200,{...draft,attempt:finished,saved:false,saveError:'DRAFT_SAVE_FAILED'});}
          if(operation==='prepare-readings'){
            try{await session.applyPreparedReadings(draft.readings,{expectedRevision:attempt.baseRevision,preserveIds:production.status().bookends?[production.status().bookends.titleRowId]:[]});}
            catch{const pending={...finished,state:'partial',error:{stage:'application',code:'READING_APPLY_FAILED'}};try{await production.saveAuthoring({...production.status().authoring,version:1,lastAttempt:pending});}catch{}return json(res,200,{...draft,attempt:pending,saved:true,applicationError:'READING_APPLY_FAILED'});}
          }
          return json(res,200,{...draft,attempt:finished,saved:true,model:session.supplier==='openai'?session.openAI.model:'gemini-helium'});
        }catch(error){const latest=targetProduction.status().authoring?.lastAttempt,preserved=latest?.id===attempt.id&&latest.result;const failed={...attempt,...(preserved?{result:preserved}:{}),state:error.message==='CANCELED'?'canceled':'failed',error:{stage:preserved?'images':'generation',code:/^[A-Z_]+$/.test(error.message)?error.message:'REQUEST_FAILED'}};try{await targetProduction.saveAuthoring({...targetProduction.status().authoring,version:1,lastAttempt:failed},preserved?targetProduction.status().brief:previousDraft);}catch{}throw error;}
        finally{authoringProgress=null;inputBusy=false;}
      }
      if(route==='/api/save-draft-result'){if(!unsavedDraft)throw new Error('DRAFT_RESULT_REQUIRED');if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');await production.saveAuthoring({...production.status().authoring,version:1,lastAttempt:unsavedDraft.attempt},unsavedDraft.brief);unsavedDraft=null;return json(res,200,status());}
      if(route==='/api/apply-draft-readings'){const attempt=production.status().authoring?.lastAttempt;if(attempt?.operation!=='prepare-readings'||!attempt.result)throw new Error('DRAFT_RESULT_REQUIRED');if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');await session.applyPreparedReadings(attempt.result.readings,{expectedRevision:input.revision,preserveIds:production.status().bookends?[production.status().bookends.titleRowId]:[]});await production.saveAuthoring({...production.status().authoring,version:1,lastAttempt:{...attempt,state:'complete',error:undefined}});return json(res,200,status());}
      if(route==='/api/scenario-direction'){
        if(input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');
        if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        const brief=production.status().brief;
        if(brief.autoDirection!==true)throw new Error('SCRIPT_OPERATION_NOT_ALLOWED');
        if(!parseScriptParts(brief.script).length)throw new Error('SCRIPT_REQUIRED');
        inputBusy=true;
        try{
          const {direction,voiceChoice}=await session.planScenarioDirection({script:brief.script,voiceMode:brief.voiceMode||'auto'});
          await production.saveBrief({...brief,direction,directionScriptHash:voiceScriptHash(brief.script),
            voiceChoice:voiceChoice?bindVoiceChoice(voiceChoice,brief.script):brief.voiceChoice});
          return json(res,200,status());
        }finally{inputBusy=false;}
      }
      if(route==='/api/voice-plan'){
        if(input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');
        if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        assertAdopted();const brief=production.status().brief;
        if(brief.voiceMode==='manual')throw new Error('VOICE_SELECTION_REQUIRED');
        const body=session.status().rows.filter(row=>row.id!==production.status().bookends?.titleRowId).map(row=>row.caption).join('\n');
        if(!body||body!==parseScriptParts(brief.script).join('\n'))throw new Error('SCRIPT_ADOPTION_REQUIRED');
        inputBusy=true;
        try{const choice=await session.chooseVoice(body);await production.saveBrief({...brief,voiceChoice:bindVoiceChoice(choice,body)});return json(res,200,status());}
        finally{inputBusy=false;}
      }
      if(route==='/api/adopt-script'){
        if(adoptionError)throw new Error(adoptionError);
        const interrupted=production.status().authoring?.pendingAdoption;if(interrupted&&![interrupted.baseRowsHash,interrupted.desiredRowsHash].includes(session.rowsHash()))throw new Error('ADOPTION_CONFLICT');
        if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash()||input.projectId!==projectId||input.instanceId!==instanceId)throw new Error('STALE_REVISION');
        production.assertNoCorrections();const previous=production.status().brief,preserveIds=production.status().bookends?[production.status().bookends.titleRowId]:[];
        if(previous.scriptMode!=='existing'&&previous.script===input.script&&previous.assetMode!=='provided'&&(previous.storyboard?.scenes.some(s=>!s.imageFile&&!s.videoClip)||production.status().authoring?.lastAttempt?.error?.stage==='images'))throw new Error('IMAGE_PREPARATION_REQUIRED');
        const rows=session.planScriptAdoption(input.script,{readings:input.readings,preserveIds}),pending={id:randomUUID(),baseRowsHash:session.rowsHash(),desiredRowsHash:createHash('sha256').update(JSON.stringify(rows)).digest('hex'),rows};
        const brief=normalizeBrief({...previous,script:input.script,readings:input.readings,storyboard:previous.script===input.script?previous.storyboard:undefined,scriptEdited:true});
        inputBusy=true;try{await validateStoryboardMedia(brief.storyboard);await production.saveAuthoring({...production.status().authoring,version:1,pendingAdoption:pending},brief);await session.applyScriptAdoption(rows,pending.baseRowsHash);const {pendingAdoption,...authoring}=production.status().authoring;await production.saveAuthoring({...authoring,adoptedScriptHash:createHash('sha256').update(parseScriptParts(input.script).join('\n')).digest('hex')});const adoptedRows=session.status().rows.filter(r=>!preserveIds.includes(r.id));if(brief.storyboard){await production.applyStoryboard(brief.storyboard,adoptedRows);imageProposal=currentImageProposal();if(imageProposal){imageProposal.scenes=imageProposal.scenes.filter(s=>!adoptedRows.some(r=>r.id===s.id));if(!imageProposal.scenes.length)imageProposal=null;}await production.saveImageProposal(imageProposal||undefined);}
          const layouts=brief.autoDirection===true?brief.direction?.layouts:undefined;
          if(layouts?.length===adoptedRows.length){
            const rows=session.status().rows, previousVisuals=production.status().visuals||{};
            const visuals=Object.fromEntries(rows.filter(row=>previousVisuals[row.id]).map(row=>[row.id,previousVisuals[row.id]]));
            adoptedRows.forEach((row,index)=>{
              const layout=layouts[index];
              if(layout)visuals[row.id]={...(visuals[row.id]||{title:row.scene||'',points:[]}),layout};
            });
            await production.saveVisuals(visuals,rows);
          }
          return json(res,200,status());
        }finally{inputBusy=false;}
      }
      if(route==='/api/design-draft'){
        if(input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');
        if(input.revision!==session.revision())throw new Error('STALE_REVISION');
        await session.draftDesign(input.instructions);return json(res,200,status());
      }
      if(route==='/api/cut-pause'){if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');inputBusy=true;try{await production.savePause(input.seconds);return json(res,200,status());}finally{inputBusy=false;}}
      if(route==='/api/cut-visuals'){
        if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');
        if(input.revision!==session.revision()||(input.id&&input.productionRevision!==production.finalInputsHash()))throw new Error('STALE_REVISION');
        const rows=session.status().rows,row=rows.find(r=>r.id===input.id);if(input.id&&!row)throw new Error('ROW_NOT_FOUND');if(input.id&&input.visuals)throw new Error('INVALID_CUT_VISUALS');const visuals=row?{...production.status().visuals,[row.id]:{...production.status().visuals?.[row.id],title:input.title,points:input.points}}:input.visuals;
        inputBusy=true;try{await production.saveVisuals(visuals,rows);return json(res,200,status());}finally{inputBusy=false;}
      }
      if(['/api/generate-image','/api/generate-music','/api/music'].includes(route)){
        if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');
        if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        if(route!=='/api/music'&&input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');
        inputBusy=true;try{
          if(route==='/api/music'){if(input.remove===true)await production.saveMusic(null);else{if(!production.status().music)throw new Error('MUSIC_REQUIRED');if(input.reuse===true){musicTimeline(session.status());await production.saveMusic({...production.status().music,signature:musicSignature(session.status())});}else{production.assertMusicCurrent(session.status());await production.saveMusic({...production.status().music,level:input.level});}}return json(res,200,status());}
          if(route==='/api/generate-image'){if(production.status().bookends?.titleRowId===input.id)throw new Error('TITLE_IMAGE_NOT_ALLOWED');
            if(production.status().brief.assetMode==='provided')throw new Error('IMAGE_GENERATION_NOT_ALLOWED');
            const row=session.status().rows.find(r=>r.id===input.id);if(!row)throw new Error('ROW_NOT_FOUND');
            const prompt=safeText(input.prompt,3000),files=input.references||[];if(!Array.isArray(files)||files.length>3||new Set(files).size!==files.length)throw new Error('INVALID_IMAGE_REFERENCES');
            const references=[];for(const file of files){const asset=production.status().assets.find(a=>a.file===file);if(!asset||! /\.(png|jpe?g|webp)$/.test(file))throw new Error('INVALID_IMAGE_REFERENCES');references.push({bytes:await production.readAsset(file),extension:file.split('.').at(-1)});}
            const image=await session.generateMedia('image',{prompt,references});
            await production.addAsset('生成画像-'+row.id+'.'+image.extension,image.bytes,{origin:'generated-image'});
            const file=createHash('sha256').update(image.bytes).digest('hex')+'.'+image.extension;
            await queueImageCandidates([{id:row.id,caption:row.caption,imageFile:file,generationPrompt:prompt,reason:'このカットの生成画像'}]);
            return json(res,200,status());
          }
          narrationCanceled=false;await createMusic(input.direction);return json(res,200,status());
        }finally{inputBusy=false;}
      }
      if(route==='/api/apply-review'){
        if(input.consent!==true)throw new Error('GENERATION_CONSENT_REQUIRED');if(session.busy||video.status(session.revision()).running)throw new Error('BUSY');if(input.expectedRevision!==session.revision())throw new Error('STALE_REVISION');
        const review=normalizeReview(input.review),all=session.status().rows;if(review.cuts.some(c=>!all.some(r=>r.id===c.rowId)))throw new Error('INVALID_REVIEW_CUT');
        const cuts=input.id?review.cuts.filter(c=>c.rowId===input.id):review.cuts,overall=input.id?'':review.overall;if(!overall&&!cuts.length)throw new Error('EMPTY_CORRECTION');
        const targets=overall?all:all.filter(r=>cuts.some(c=>c.rowId===r.id));
        inputBusy=true;
        try{
          await production.saveReview({...review,sourceRevision:session.revision()});const baseline=session.revision(),images=[];
          for(const row of targets){const image=production.cutImage(row);if(image)images.push({id:row.id,bytes:await production.readAsset(image.file),mimeType:/\.png$/.test(image.file)?'image/png':/\.webp$/.test(image.file)?'image/webp':'image/jpeg'});}
          const rows=targets.map(r=>({id:r.id,caption:r.caption,speech:r.speech,...(production.status().visuals?.[r.id]||{title:r.scene||session.status().title,points:[]})})),edits=await session.prepareCorrections({rows,cuts,overall,images});
          if(cuts.some(c=>!edits.some(e=>e.id===c.rowId)))throw new Error('INVALID_CORRECTION_RESULT');if(session.revision()!==baseline)throw new Error('STALE_REVISION');
          const proposed=all.map(r=>edits.find(e=>e.id===r.id)||r),brief={...production.status().brief,script:proposed.map(r=>r.caption).join('\n')};delete brief.readings;delete brief.storyboard;if(proposed.every(r=>isHiraganaReading(r.speech)))brief.readings=proposed.map(({caption,speech})=>({caption,speech}));normalizeBrief(brief);
          for(const e of edits)if(e.image)validateAsset('修正画像.'+e.image.extension,e.image.bytes);
          const visuals={...(production.status().visuals||{})};
          const candidates=[];
          for(const e of edits){if(e.image){await production.addAsset('修正画像-'+e.id+'.'+e.image.extension,e.image.bytes,{origin:'generated-image'});candidates.push({id:e.id,caption:e.caption,imageFile:createHash('sha256').update(e.image.bytes).digest('hex')+'.'+e.image.extension,generationPrompt:e.imagePrompt,reason:'修正指示を反映した画像'});}visuals[e.id]={title:e.title,points:e.points};await production.reopenCut(e.id);}
          await production.saveVisuals(visuals,all);await session.applyCorrectionRows(edits,baseline);
          const current=session.status();await production.saveBrief(brief);
          if(candidates.length)await queueImageCandidates(candidates);
          await production.saveReview({...review,sourceRevision:current.revision,overall:input.id?review.overall:'',cuts:review.cuts.filter(c=>!edits.some(e=>e.id===c.rowId))});return json(res,200,{...status(),correctionResult:{ids:edits.map(e=>e.id),images:edits.filter(e=>e.image).length,textChanged:edits.filter(e=>{const r=all.find(r=>r.id===e.id);return r.caption!==e.caption||r.speech!==e.speech;}).length}});
        }finally{inputBusy=false;}
      }
      if(route==='/api/production'){if(session.busy)throw new Error('BUSY');if(input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');inputBusy=true;try{await production.saveBrief(input);}finally{inputBusy=false;}}
      else if(route==='/api/review'){if(session.busy)throw new Error('BUSY');if(input.expectedRevision!==session.revision())throw new Error('STALE_REVISION');if(!Array.isArray(input.review?.cuts)||input.review.cuts.some(c=>!session.status().rows.some(r=>r.id===c.rowId)))throw new Error('INVALID_REVIEW_CUT');inputBusy=true;try{await production.saveReview({...input.review,sourceRevision:session.revision()});}finally{inputBusy=false;}}
      else if(route==='/api/append-script'){
        if(input.replace!==undefined&&typeof input.replace!=='boolean')throw new Error('INVALID_SCRIPT');if(input.replace===true){production.assertNoCorrections();if(input.revision!==session.revision()||input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');}
        const brief=production.status().brief,plan=brief.script===input.script?brief.storyboard:undefined;
        await validateStoryboardMedia(plan);
        const existing=session.status().rows,captions=input.script.split(/\r?\n+/).map(v=>v.trim()).filter(Boolean);let start=plan?existing.findIndex((_,i)=>captions.every((caption,j)=>existing[i+j]?.caption===caption)):-1;
        const suppliedReadings=input.readings??(brief.script===input.script?brief.readings:undefined);
        if(input.replace===true){const preserveIds=production.status().bookends?[production.status().bookends.titleRowId]:[];await session.appendScript(input.script,{readings:suppliedReadings,consent:false,replace:true,expectedRevision:input.revision,preserveIds});start=preserveIds.length;}else if(start<0){start=existing.length;await session.appendScript(input.script,{readings:suppliedReadings,consent:false});}
        if(plan){await production.applyStoryboard(plan,session.status().rows.slice(start,start+captions.length));if(brief.autoDirection!==false)await session.setPresentation({...session.status().presentation,motion:plan.motion});}
      }
      else if(route==='/api/key'){if(input.supplier&&session.supplier!==input.supplier)throw new Error('STALE_REVISION');if(input.clear)session.clearKey();else session.setKey(input.key);}
      else if(route==='/api/job'){
        if(input.sessionId!==session.status().sessionId)throw new Error('SESSION_MISMATCH');
        await session.replaceJob(input.job,{confirmReplace:input.confirmReplace===true,expectedRevision:input.expectedRevision,sessionId:input.sessionId});
      }
      else if(route==='/api/settings'){const proposal=currentImageProposal();const {candidate,...config}=input;if(candidate!==undefined&&typeof candidate!=='boolean')throw new Error('INVALID_VOICE_CONFIRMATION');const fingerprint=previewFingerprint(config);production.assertWritable();await session.configure(config);await production.saveVoiceConfirmation(candidate===true?null:fingerprint);if(proposal&&proposal.scenes.every(s=>session.status().rows.some(r=>r.id===s.id&&r.caption===s.caption))){imageProposal={...proposal,id:randomUUID(),revision:session.revision(),productionRevision:production.finalInputsHash()};await production.saveImageProposal(imageProposal);}}
      else if(route==='/api/title')await session.setTitle(input.title);
      else if(route==='/api/presentation'){if(input.presentation){if(input.revision!==session.revision())throw new Error('STALE_REVISION');await session.setPresentation(input.presentation);}else await session.setTheme(input.theme);}
      else if(route==='/api/append-row'){assertAdopted();if(!isHiraganaReading(input.speech))throw new Error('HIRAGANA_READING_REQUIRED');await session.appendRow(input);const brief=production.status().brief,rows=session.status().rows.filter(r=>r.id!==production.status().bookends?.titleRowId);await production.saveBrief({...brief,script:rows.map(r=>r.caption).join('\n'),readings:undefined,storyboard:undefined,scriptEdited:true});}
      else if(route==='/api/row'){
 const before=session.status().rows.filter(r=>r.id!==production.status().bookends?.titleRowId).map(r=>r.caption).join('\n'),brief=production.status().brief;
 await session.updateRow(input.id,input);
 if(parseScriptParts(brief.script).join('\n')===before){const rows=session.status().rows.filter(r=>r.id!==production.status().bookends?.titleRowId);await production.saveBrief({...brief,script:rows.map(r=>r.caption).join('\n'),readings:undefined,storyboard:undefined,scriptEdited:true});}
}
      else if(route==='/api/dictionary')await session.dictionary(input.items);
      else if(route==='/api/apply-dictionary')await session.applyDictionaryToRows();
      else if(route==='/api/approve'){const row=session.status().rows.find(r=>r.id===input.id);if(row&&row.id!==production.status().bookends?.titleRowId)normalizeScriptReadings(row.caption,[row]);await session.approve(input.id,input.revision);}
      else if(route==='/api/unapprove')await session.revokeReadingApprovals(input.revision);
      else if(route==='/api/listened')await session.markListened(input.id,input.revision);
      else if(route==='/api/auto-audio-review')await session.setAutoAudioReview(input.enabled,input.revision);
      else if(route==='/api/confirm-cut'){if(session.busy)throw new Error('BUSY');if(input.revision!==session.revision())throw new Error('STALE_REVISION');const row=session.status().rows.find(r=>r.id===input.id);if(!row)throw new Error('ROW_NOT_FOUND');inputBusy=true;try{await production.confirmCut(row,input.fingerprint);await session.markListened(input.id,input.revision);}finally{inputBusy=false;}}
      else if(route==='/api/reopen-cut'){if(session.busy)throw new Error('BUSY');if(input.revision!==session.revision())throw new Error('STALE_REVISION');if(!session.status().rows.some(r=>r.id===input.id))throw new Error('ROW_NOT_FOUND');inputBusy=true;try{await production.reopenCut(input.id);await session.reopenListening(input.id);}finally{inputBusy=false;}}
      else if(route==='/api/finalize'){assertAdopted();if(input.confirmIrreversible!==true)throw new Error('FINAL_CONFIRMATION_REQUIRED');if(session.busy)throw new Error('BUSY');if(input.revision!==session.revision())throw new Error('STALE_REVISION');inputBusy=true;try{await production.finalize(session.status());}finally{inputBusy=false;}}
      else if(route==='/api/cancel'){previewEpoch++;skillController?.abort();cinema.cancel();bankCanceled=true;narrationCanceled=true;draftCanceled=true;session.cancel();video.cancel();promo.cancel();recordingJob?.abort();}
      else if(route==='/api/generate'){
        if(input.productionRevision!==undefined&&input.productionRevision!==production.finalInputsHash())throw new Error('STALE_REVISION');
        assertAdopted();if(!status().voiceConfirmed)throw new Error('VOICE_CONFIRMATION_REQUIRED');production.assertNoCorrections();
        if(input.consent!==true)return json(res,409,{error:'GENERATION_CONSENT_REQUIRED'});
        if(input.revision!==undefined&&input.revision!==session.revision())throw new Error('STALE_REVISION');
        const withMusic=input.createMusic===true,withVideo=input.createVideo===true;
        if(input.createVideo!==undefined&&typeof input.createVideo!=='boolean')throw new Error('INVALID_VIDEO_REQUEST');
        if(withVideo){if(!rendererRoot)throw new Error('VIDEO_RENDERER_REQUIRED');if(!session.status().rows.length||session.status().rows.some(r=>!r.reviewed))throw new Error('READING_REVIEW_REQUIRED');production.assertNoPendingImages(session.status());production.assertBookends(session.status());}
        if(withMusic&&production.status().musicEnabled!==true)throw new Error('MUSIC_DISABLED');
        if(input.createMusic!==undefined&&typeof input.createMusic!=='boolean')throw new Error('INVALID_MUSIC_PREFERENCE');
        if(!Array.isArray(input.ids)||(!input.ids.length&&!withMusic&&!withVideo))throw new Error('INVALID_SELECTION');
        assertReadyReadings(withVideo||!input.ids.length?undefined:input.ids);
        if(input.ids.length)session.validateGeneration(input.ids,{regenerate:input.regenerate===true});
        else musicTimeline(session.status());
        if(withMusic)await musicDependency();
        inputBusy=true;narrationError=null;narrationCanceled=false;narrationStage=input.ids.length?'ナレーションを作成しています…':'BGMを作成しています…';
        (async()=>{try{
          if(input.ids.length)await session.generate(input.ids,{regenerate:input.regenerate===true,titleRowId:production.status().bookends?.titleRowId});
          if(session.status().error)throw new Error(session.status().error);
          if(narrationCanceled)throw new Error('CANCELED');
          if((withMusic||withVideo)&&session.status().rows.some(row=>row.audioCurrent&&!row.listenedCurrent&&row.audioReview?.status==='needs_listening'))return;
          if(withMusic){narrationStage='BGMを作成しています…';await createMusic(input.musicDirection);}
          if(narrationCanceled)throw new Error('CANCELED');if(withVideo)await startPreviewVideo();
        }catch(error){narrationError=/^[A-Z][A-Z_]+$/.test(error.message)?error.message:'REQUEST_FAILED';}finally{inputBusy=false;narrationStage=null;}})();
        return json(res,202,{started:true});
      }else return json(res,404,{error:'NOT_FOUND'});
      return json(res,200,status());
    }catch(error){
      // Only known local codes leave the server. Raw exceptions and keys never do.
      const message=String(error.message||'');const safe=/^[A-Z][A-Z_]+(?:: HTTP \d{3})?$/.test(message)?message:'REQUEST_FAILED';
      return json(res,safe==='ROW_NOT_FOUND'?404:409,{error:safe});
    }
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  url='http://127.0.0.1:'+server.address().port;
  return {url,close:()=>new Promise((resolve,reject)=>{recordingJob?.abort();server.close(error=>error?reject(error):resolve());server.closeIdleConnections();})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const args=process.argv.slice(2);const value=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
  try{
    const outputDir=value('--output');if(!outputDir)throw new Error('OUTPUT_DIRECTORY_REQUIRED');
    await mkdir(outputDir,{recursive:true});const session=await NarrationSession.open({outputDir});
    if(value('--job')){if(session.status().rows.length)throw new Error('EXISTING_JOB_USE_IMPORT_UI');await session.replaceJob(JSON.parse(await readFile(value('--job'),'utf8')));}
    const service=await startServer({session,port:Number(value('--port')||6181),videoRendererRoot:value('--renderer-root')});
    console.log('NARRATION_STUDIO_READY '+service.url);
  }catch(error){console.error('NARRATION_STUDIO_START_FAILED '+(error.code||(/^[A-Z_]+$/.test(error.message)?error.message:'CHECK_OUTPUT_AND_PORT')));process.exitCode=1;}
}
