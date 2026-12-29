import {readFile,writeFile,mkdir,rm,mkdtemp,access} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {prepareFx,fxBytes} from './fx-runtime.mjs';
import {validateThree} from './three-plan.mjs';
import {validateSceneAsset} from './scene-assets.mjs';
import {extendedStages,sceneStages} from './scene-plan.mjs';

export async function prepareThree(input,{projects,run,data}){
 let p=input.plan;
 if(input.id){
  const saved=await projects.status(input.id);
  if(input.hash!==saved.hash||input.revision!==saved.revision)throw Error('最新の設計を読み直してください');
  const c=saved.design.cuts.find(c=>c.cutId===input.cutId);
  if(extendedStages.includes(c?.sceneId))throw Error('この背景はBlenderで試写してください');
  if(!c||c.frames<2||c.mode==='keep2d'||c.actor||c.frames>1440)throw Error('2〜1440フレームの背景または合成カットを選んでください');
  const spec={stage:c.sceneId,frames:c.frames,vertical:saved.design.mode==='short',camera:c.camera};
  const {keys}=await run(['three_stage.py'],spec);
  p={...spec,keys};
 }
 const plan=validateThree(p);
 if(input.id)plan.backgroundOnly=true;
 const asset=await threeFile(plan,data,run);
 const digest=createHash('sha256').update(JSON.stringify(plan)).update(await readFile(asset));
 if(plan.audioId){
  const wav=await readFile(join(data,'mv-assets',plan.audioId+'.audio'));
  if(wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')throw Error('音源はWAVで指定してください');
  digest.update(wav);
 }
 const aux=await prepareFx(plan,run);
 if(aux)digest.update(JSON.stringify(aux));
 const hash=digest.digest('hex');
 return {plan,hash,asset,aux};
}
export async function threeFile(plan,data,run){
 if(plan.stage==='glb'&&typeof plan.assetId==='string'&&/^[a-f0-9-]{36}$/.test(plan.assetId)){
  const path=join(data,'scene-assets',plan.assetId+'.glb');
  await validateSceneAsset(path,'glb');return path;
 }
 if(!sceneStages.includes(plan.stage))throw Error('背景を確認してください');
 const path=join(data,'cache','three-'+plan.stage+'.glb');
 if(!existsSync(path))await run(['three_stage.py'],{stage:plan.stage});
 return path;
}
export function sampleFrames(plan,frames){
 const a=frames??[...new Set([0,Math.floor((plan.frames-1)/2),plan.frames-1])];
 if(!Array.isArray(a)||!a.length||a.length>8||a.some((v,i)=>!Number.isInteger(v)||v<0||v>=plan.frames||i&&a[i-1]>=v))
  throw Error('試写は昇順で1〜8フレームを指定してください');
 return a;
}
function chromium(){
 const list=process.platform==='win32'?[process.env.ProgramFiles+'\\Google\\Chrome\\Application\\chrome.exe',process.env['ProgramFiles(x86)']+'\\Microsoft\\Edge\\Application\\msedge.exe']:['/usr/bin/chromium','/usr/bin/google-chrome'];
 const bins=list.filter(x=>existsSync(x));
 if(!bins.length)throw Error('描画用のChromeまたはEdgeが必要です');
 return bins;
}
// The isolated browser has only this scene, no editor session, file listing or debug port.
export async function withRenderer(bins,attempt){
 let failure;
 for(const bin of bins){
  try{return await attempt(bin)}
  catch(e){
   if(e.code!=='STUDIO_BROWSER_START')throw e;
   failure=e;
  }
 }
 throw failure||Error('描画用のChromeまたはEdgeが必要です');
}
export async function renderThree(source,frames,width,onFrame){
 const bins=chromium();
 return withRenderer(bins,bin=>renderAttempt(source,frames,width,onFrame,bin,bin===bins.at(-1)?420000:90000));
}
async function renderAttempt(source,frames,width,onFrame,bin,startupMs){
 const {plan,asset}=source;
 const model=await readFile(asset);
 const js=source.aux?await fxBytes('view'):await readFile(new URL('./assets/three-view.mjs',import.meta.url));
 const profile=await mkdtemp(join(tmpdir(),'studio-three-'));
 const path='/'+randomBytes(24).toString('hex')+'/';
 let origin,child,timer,done,fail,index=0,writing=false;
 const complete=new Promise((ok,bad)=>{done=ok;fail=bad});
 let opened=false;
 const stopped=()=>fail(opened?Error('描画用ブラウザーが終了しました'):Object.assign(Error('描画用ブラウザーが起動しませんでした'),{code:'STUDIO_BROWSER_START'}));
 const watchdog=()=>{
  clearTimeout(timer);
  timer=setTimeout(()=>opened?fail(Error('Three.jsの描画が90秒間応答しません')):stopped(),opened?90000:startupMs);
 };
 const client=`import {createView} from './view';
 try {
  const canvas=document.querySelector('canvas');
  const {plan,frames,width,aux}=await (await fetch('./job')).json();
  const view=await createView(canvas,plan,'./model',width,aux);
  for(const frame of frames){
   view.draw(frame);
   const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',.97));
   if(!blob||!(await fetch('./frame/'+frame,{method:'POST',body:blob})).ok)throw Error('フレーム保存失敗');
  }
  view.dispose();
 }catch(e){await fetch('./error',{method:'POST',body:String(e.message).slice(0,300)})}`;
 const server=createServer(async(req,res)=>{
  try{
   if('http://'+req.headers.host!==origin||!req.url.startsWith(path)){res.writeHead(403);return res.end()}
   const name=req.url.slice(path.length);
   const send=(type,value)=>{res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; img-src 'self' blob:; object-src 'none'; frame-ancestors 'none'"});res.end(value)};
   if(req.method==='GET'){
    if(!opened&&name===''){opened=true;watchdog()}
    if(name==='')return send('text/html; charset=utf-8','<!doctype html><canvas></canvas><script type="module" src="./client"></script>');
    if(name==='view')return send('text/javascript',js);
    if(name==='client')return send('text/javascript',client);
    if(name==='model')return send('model/gltf-binary',model);
    if(name==='job')return send('application/json',JSON.stringify({plan,frames,width,aux:source.aux}));
   }
   if(req.method!=='POST'||req.headers.origin!==origin||writing||!(name==='error'||name==='frame/'+frames[index])){res.writeHead(400);return res.end()}
   writing=true;
   const parts=[];let n=0;
   for await(const b of req){n+=b.length;if(n>6*1024*1024)throw Error('描画サイズが大きすぎます');parts.push(b)}
   const bytes=Buffer.concat(parts);
   if(name==='error')throw Error(bytes.toString().slice(0,300));
   if(bytes[0]!==255||bytes[1]!==216||n<500)throw Error('JPEG出力エラー');
   await onFrame(frames[index++],bytes);
   writing=false;watchdog();res.end('ok');if(index===frames.length)done();
  }catch(e){res.writeHead(500);res.end();fail(e)}
 });
 try{
  await new Promise((ok,bad)=>server.once('error',bad).listen(0,'127.0.0.1',ok));
  origin='http://127.0.0.1:'+server.address().port;
  child=spawn(bin,['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions','--user-data-dir='+profile,origin+path],{windowsHide:true,stdio:'ignore'});
  child.once('error',stopped);child.once('exit',stopped);
  watchdog();await complete;
 }finally{
  clearTimeout(timer);server.close();server.closeAllConnections();child?.kill();
  await rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:180}).catch(()=>{});
 }
}
export async function previewThree(p,ctx){
 const source=await prepareThree(p,ctx),images=[];
 await renderThree(source,sampleFrames(source.plan,p.frames),640,(frame,b)=>images.push({frame,data:b.toString('base64')}));
 return {fx:source.plan.fx,hash:source.hash,backgroundOnly:!!source.plan.backgroundOnly,frames:images.map(x=>x.frame),images};
}
export async function exportThree(p,ctx,task){
 const {data,run}=ctx;
 const source=await prepareThree(p,ctx),{plan}=source;
 if(p.hash!==source.hash||plan.backgroundOnly)throw Error('変更後の設計を単独の3Dカットとして再試写してください');
 if(plan.audioId)await access(join(data,'mv-assets',plan.audioId+'.audio'));
 const folder=join(data,task.id);
 await mkdir(folder);
 await writeFile(join(folder,'three.json'),JSON.stringify(plan));
 const framePath=f=>join(folder,String(f).padStart(5,'0')+'.jpg');
 const all=Array.from({length:plan.frames},(_,i)=>i);
 try{
  await renderThree(source,all,1920,async(f,bytes)=>{
   await writeFile(framePath(f),bytes);task.frame=f+1;task.frames=plan.frames;task.stage='Three.js '+task.frame+' / '+plan.frames;
  });
  task.stage='MP4に書き出し中';
  task.checks=await run(['three_stage.py'],{encode:task.id,audioId:plan.audioId,frames:plan.frames});
  task.url='/movie/'+task.id;task.stage=task.checks.reviewFrames.length
    ?'暗転・遮り候補を確認してください。フレーム '+task.checks.reviewFrames.slice(0,12).join(', ')
    :'Three.js 書き出し完了';
 }finally{for(const f of all)await rm(framePath(f),{force:true})}
}