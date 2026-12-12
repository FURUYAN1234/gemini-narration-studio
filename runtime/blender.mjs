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
export async function setupBlender(signal,progress){
 if(process.platform!=='win32'||process.arch!=='x64')throw new Error('WINDOWS_X64_REQUIRED');
 const previous=await findBlender(signal);
 if(previous)return previous;
 const dest=home();await mkdir(dest,{recursive:true});
 const dir=await mkdtemp(path.join(dest,'setup-'));
 try{
  progress('Blender '+release+' の公式 ZIP を取得しています');
  const res=await fetch('https://download.blender.org/release/Blender4.5/'+zip+'.zip',{signal,redirect:'error'});
  if(!res.ok)throw new Error('BLENDER_DOWNLOAD_FAILED');
  const hash=createHash('sha256');let size=0;
  async function* verify(stream){for await(const chunk of stream){size+=chunk.length;if(size>800000000)throw new Error('BLENDER_DOWNLOAD_FAILED');hash.update(chunk);yield chunk}}
  await pipeline(res.body,verify,createWriteStream(path.join(dir,'package.zip'),{flags:'wx'}),{signal});
  if(hash.digest('hex')!==expected)throw new Error('BLENDER_HASH_MISMATCH');
  progress('ハッシュを照合した配布版を展開して動作を確認しています');
  await run(path.join(process.env.SystemRoot,'System32','tar.exe'),['-xf','package.zip'],{cwd:dir,signal});
  const exe=path.join(dir,zip,'blender.exe');
  if((await probe(exe,signal))?.version!==release)throw new Error('BLENDER_VERSION_MISMATCH');
  await run(exe,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-P',script,'--','check'],{cwd:dir,signal,timeout:120000});
  if(!(await stat(path.join(dir,'check.png'))).size)throw new Error('BLENDER_TEST_FAILED');
  await rename(path.join(dir,zip),path.join(dest,zip));
  return await findBlender(signal);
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
