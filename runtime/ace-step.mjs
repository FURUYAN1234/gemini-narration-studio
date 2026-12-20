import path from 'node:path';
import {createHash,randomInt,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {atomicWrite} from './atomic-write.mjs';
const template={
 "1": {
  "class_type": "CheckpointLoaderSimple",
  "inputs": {
   "ckpt_name": "ace_step_1.5_turbo_aio.safetensors"
  }
 },
 "2": {
  "class_type": "TextEncodeAceStepAudio1.5",
  "inputs": {
   "clip": [
    "1",
    1
   ],
   "tags": "instrumental only, no vocals, understated jazz fusion, soft piano, warm bass, brushed drums, space for clear narration, graceful instrumental ending",
   "lyrics": "[Instrumental]",
   "seed": 0,
   "bpm": 108,
   "duration": 185,
   "timesignature": "4",
   "language": "en",
   "keyscale": "C major",
   "generate_audio_codes": true,
   "cfg_scale": 2,
   "temperature": 0.85,
   "top_p": 0.9,
   "top_k": 0,
   "min_p": 0
  }
 },
 "3": {
  "class_type": "ConditioningZeroOut",
  "inputs": {
   "conditioning": [
    "2",
    0
   ]
  }
 },
 "4": {
  "class_type": "EmptyAceStep1.5LatentAudio",
  "inputs": {
   "seconds": 185,
   "batch_size": 1
  }
 },
 "5": {
  "class_type": "ModelSamplingAuraFlow",
  "inputs": {
   "model": [
    "1",
    0
   ],
   "shift": 3
  }
 },
 "6": {
  "class_type": "KSampler",
  "inputs": {
   "model": [
    "5",
    0
   ],
   "seed": 0,
   "steps": 8,
   "cfg": 1,
   "sampler_name": "euler",
   "scheduler": "simple",
   "positive": [
    "2",
    0
   ],
   "negative": [
    "3",
    0
   ],
   "latent_image": [
    "4",
    0
   ],
   "denoise": 1
  }
 },
 "7": {
  "class_type": "VAEDecodeAudio",
  "inputs": {
   "samples": [
    "6",
    0
   ],
   "vae": [
    "1",
    2
   ]
  }
 },
 "8": {
  "class_type": "SaveAudioMP3",
  "inputs": {
   "audio": [
    "7",
    0
   ],
   "filename_prefix": "Narration",
   "quality": "320k"
  }
 }
};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=message=>{throw new Error(message)};
const endpoint='http://127.0.0.1:8188';
export function aceGraph(seconds,seed,prefix){
 const graph=structuredClone(template);
 const length=Math.min(180,Math.max(30,Math.ceil(seconds+8)));
 graph[2].inputs.duration=graph[4].inputs.seconds=length;
 graph[2].inputs.seed=graph[6].inputs.seed=seed;
 graph[8].inputs.filename_prefix=prefix;
 return graph;
}
export async function prepareAce({production,options,cache,signal,report,localOnly,seconds},request=fetch){
 const selected=options.musicAsset;
 if(selected){
  if(!production.status().assets.some(a=>a.file===selected))fail('ACE_ASSET_MISSING');
  const file=await production.assetPath(selected);
  if(sha(await readFile(file))!==selected.split('.')[0])fail('ACE_ASSET_INVALID');
  return {file,receipt:{source:'registered-audio',sha256:selected.split('.')[0]}};
 }
 const graph=aceGraph(seconds,0,'Narration');
 const stem=path.join(cache,'ace-'+sha(JSON.stringify(graph)));
 const file=stem+'.mp3',meta=stem+'.json';
 const saved=await readFile(meta,'utf8').then(JSON.parse).catch(e=>{if(e.code!=='ENOENT')fail('ACE_CACHE_INVALID')});
 if(saved?.sha256){
  if(sha(await readFile(file))!==saved.sha256)fail('ACE_CACHE_INVALID');
  return {file,receipt:saved};
 }
 if(localOnly)fail('ACE_CACHE_REQUIRED');
 const call=async(route,body,binary=false)=>{
  signal.throwIfAborted();
  const response=await request(endpoint+route,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})}).catch(()=>fail('ACE_UNAVAILABLE'));
  if(!response.ok)fail('ACE_REQUEST_FAILED');
  if(!binary)return response.json();
  if(Number(response.headers.get('content-length'))>32000000)fail('ACE_AUDIO_INVALID');
  const audio=Buffer.from(await response.arrayBuffer());
  if(audio.length<1024||audio.length>32000000||!(audio.toString('ascii',0,3)==='ID3'||audio[0]===255&&(audio[1]&224)===224))fail('ACE_AUDIO_INVALID');
  return audio;
 };
 let job=saved;
 if(!job){
  const queue=await call('/queue');
  if(queue.queue_running?.length!==0||queue.queue_pending?.length!==0)fail('ACE_BUSY');
  const prefix='Narration_'+randomUUID(),seed=randomInt(1,2147483647);
  const prompt=aceGraph(seconds,seed,prefix);
  const {prompt_id:id}=await call('/prompt',{prompt});
  if(!/^[a-f0-9-]{36}$/.test(id))fail('ACE_JOB_INVALID');
  job={source:'ace-step',id,prefix,seed,model:prompt[1].inputs.ckpt_name};
  await atomicWrite(meta,JSON.stringify(job));
 }
 report('ACE-Step で伴奏を用意しています　'+job.id,1);
 const {setTimeout:wait}=await import('node:timers/promises');
 for(let i=0;i<300;i++){
  const entry=(await call('/history/'+job.id))[job.id];
  if(entry?.status?.status_str==='error')fail('ACE_GENERATION_FAILED');
  const item=entry?.outputs?.[8]?.audio?.[0];
  if(item){
   if(item.type!=='output'||item.subfolder||!item.filename.startsWith(job.prefix)||!/^Narration_[a-f0-9_-]+[.]mp3$/i.test(item.filename))fail('ACE_AUDIO_INVALID');
   const bytes=await call('/view?'+new URLSearchParams({filename:item.filename,type:'output'}),null,true);
   const receipt={...job,sha256:sha(bytes)};
   await atomicWrite(file,bytes);
   await atomicWrite(meta,JSON.stringify(receipt));
   return {file,receipt};
  }
  await wait(2000,undefined,{signal});
 }
 fail('ACE_PENDING');
}
