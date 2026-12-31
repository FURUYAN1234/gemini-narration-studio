// Optional, shared per-user install. Never run a package install hook or edit PATH globally.
import {createHash,randomUUID} from 'node:crypto'
import {execFile,spawn,fork} from 'node:child_process'
import {promisify} from 'node:util'
import {createReadStream,createWriteStream} from 'node:fs'
import {mkdir,mkdtemp,rename,rm,stat,lstat} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {fileURLToPath} from 'node:url'
import {homedir} from 'node:os'
import {join,resolve,dirname,delimiter,isAbsolute} from 'node:path'

const run=promisify(execFile), version='5.6.7', win=process.platform==='win32'
const supported=process.arch==='x64' && (win || process.platform==='linux')
const base=join(win?process.env.LOCALAPPDATA||join(homedir(),'AppData','Local'):join(homedir(),'.local','share'),'FURU','ffmpeg-skill',version)
const suffix=win?'.exe':'', name='ffmpeg-skill'+suffix, bin=join(base,name)
const skillHash=win?'a942c0e26d9a04b520423b4ab50b2750e38d905a625c55ace08d61f4a5e1c687':'0608b76dca472711df69a6ceb6e03369771af264496a8e29ce7cd903a2652dab'
const ffHashes=['ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07','df0199f606faa88e9ad192732a7c3987acfb647663534c297772e17730611a08']
const defaults={windowsHide:true,timeout:15000,maxBuffer:4194304}
async function matches(path,expected){
 try{
  if(!(await lstat(path)).isFile())return false
  const h=createHash('sha256')
  for await(const chunk of createReadStream(path))h.update(chunk)
  return h.digest('hex')===expected
 }catch{return false}
}
async function engine(extra){
 const paths=[...new Set([base,win&&join(process.env.LOCALAPPDATA||'', 'GeminiNarrationStudio','runtime','hyperframes','ffmpeg-8.1.2-essentials_build','bin'),...(process.env.PATH||'').split(delimiter),extra].filter(p=>p&&isAbsolute(p)))]
 for(const dir of paths){
  if(win&&!/^[a-z]:/i.test(dir))continue // The standalone program cannot discover FFmpeg on UNC PATH entries.
  const files=['ffmpeg','ffprobe'].map(n=>join(dir,n+suffix))
  try{
   if(dir===base && (!win||!(await matches(files[0],ffHashes[0]))||!(await matches(files[1],ffHashes[1]))))continue
   await Promise.all(files.map(p=>stat(p)))
   const {stdout}=await run(files[0],['-hide_banner','-filters'],defaults)
   if(!['loudnorm','blackdetect','freezedetect','silencedetect','tmix'].every(f=>stdout.includes(' '+f+' ')))continue
   if(!(await run(files[0],['-hide_banner','-encoders'],defaults)).stdout.includes(' libx264 '))continue
   await run(files[1],['-version'],defaults)
   return dir
  }catch{}
 }
}
export async function skillStatus(){
 const installed=Boolean(supported&&await matches(bin,skillHash)&&await engine())
 return {version,supported,installed}
}
async function extract(dir,url,hash,entries,signal){
 const archive=join(dir,'archive'+(url.endsWith('.zip')?'.zip':'.tar.gz'))
 const res=await fetch(url,{signal:AbortSignal.any([AbortSignal.timeout(1800000),...(signal?[signal]:[])])})
 if(!res.ok)throw Error('GitHub HTTP '+res.status)
 await pipeline(res.body,createWriteStream(archive,{flags:'wx'}))
 if(!await matches(archive,hash))throw Error('配布ファイルのSHA-256が一致しません')
 await run(win?join(process.env.SystemRoot,'System32','tar.exe'):'/usr/bin/tar',['-xf',archive,'-C',dir,...entries],{...defaults,signal,timeout:120000})
 await rm(archive)
}
async function setup(signal){
 if(!supported)throw Error('Windows / Linux x64 が必要です')
 await mkdir(base,{recursive:true,mode:0o700})
 const tmp=await mkdtemp(join(base,'.install-'))
 try{
  if(!await matches(bin,skillHash)){
   await extract(tmp,'https://github.com/kajisho5/ffmpeg-skill/releases/download/v'+version+'/ffmpeg-skill-'+version+(win?'-win32-x64.zip':'-linux-x64.tar.gz'),
    win?'647058479bafea1759ead5d174715b81260473257e27ad9f84a9f195176c76fc':'8cdd4150d61ea71a395df4f5552d0978b16785d38c0bdaff5a7cc7c413497e95',[name,'LICENSE'],signal)
   if(!await matches(join(tmp,name),skillHash))throw Error('ffmpeg-skill SHA-256 error')
   for(const f of ['LICENSE',name])await rename(join(tmp,f),join(base,f))
  }
  if(!await engine()){
   if(!win)throw Error('FFmpeg と ffprobe をパッケージ管理から導入してください')
   const files=['ffmpeg.exe','ffprobe.exe'],root='ffmpeg-9.1-essentials_build/bin/'
   await extract(tmp,'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip','b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',files.map(f=>root+f),signal)
   for(const [i,f] of files.entries()){
    const src=join(tmp,root,f)
    if(!await matches(src,ffHashes[i]))throw Error('FFmpeg SHA-256 error')
    await rename(src,join(base,f))
   }
  }
  const status=await skillStatus()
  if(!status.installed)throw Error('FFmpeg の機能を確認できません')
  await run(bin,['--version'],defaults)
  return status
 }finally{await rm(tmp,{recursive:true,force:true})}
}
let installation
export function installSkill({signal}={}){return installation??=setup(signal).finally(()=>{installation=null})}
function environment(dir){
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|TMPDIR|USERPROFILE|LOCALAPPDATA|APPDATA|HOME|LANG|LC_ALL|PATHEXT|SYSTEMDRIVE)$/i.test(k)))
 env.PATH=dir+(win?delimiter+join(process.env.SystemRoot,'System32'):':/usr/bin:/bin')
 return env
}
async function inspect(file,dir,opts){
 const {stdout}=await run(join(dir,'ffprobe'+suffix),['-v','error','-protocol_whitelist','file','-show_entries','stream=codec_type,width,height,duration:format=duration','-of','json',file],opts)
 const j=JSON.parse(stdout),v=j.streams.find(s=>s.codec_type==='video'),a=j.streams.find(s=>s.codec_type==='audio')
 if(!v||!(Number(j.format.duration)>0))throw Error('MP4を確認してください')
 return {v,a,duration:Number(j.format.duration)}
}
// Stop our encoder tree before releasing the project lock. execFile's default abort
// only terminates the CLI, leaving FFmpeg writing its temporary movie on Windows.
async function invokeSkill(args,{signal,env,cwd,timeout,maxBuffer}){
 signal?.throwIfAborted()
 const child=spawn(bin,args,{cwd,env,windowsHide:true,detached:!win,stdio:['ignore','pipe','ignore']})
 const pieces=[]
 let size=0,stopTask
 function stop(){
  if(stopTask||!child.pid||child.exitCode!==null||child.signalCode!==null)return
  if(win){
   stopTask=run(join(process.env.SystemRoot,'System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],defaults)
    .catch(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill()})
  }else{
   stopTask=Promise.resolve()
   try{process.kill(-child.pid,'SIGKILL')}catch(e){if(e.code!=='ESRCH')child.kill()}
  }
 }
 const timer=setTimeout(stop,timeout)
 signal?.addEventListener('abort',stop,{once:true})
 try{
  const code=await new Promise((ok,bad)=>{
   child.once('error',bad)
   child.once('close',ok)
   child.stdout.on('data',buf=>{size+=buf.length;if(size>maxBuffer)stop();else pieces.push(buf)})
  })
  await stopTask
  signal?.throwIfAborted()
  if(stopTask)throw Error('MP4の処理時間または検査結果のサイズが上限を超えました')
  const stdout=Buffer.concat(pieces).toString('utf8')
  if(code!==0)throw Object.assign(Error('ffmpeg-skill failed'),{code,stdout})
  return {stdout}
 }finally{clearTimeout(timer);signal?.removeEventListener('abort',stop)}
}
// The isolated job owns both the encoder and its temporary directory. Closing
// the editor server disconnects IPC, even when the server cannot run exit hooks.
export async function runSkill(input,action,{ffmpegDir,signal}={}){
 signal?.throwIfAborted()
 const worker=fork(fileURLToPath(import.meta.url),['--finish-job'],{
  execArgv:[],detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],
  env:{...environment(base),PATH:process.env.PATH||''}
 })
 let reply
 const cancel=()=>{if(worker.connected)worker.send({cancel:true},()=>{})}
 signal?.addEventListener('abort',cancel,{once:true})
 try{
  await new Promise((ok,bad)=>{
   worker.once('error',bad)
   worker.once('message',message=>{reply=message})
   worker.once('close',ok)
   worker.send({input,action,ffmpegDir})
  })
  signal?.throwIfAborted()
  if(!reply?.result)throw Error(reply?.error||'MP4の処理が中止されました')
  return reply.result
 }finally{signal?.removeEventListener('abort',cancel)}
}
async function finishJob(input,action,{ffmpegDir,signal}){
 if(!['check','normalize','vertical'].includes(action)||!isAbsolute(input)||!input.toLowerCase().endsWith('.mp4')||!(await lstat(input)).isFile())throw Error('MP4と操作を確認してください')
 const dir=await engine(ffmpegDir)
 if(!supported||!dir||!await matches(bin,skillHash))throw Error('ffmpeg-skill を導入してください')
 const opts={...defaults,timeout:1800000,env:environment(dir),cwd:base,signal}
 signal?.throwIfAborted()
 const before=await inspect(input,dir,opts)
 if(action==='normalize'&&!before.a)throw Error('音声トラックがありません')
 const check=action==='check'
 const filename='finish-'+action+'-'+randomUUID()+'.mp4'
 const stage=check?null:await mkdtemp(join(dirname(input),'.finish-'))
 const out=join(stage||dirname(input),filename)
 const args=check?['check',input,'--content']:action==='normalize'?['loudness',input,'--lufs','-14','--tp','-1','-o',out]:['fit',input,'--aspect','9:16','--fit','pad','-o',out]
 try{
  const result=await invokeSkill([...args,'--json'],opts).catch(e=>{
   if(check&&e.stdout&&Number.isInteger(e.code))return e
   throw Error('ffmpeg-skill の処理に失敗しました。音声・映像と空き容量を確認してください。')
  })
  const j=JSON.parse(result.stdout)
  const findings=check&&j.status==='failed'&&j.error?.code==='VERIFICATION_FAILED'&&j.checks?.some(r=>r.status==='FAIL')
  if(j.status!=='completed'&&!findings)throw Error('ffmpeg-skill が処理を完了できませんでした')
  if(check){
   if(!j.checks?.length)throw Error('検査結果を取得できません')
   const rows=j.checks.map(({id,status,value})=>({id,status,value}))
   const diff=Math.abs(Number(before.v.duration)-Number(before.a?.duration))
   const gap=Number.isFinite(diff)?'映像と音声の長さの差 '+diff.toFixed(3)+' 秒'+(diff>0.15?'（要確認）':''):'音声との長さ比較なし'
   const labels={audio:'音声',first_frame:'冒頭',resolution:'解像度',loudness:'音量',true_peak:'ピーク',black:'黒画面',frozen:'静止',silence:'無音',dropouts:'音切れ',frame_timing:'フレーム',flashes:'点滅'}
   const summary=[findings?'検査で問題を検出しました。該当箇所を再生してください':'検査結果',gap,...rows.filter(r=>labels[r.id]||['FAIL','WARN'].includes(r.status)).map(r=>(labels[r.id]||r.id)+' '+r.value+(['FAIL','WARN'].includes(r.status)?' 要確認':''))].join(' ／ ')
   return {summary,report:{failed:Boolean(findings),rows,durationDifference:Number.isFinite(diff)?diff:null}}
  }
  const after=await inspect(out,dir,opts)
  if(!j.verified||!!before.a!==!!after.a||Math.abs(before.duration-after.duration)>0.25||
    (action==='vertical'?(after.v.width!==1080||after.v.height!==1920):(after.v.width!==before.v.width||after.v.height!==before.v.height)))throw Error('出力の映像・音声・長さを確認できません')
  signal?.throwIfAborted()
  const destination=join(dirname(input),filename)
  await rename(out,destination)
  return {output:destination,summary:action==='vertical'?'縦動画 1080×1920 を別名保存しました':'音量調整版（目標 −14 LUFS）を別名保存しました'}
 }finally{if(stage)await rm(stage,{recursive:true,force:true,maxRetries:10,retryDelay:150})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv[2]==='--finish-job'&&process.send){
  const controller=new AbortController()
  process.once('disconnect',()=>controller.abort())
  process.once('message',async({input,action,ffmpegDir})=>{
   process.once('message',message=>{if(message?.cancel)controller.abort()})
   let reply
   try{reply={result:await finishJob(input,action,{ffmpegDir,signal:controller.signal})}}
   catch(error){reply={error:error.message}}
   if(process.connected)process.send(reply,()=>{if(process.connected)process.disconnect()})
  })
 }else try{console.log(JSON.stringify(process.argv[2]==='install'?await installSkill():await skillStatus()))}
 catch(e){console.error(e.message);process.exitCode=1}
}
