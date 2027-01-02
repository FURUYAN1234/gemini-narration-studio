import {scratchVoice} from './scratch-voice.mjs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,stat,rename,copyFile,readdir} from 'node:fs/promises';
import {atomicWrite} from './atomic-write.mjs';
import {hyperframesInstallation} from './hyperframes-runtime.mjs';
import {findBlender,renderStage,run,setupBlender} from './blender.mjs';
import {prepareFlash} from './flash.mjs';
import {prepareAce} from './ace-step.mjs';
import {MODELS,VOICES,wavInfo} from './core.mjs';
import {readPlan,estimate,resolveCut,OPTIONS,SCENES} from './cinema-options.mjs';
import {graphics} from './cinema-type.mjs';
import {CINEMA_FPS,CINEMA_MAX_SECONDS,cinemaCutFrames,cinemaTiming} from './cinema-timing.mjs';
import {score} from './score.mjs';
import {fullDecodeVideo} from './video.mjs';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const voiceKey=(cut,options)=>digest([cut.speech,{model:options.speechModel,voice:options.voice,style:options.instructions}]);
const exists=async f=>!!(await stat(f).catch(()=>null))?.size;
const fail=x=>{throw new Error(x)};
// Generated cuts cannot select local assets or override production settings.
const storyboardFields={
 caption:{type:'string'},speech:{type:'string'},headline:{type:'string'},
 scene:{type:'string',enum:SCENES.filter(scene=>scene!=='auto'&&scene!=='source')},note:{type:'string'}
};
const storyboardFormat={
 type:'json_schema',name:'storyboard',strict:true,
 schema:{type:'object',additionalProperties:false,required:['cuts'],properties:{
  cuts:{type:'array',items:{type:'object',additionalProperties:false,required:Object.keys(storyboardFields),properties:storyboardFields}}
 }}
};
const sizes={draft:[960,540],hd:[1280,720],full:[1920,1080],fine:[1920,1080]};
function suggest(cut,i){
 if(cut.scene!=='auto')return cut.scene;
 const s=cut.caption+cut.note;
 if(!i)return 'orbit';
 if(/声|波|音|聴|聞|話/.test(s))return 'wave';
 if(/コード|開発|プログラ/.test(s))return 'code';
 if(/都市|街/.test(s))return 'city';
 if(/永続|試行|進捗|改善/.test(s))return 'process';
 if(/時間|加速|旅|走/.test(s))return 'vortex';
 return ['burst','grid','prism','wave','vortex'][i%5];
}
export class Cinema {
 constructor(session,production){
  this.session=session;this.production=production;
  this.dir=path.join(session.outputDir,'cinema');this.state={running:false,phase:'',id:null,ready:false};
 }
 async open(){
  try{const obj=JSON.parse(await readFile(path.join(this.dir,'project.json'),'utf8'));
   this.plan=readPlan(obj.plan);this.result=obj.result;
   if(!/^[a-f0-9-]{36}$/.test(this.result?.id)||!(await exists(this.movie())))this.result=null;
   if(this.result)this.state={id:this.result.id,ready:true,running:false,phase:'前回の映像'};
  }catch(e){if(e.code!=='ENOENT')throw new Error('CINEMA_SAVED_PLAN_INVALID')}
  return this;
 }
 movie(){return path.join(this.dir,this.result.id,'movie.mp4')}
 info(){return {...this.state,flashHQ:true,geminiModels:MODELS,geminiVoices:VOICES,revision:digest(this.plan||null),plan:this.plan,estimate:this.plan?estimate(this.plan):null,result:this.result||null,blender:this.blender?.version||null}}
 cancel(){this.controller?.abort()}
 async save(plan){
  await mkdir(this.dir,{recursive:true});
  await atomicWrite(path.join(this.dir,'project.json'),JSON.stringify({plan,result:this.result},null,2));this.plan=plan;
 }
 async action({op,plan,consent,version,options},viaMcp=false){
  if(op==='status')return this.info();
  if(op==='cancel'){this.cancel();return this.info()}
  if(this.state.running||this.locked)fail('BUSY');
  if(['plan','choose','catalog'].includes(op)&&this.session.supplier!=='openai')fail('OPENAI_REQUIRED');
  const ai=this.session.openAI;
  if(op==='detect'){this.blender=await findBlender();return this.info()}
  if(version!==digest(this.plan||null))fail('STALE_REVISION');
  this.locked=true;
  try{
   if(op==='catalog'){if(!ai)fail('API_KEY_REQUIRED');const choices=await ai.catalog();const selected=this.plan?.options;if(selected&&choices.models.includes(selected.model))ai.choose(selected.model,choices.images.includes(selected.imageModel)?selected.imageModel:undefined);return choices}
   if(op==='choose'&&!viaMcp){if(!ai)fail('API_KEY_REQUIRED');const parsed=OPTIONS.safeParse(options);if(!parsed.success)fail('INVALID_CINEMA_SETTINGS');ai.choose(parsed.data.model,parsed.data.imageModel);return {model:ai.model,imageModel:ai.image}}
   if(op==='setup'&&(viaMcp||consent!==true))fail('SETUP_REQUIRES_CLICK');
   const preview=op==='rehearse',reuseOnly=op==='remix',video=preview||reuseOnly||op==='render';
   if(op!=='setup'){
    if(!['save','plan','render','rehearse','remix'].includes(op))fail('INVALID_CINEMA_ACTION');
    try{plan=readPlan(plan,video)}catch(e){fail(e.name==='ZodError'?'INVALID_CINEMA_SETTINGS':e.message)}
    if(reuseOnly){
     if(!this.result||this.result.preview)fail('NO_VOICE_TAKE');
     for(const cut of plan.cuts)if(!await exists(path.join(this.dir,'cache',voiceKey(cut,plan.options)+'.wav')))fail('VOICE_CACHE_INCOMPLETE');
    }
    if(video){
     const cachedSeconds=preview?[]:await this.cachedSpeechSeconds(plan);
     if(cinemaTiming(plan,cachedSeconds).exceedsLimit)fail('CINEMA_ESTIMATED_DURATION_LIMIT');
    }
    if(op==='render'){
     if(!this.session.status().keyConfigured)fail('API_KEY_REQUIRED');
     if(MODELS.includes(plan.options.speechModel)!==(this.session.supplier==='gemini'))fail('VOICE_PROVIDER_MISMATCH');
     if(plan.options.review&&plan.options.mode==='ultimate'&&this.session.supplier!=='openai')fail('OPENAI_REQUIRED');
    }
    if(op==='plan'&&!ai)fail('API_KEY_REQUIRED');
    if(op!=='save'&&consent!==true)fail('GENERATION_CONSENT_REQUIRED');
    if(ai&&(op==='plan'||(op==='render'&&plan.options.review)))ai.choose(plan.options.model,plan.options.imageModel);
    if(video&&estimate(plan).advanced){
     this.blender=await findBlender();if(!this.blender)fail('BLENDER_REQUIRED');
    }
    if(video&&plan.cuts.some(c=>c.scene==='source'&&!c.asset))fail('ASSET_NOT_FOUND');
    if(video&&plan.cuts.some(c=>c.asset&&!this.production.status().assets.some(a=>a.file===c.asset)))fail('ASSET_NOT_FOUND');
    if(op!=='plan')await this.save(plan);
    if(op==='save'){if(this.session.supplier==='openai'&&ai?.available.includes(plan.options.model))ai.choose(plan.options.model,ai.images.includes(plan.options.imageModel)?plan.options.imageModel:undefined);return this.info()}
   }
   const id=randomUUID(),controller=new AbortController(),signal=controller.signal;
   this.controller=controller;this.mcp=viaMcp;
   this.state={running:true,id,phase:'準備中',ready:false,percent:0,op};
   const report=(phase,percent,download)=>{
    if(op==='setup'&&this.state.phase!==phase)this.state.phaseStarted=Date.now();
    this.state.phase=phase;
    if(percent!==undefined)this.state.percent=percent===null?null:Math.round(percent);
    if(download)this.state.download=download;else delete this.state.download;
   };
   this.done=(async()=>{
    if(op==='setup')this.blender=await setupBlender(signal,report);
    else if(op==='plan'){
     report('台本と各カットの演出を設計しています',12);
     const r=await ai.json('日本語の映像ディレクター。ユーザーのテーマと長さに従う。根拠のない数値は使わず、1カットにつき短い1文。最初のカットは指定の正式タイトルだけを表示し読み上げる。読みは発話用日本語とし英数字の読みも明示。2カット目以降は固有の短い見出しと発話通りの字幕を分ける。各カットの話題に沿う演出を考え、隣のカットと同じ構図や背景が連続しないようにする。既成3Dシーンは抽象背景です。画面の操作、実物や比較結果の説明が必要なら、利用者が画像・動画を登録して差し替える必要がある旨をnoteに書く。存在しない画面や素材を描写済みと扱わない。waveは音や時間軸、prismは光学や分岐、codeはコードで物を動かす抽象例、processは試行を重ねる進捗を描く。captionは180字、speechは300字、headlineは60字、noteは180字以内。最初のcaptionはtitleと完全一致。字幕と読みは空にしない。JSON形式 {"cuts":[{"caption":"字幕","speech":"読み","headline":"見出し","scene":"orbit|wave|city|burst|grid|vortex|prism|code|process から一つ","note":"カメラと色の指示"}]}。3〜8カット。',JSON.stringify({title:plan.title,brief:plan.brief,mode:plan.options.mode}),signal,storyboardFormat);
     signal.throwIfAborted();
     if(!Array.isArray(r.data?.cuts)||r.data.cuts.length<3||r.data.cuts.length>8)fail('INVALID_STORYBOARD_RESPONSE');
     let next;
     try{next=readPlan({...plan,cuts:r.data.cuts},true)}
     catch(e){if(e.name==='ZodError')fail('INVALID_STORYBOARD_RESPONSE');throw e}
     try{await this.save(next)}catch{fail('STORYBOARD_SAVE_FAILED')}
     this.state.requestId=r.requestId;
    }else{
     const result=await this.render({plan,ai,id,signal,report,preview,reuseOnly});signal.throwIfAborted();
     this.result=result;await this.save(plan);this.state.ready=true;
    }
    report(preview?'仮ナレーション試写が完成しました':video?'確認用動画が完成しました':op==='plan'?'台本の読みを確認してください':'セットアップ完了',100);
   })().catch(e=>{
    this.state.error=signal.aborted?'CANCELED':/^[A-Z_]+(: HTTP \d+)?$/.test(e.message)?e.message:'CINEMA_FAILED';
    delete this.state.download;
    if(op==='setup')this.state.phase=signal.aborted?'Blender の導入を中止しました。再度導入できます。':'Blender を導入できませんでした。';
    else this.state.phase=signal.aborted?'中断しました。作成済みのカットは再利用できます':'処理を完了できませんでした';
   }).finally(()=>{this.state.running=false;this.controller=null;this.mcp=false});
   return this.info();
  }finally{this.locked=false}
 }
 async cachedSpeechSeconds(plan){
  return Promise.all(plan.cuts.map(async cut=>{
   const file=path.join(this.dir,'cache',voiceKey(cut,plan.options)+'.wav');
   if(await exists(file))return wavInfo(await readFile(file)).durationSeconds;
  }));
 }
 async render({plan,ai,id,signal,report,preview=false,reuseOnly=false}){
  const env=await hyperframesInstallation();if(!env)fail('VIDEO_RENDERER_UNAVAILABLE');
  const {ffmpeg,ffprobe}=env,options=plan.options,[width,height]=sizes[options.quality];
  const cache=path.join(this.dir,'cache'),out=path.join(this.dir,id);
  await mkdir(cache,{recursive:true});await mkdir(out,{recursive:true});
  const ff=(cwd,args)=>run(ffmpeg,['-nostdin','-hide_banner','-v','error','-y',...args],{cwd,signal});
  const musicOptions={production:this.production,options,cache,signal,report,localOnly:preview||reuseOnly,seconds:estimate(plan).duration};
  const composeFlash=options.bgm&&options.musicSource.startsWith('ace-flash')&&!options.musicAsset;
  const validateTrack=async track=>{
   try{await ff(out,['-xerror','-i',track.file,'-map','0:a:0','-f','null','-'])}
   catch{signal.throwIfAborted();fail('ACE_AUDIO_INVALID')}
  };
  let ace=null;
  if(options.bgm&&options.musicSource!=='builtin'&&!composeFlash){
   ace=await prepareAce(musicOptions);
   await validateTrack(ace);
  }
  const shots=[],durations=[],cues=[],blends=[];
  let elapsed=0,totalFrames=0,guideVoice;
  for(const [i,cut] of plan.cuts.entries()){
   signal.throwIfAborted();
   const config=resolveCut(options,cut),no=i+1;
   const update=(text,f)=>report(no+' / '+plan.cuts.length+'　'+text,90*(i+f)/plan.cuts.length);
   const voice={model:options.speechModel,voice:options.voice,style:options.instructions};
   const key=preview?digest([cut.speech,'windows-preview-v1']):voiceKey(cut,options),wav=path.join(cache,key+'.wav');
   update('ナレーション',.01);
   let bytes;
   if(preview){const guide=await scratchVoice(cut.speech,cache,ffmpeg,signal);bytes=guide.bytes;guideVoice=guide.voice;await atomicWrite(wav,bytes)}
   else if(await exists(wav))bytes=await readFile(wav);
   else {
    if(reuseOnly)fail('VOICE_CACHE_INCOMPLETE');
    bytes=await this.session.cinemaSpeech(cut.speech,voice,signal);wavInfo(bytes);signal.throwIfAborted();
    await atomicWrite(wav,bytes);
   }
   const seconds=wavInfo(bytes).durationSeconds;
   const last=i===plan.cuts.length-1;
   const outro=last&&config.tier>0&&!cut.asset;
   const frames=cinemaCutFrames(seconds,{index:i,count:plan.cuts.length,tier:config.tier,asset:cut.asset});
   const sec=frames/CINEMA_FPS;durations.push(frames);cues.push(elapsed);totalFrames+=frames;
   elapsed=totalFrames/CINEMA_FPS;
   if(totalFrames>CINEMA_MAX_SECONDS*CINEMA_FPS)fail('CINEMA_DURATION_LIMIT');
   const scene=suggest(cut,i);
   const visualCut={...cut,caption:cut.caption.replace(/[\r\n]+/g,'')};
   const settings={...config,scene,frames,width,height,seed:parseInt(digest([visualCut.caption,i]).slice(0,7),16)};
   // The image model is used only by the editor for new assets.
   delete settings.imageModel;
   if(outro)settings.outro=true;
   if(settings.style==='auto')settings.style=['ice','nova','jade','ember','ice','noir'][i%6];
   if(settings.camera==='auto')settings.camera=['sweep','orbit','dive'][i%3];
   const dir=path.join(cache,digest(['continuous-3',visualCut,settings,key,digest(bytes.toString('base64')),plan.title,i]));
   await mkdir(dir,{recursive:true});
   const file=path.join(dir,'cut-type5-'+digest(cut.caption).slice(0,12)+'.mp4');
   if(!(await exists(file))){
    let visual;
    if(cut.asset){
     const input=await this.production.assetPath(cut.asset);
     visual=/\.(mp4|webm)$/.test(input)?['-stream_loop','-1','-i',input]:['-loop','1','-framerate','30','-i',input];
    }else if(config.tier){
     update('Blender 3D',.13);
     const complete=await Promise.all(Array.from({length:frames},(_,i)=>exists(path.join(dir,'frame'+String(i+1).padStart(5,'0')+'.jpg'))));
     if(!complete.every(Boolean))await renderStage(this.blender.exe,dir,settings,signal,f=>update('Blender  '+f+' / '+frames,.13+.68*f/frames));
     visual=['-framerate','30','-start_number','1','-i','frame%05d.jpg'];
    }else{
     visual=['-f','lavfi','-i','gradients=s='+width+'x'+height+':r=30:c0=0x04142b:c1=0x0c5263:speed=0.035'];
    }
    if(!cut.asset&&scene==='source')fail('ASSET_NOT_FOUND');
    update('字幕と音声を合成',.84);
    await writeFile(path.join(dir,'type.ass'),graphics(cut,plan.title,sec,{...config,preview,speechSeconds:seconds,narrationWav:bytes},i));
    const fadeDuration=outro?1.12:.13;
    const fade=Math.max(.01,sec-fadeDuration-(outro?.15:0));
    const vf='fps=30,scale='+width+':'+height+':force_original_aspect_ratio=decrease,pad='+width+':'+height+':(ow-iw)/2:(oh-ih)/2,setsar=1,'+(i?'drawbox=x=0:y=ih*0.766:w=iw:h=ih*0.234:color=0x030615@0.42:t=fill,':'')+'ass=type.ass,'+(last?'fade=out:st='+fade+':d='+fadeDuration+',':'')+'format=yuv420p';
    await ff(dir,[...visual,'-i',wav,'-map','0:v:0','-map','1:a:0','-vf',vf,'-af','aresample=48000,adelay=90:all=1,apad','-t',sec.toFixed(6),'-c:v','libx264','-threads','3','-crf','16','-preset','veryfast','-c:a','aac','-ar','48000','-ac','2','-b:a','192k','pending.mp4']);
    await rename(path.join(dir,'pending.mp4'),file);
   }
   if(config.saveBlend&&await exists(path.join(dir,'scene.blend'))){
    await copyFile(path.join(dir,'scene.blend'),path.join(out,no+'.blend'));blends.push(no);
   }
   await copyFile(file,path.join(out,no+'.mp4'));shots.push('file '+no+'.mp4\nduration '+sec.toFixed(6));
  }
  if(composeFlash){
   // Use measured speech and final shot durations, including the title and end hold.
   ace=await prepareFlash({...musicOptions,plan,seconds:elapsed,localOnly:preview,report:text=>report(text,90)});
   await validateTrack(ace);
  }
  report('BGM と効果音をミックスしています',91);
  await writeFile(path.join(out,'cuts.txt'),shots.join('\n')+'\n');
  await writeFile(path.join(out,'music.wav'),score(elapsed+.05,{...options,bgm:options.bgm&&!ace,fadeSeconds:1.3},cues));
  const music=ace?'[2:a]aresample=48000,atrim=duration='+elapsed+',asetpts=PTS-STARTPTS,volume='+options.volume/100*0.38+',afade=t=out:st='+Math.max(0,elapsed-1.6)+':d=1.3[ace];[bed][ace]amix=inputs=2:duration=first:normalize=0[back];':'';
  await ff(out,['-f','concat','-safe','1','-i','cuts.txt','-i','music.wav',...(ace?['-stream_loop','-1','-i',ace.file]:[]),'-filter_complex',
   '[0:a]aresample=async=1:first_pts=0,volume=1.12[voice];[1:a]volume=0.46[bed];'+music+'[voice]'+(ace?'[back]':'[bed]')+'amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.92:latency=1[mix]',
   '-map','0:v','-map','[mix]','-t',elapsed.toFixed(6),'-c:v','copy','-c:a','aac','-b:a',options.musicSource==='ace-flash-hq'?'320k':'192k','-movflags','+faststart','movie.mp4']);
  report('全フレームと音声を検査しています',95);
  const movie=path.join(out,'movie.mp4');
  await fullDecodeVideo(ffmpeg,movie,{signal});
  const probe=JSON.parse(await run(ffprobe,['-v','error','-show_streams','-of','json',movie],{signal}));
  const v=probe.streams.find(s=>s.codec_type==='video'),a=probe.streams.find(s=>s.codec_type==='audio');
  if(v?.width!==width||v?.height!==height||!a||+v.nb_frames!==durations.reduce((x,y)=>x+y,0)||Math.abs(+a.duration-elapsed)>.15)fail('CINEMA_LENGTH_MISMATCH');
  const result={id,width,height,frames:Number(v.nb_frames),duration:elapsed,blends,mode:options.mode,preview,model:preview||!options.review?null:options.model,speech:preview?'windows-local':options.speechModel,voice:preview?guideVoice:options.voice,bgm:options.bgm,music:ace?.receipt??(options.bgm?'builtin':null),sfx:options.sfx,signature:digest(plan)};
  if(!preview&&!reuseOnly&&options.mode==='ultimate'&&options.review){
   report('音声とカットの代表画像を照合しています',98);
   try{
    await ff(out,['-i','movie.mp4','-vn','-ac','1','-c:a','libmp3lame','-b:a','80k','check.mp3']);
    const parts=[{type:'input_text',text:JSON.stringify(plan.cuts.map(c=>c.caption))},{type:'input_audio',audio_url:'data:audio/mpeg;base64,'+(await readFile(path.join(out,'check.mp3'))).toString('base64')}];
    for(let i=0;i<cues.length;i++){
     await ff(out,['-ss',String(cues[i]+Math.min(1,durations[i]/60)),'-i','movie.mp4','-frames:v','1','-vf','scale=768:-2','check.jpg']);
     parts.push({type:'input_image',image_url:'data:image/jpeg;base64,'+(await readFile(path.join(out,'check.jpg'))).toString('base64')});
    }
    const r=await ai.json('日本語の映像検査。台詞一覧、音声全体、各カット代表画像の順。発音誤り、台詞や見出しの欠落、文字切れ、BGMと声のバランスを具体的に報告。動画全編の視認を主張しない。JSON {"summary":"200字以内の評価","issues":["箇所と改善案"]}',[{role:'user',content:parts}],signal);
    result.review={requestId:r.requestId,summary:String(r.data.summary).slice(0,400),issues:(r.data.issues||[]).map(i=>String(i).slice(0,240)).slice(0,10)};
   }catch(error){
    signal.throwIfAborted();
    const code=typeof error?.message==='string'&&/^[A-Z_]+(?:: HTTP \d{3})?$/.test(error.message)?error.message:'REVIEW_UNAVAILABLE';
    result.review={error:'REVIEW_UNAVAILABLE',code};
   }
  }
  await atomicWrite(path.join(out,'manifest.json'),JSON.stringify({plan,result,durations},null,2));
  return result;
 }
}
