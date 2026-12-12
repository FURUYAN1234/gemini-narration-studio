import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,readdir,readFile,mkdtemp,rename,stat,rm,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const release='4.5.5';
const zip='blender-'+release+'-windows-x64';
const expected='0674f9ce87d65d35015645a24dd0a3221f93b95d81a5b2be72c49991f32f23af';
const home=()=>path.join(process.env.LOCALAPPDATA||process.cwd(),'GeminiNarrationStudio','runtime','blender');
export function run(command,args,{signal,cwd,onLine,timeout=3600000}={}){
 signal?.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],shell:false});
  let text='',err='',timed=false;
  const kill=()=>child.kill(),timer=setTimeout(()=>{timed=true;kill()},timeout);
  signal?.addEventListener('abort',kill,{once:true});
  child.stdout.on('data',data=>{text=(text+data).slice(-32000);onLine?.(data.toString())});
  child.stderr.on('data',data=>err=(err+data).slice(-2000));
  child.on('error',()=>reject(new Error('PROGRAM_UNAVAILABLE')));
  child.once('close',code=>{
    clearTimeout(timer);signal?.removeEventListener('abort',kill);
    if(code||timed||signal?.aborted)reject(new Error(signal?.aborted?'CANCELED':timed?'PROGRAM_TIMEOUT':'RENDER_FAILED'));
    else resolve(text);
  });
 });
}
const script=fileURLToPath(new URL('./stage.py',import.meta.url));
async function probe(exe,signal){
 if(!(await stat(exe).catch(()=>null))?.isFile())return null;
 const version=(await run(exe,['--version'],{signal,timeout:30000})).match(/Blender (\d+\.\d+\.\d+)/)?.[1];
 if(!version||!/^4\.5\./.test(version))return null;
 return {exe,version};
}
export async function findBlender(signal){
 const local=process.env.LOCALAPPDATA;
 const root=path.join(local||'','blender-benchmark-launcher','blender-versions');
 const folders=[path.join(home(),zip),path.join(process.env.ProgramFiles||'C:/Program Files','Blender Foundation','Blender 4.5')];
 if(local)for(const id of await readdir(root).catch(()=>[]))for(const v of await readdir(path.join(root,id)).catch(()=>[]))
  if(/^blender-4\.5\.\d+-windows-x64$/.test(v))folders.push(path.join(root,id,v));
 for(const folder of folders){
  signal?.throwIfAborted();
  const result=await probe(path.join(folder,'blender.exe'),signal).catch(()=>null);
  if(result)return result;
 }
 return null;
}
const sizeLimit=800_000_000;
export function downloadMeter(headers,progress,now=()=>performance.now()){
 const length=Number(headers.get('content-length'));
 const total=Number.isSafeInteger(length)&&length>0&&(!headers.get('content-encoding')||headers.get('content-encoding')==='identity')?length:null;
 if(total>sizeLimit)throw new Error('BLENDER_DOWNLOAD_FAILED');
 let received=0,previous=0,stamp=now(),lastChunk=stamp,speed=0;
 return {
  add(bytes){
   if(!bytes)return;
   received+=bytes;lastChunk=now();
   if(received>sizeLimit||(total&&received>total))throw new Error('BLENDER_DOWNLOAD_FAILED');
  },
  tick(){
   const time=now(),seconds=(time-stamp)/1000;
   if(seconds<=0)return;
   const stalled=time-lastChunk>=5000;
   if(stalled)speed=0;
   else if(received>previous){
    const sample=(received-previous)/seconds;
    speed=speed ? .65*speed+.35*sample:sample;
    previous=received;stamp=time;
   }
   const percent=total&&received?Math.min(99,Math.floor(received*100/total)):null;
   const remaining=speed&&total?Math.ceil((total-received)/speed):null;
   progress(stalled?'受信待ちです。通信の再開を待っています':'Blender をダウンロード中',percent,{received,total,speed:Math.round(speed),remaining});
  },
  finish(){
   if(!received||(total&&total!==received))throw new Error('BLENDER_DOWNLOAD_FAILED');
  }
 };
}
export async function setupBlender(signal,progress){
 if(process.platform!=='win32'||process.arch!=='x64')throw new Error('WINDOWS_X64_REQUIRED');
 progress('インストール済みの Blender を確認中',null);
 const previous=await findBlender(signal);
 signal.throwIfAborted();
 if(previous)return previous;
 const dest=home();await mkdir(dest,{recursive:true});
 let failure='BLENDER_DOWNLOAD_FAILED';
 const dir=await mkdtemp(path.join(dest,'setup-'));
 try{
  progress('Blender '+release+' のダウンロード先に接続中',null);
  const res=await fetch('https://download.blender.org/release/Blender4.5/'+zip+'.zip',{signal,redirect:'error'}).catch(()=>{throw new Error('BLENDER_DOWNLOAD_FAILED')});
  if(!res.ok||!res.body){await res.body?.cancel();throw new Error('BLENDER_DOWNLOAD_FAILED')}
  let meter;
  try{meter=downloadMeter(res.headers,progress)}catch(e){await res.body.cancel();throw e}
  const hash=createHash('sha256');
  async function* verify(stream){
   for await(const chunk of stream){meter.add(chunk.length);hash.update(chunk);yield chunk}
  }
  const timer=setInterval(()=>meter.tick(),500);
  try{
   await pipeline(res.body,verify,createWriteStream(path.join(dir,'package.zip'),{flags:'wx'}),{signal});
   meter.finish();
  }catch(e){throw new Error(e.code==='ENOSPC'?'BLENDER_DISK_FULL':'BLENDER_DOWNLOAD_FAILED')}
  finally{clearInterval(timer)}
  progress('ダウンロード完了。ファイルを照合中',null);
  if(hash.digest('hex')!==expected)throw new Error('BLENDER_HASH_MISMATCH');
  failure='BLENDER_EXTRACT_FAILED';
  progress('ZIP を展開中。数分かかることがあります',null);
  await run(path.join(process.env.SystemRoot,'System32','tar.exe'),['-xf','package.zip'],{cwd:dir,signal});
  failure='BLENDER_START_FAILED';
  progress('Blender のバージョンを確認中',null);
  const exe=path.join(dir,zip,'blender.exe');
  if((await probe(exe,signal))?.version!==release)throw new Error('BLENDER_VERSION_MISMATCH');
  failure='BLENDER_TEST_FAILED';
  progress('Blender を起動してテスト画像を作成中',null);
  await run(exe,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-P',script,'--','check'],{cwd:dir,signal,timeout:120000});
  if(!(await stat(path.join(dir,'check.png'))).size)throw new Error('BLENDER_TEST_FAILED');
  signal.throwIfAborted();
  failure='BLENDER_INSTALL_FAILED';
  progress('専用フォルダーに配置中',null);
  await rename(path.join(dir,zip),path.join(dest,zip));
  const installed=await findBlender(signal);
  if(!installed)throw new Error('BLENDER_TEST_FAILED');
  return installed;
 }catch(error){
  if(signal.aborted)throw error;
  if(error.code==='ENOSPC')throw new Error('BLENDER_DISK_FULL');
  if(/^BLENDER_[A-Z_]+$/.test(error.message))throw error;
  throw new Error(failure,{cause:error});
 }finally{await rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
export async function renderStage(exe,dir,plan,signal,progress){
 await mkdir(dir,{recursive:true});
 await writeFile(path.join(dir,'scene.json'),JSON.stringify(plan));
 await run(exe,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-P',script,'--','scene.json'],{cwd:dir,signal,onLine(line){
  const f=line.match(/Fra:(\d+)/);if(f)progress(Number(f[1]));
 }});
 if(!(await stat(path.join(dir,'frame'+String(plan.frames).padStart(5,'0')+'.jpg'))).size)throw new Error('MISSING_FRAME');
}
