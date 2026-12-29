import {readFile,writeFile,rename,mkdir,rm,lstat} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {brotliDecompressSync} from 'node:zlib';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import manifest from './fx-manifest.json' with {type:'json'};
const root=fileURLToPath(new URL('.',import.meta.url));
const dir=join(root,'data','tools','fx');
const sha=b=>createHash('sha256').update(b).digest('hex');
const file=k=>join(dir,k+'-'+manifest[k].sum+'.mjs');
const error='演出パックが未導入または破損しています。「追加・修復」を実行してください。';
export async function fxBytes(k){
 const path=file(k),spec=manifest[k];
 try{
  const s=await lstat(path);if(!s.isFile()||s.size!==spec.size)throw Error();
  const b=await readFile(path);if(sha(b)!==spec.sum)throw Error();return b;
 }catch{throw Error(error)}
}
export async function fxSetup(install=false){
 const changed=[];
 for(const k of Object.keys(manifest)){
  try{await fxBytes(k);continue}catch{if(!install)return {ready:false}}
  await mkdir(dir,{recursive:true});
  const bytes=brotliDecompressSync(await readFile(join(root,'assets','fx-'+k+'.br')),{maxOutputLength:manifest[k].size});
  if(sha(bytes)!==manifest[k].sum)throw Error('同梱データのハッシュ不一致。配布元を確認してください。');
  const tmp=file(k)+'.'+randomUUID();
  try{await writeFile(tmp,bytes,{flag:'wx'});await rename(tmp,file(k));await fxBytes(k);changed.push(k)}
  finally{await rm(tmp,{force:true})}
 }
 return {ready:true,changed};
}
export async function prepareFx(plan,run){
 const ids=plan.fx?.effects;
 if(!ids?.length)return null;
 if(!(await fxSetup()).ready)throw Error(error);
 const aux={tracks:[],revision:manifest.view.sum};
 if(ids.includes('shards')){
  const m=await import('data:text/javascript;base64,'+(await fxBytes('physics')).toString('base64'));
  aux.tracks.push(await m.shards(plan.frames));
 }
 for(const name of ['genesis','infinigen'])if(ids.includes(name)){
  const data=await run(['fx_worker.py','sample',name],{variant:plan.fx.variant});
  if(name==='genesis')aux.tracks.push(data);else aux.trees=data;
 }
 return aux;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const status=await fxSetup(process.argv[2]==='install');
 console.log(JSON.stringify(status));if(!status.ready)process.exitCode=1;
}