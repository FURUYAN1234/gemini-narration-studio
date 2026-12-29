// ACE Music https://acemusic.ai — shared model directory and lock with Animation Studio.
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash,randomInt} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {atomicWrite} from './atomic-write.mjs';
import {musicTimeline,MUSIC_MODEL} from './music.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function flashDirection(input){
 const time=input.timeline??musicTimeline(input.current);
 const duration=time.durationInFrames/time.fps;
 if(!Number.isFinite(duration)||duration<=0||duration>1200)throw Error('INVALID_MUSIC');
 const seconds=Math.min(180,Math.max(12,Math.ceil(duration+1)));
 const title=input.title||input.current?.title||'';
 const theme=[title,...time.rows.map(r=>r.caption)].join(' ').slice(0,800);
 const direction=String(input.direction||'').replace(/[\p{C}]/gu,' ').trim().slice(0,400);
 const text=direction||theme;
 const [bpm,style]=/躍動|高速|アップテンポ|疾走|活発|exciting|energetic/i.test(text)?[114,'light percussive pulse, muted guitar, brisk pizzicato strings']:
 /夜|静|雨|水面|calm|quiet/i.test(text)?[78,'delicate glass mallets, soft felt piano, raindrop-like notes, ambient pads']:
 /明る|楽しい|ポップ|bright/i.test(text)?[102,'warm acoustic guitar, soft marimba, light brushes']:[92,'gentle electronic pulse, warm piano, soft strings'];
 return {seconds,bpm,direction:['Original instrumental for spoken narration, restrained dynamics, uncluttered midrange',style,direction,'No speech, singing, lyrics or vocals'].filter(Boolean).join(', ')};
}
export async function flashMusic(input,signal,report=()=>{}){
 signal.throwIfAborted();
 const req={...flashDirection(input),seed:randomInt(1,2147483647)};
 const hq=input.quality!=='standard';
 const win=process.platform==='win32';
 const file=fileURLToPath(new URL(hq?'./narration_yue.py':'./narration_flash.py',import.meta.url));
 if(win&&!/^[a-z]:\\/i.test(file))throw Error('FLASH_NOT_READY');
 const linux=win?'/mnt/'+file[0].toLowerCase()+file.slice(2).replaceAll('\\','/'):file;
 const args=['-I','-B','-u',linux];
 const proc=spawn(win?'wsl.exe':'/usr/bin/python3',win?['-d','Ubuntu','--exec','/usr/bin/python3',...args]:args,{windowsHide:true,stdio:'pipe'});
 return new Promise((resolve,reject)=>{
  let log='',bytes=0,timedOut=false;
  const parts=[];
  const stop=()=>{proc.stdin.end()};
  signal.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(()=>{timedOut=true;stop()},7500000);
  proc.stdin.on('error',()=>{});
  proc.stdin.write(JSON.stringify(req)+'\n');
  proc.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes<=53000000)parts.push(chunk);else stop()});
  proc.stderr.on('data',chunk=>{log=(log+chunk.toString()).slice(-900);if(log.includes('FLASH_PROGRESS'))report()});
  proc.once('error',()=>reject(Error('FLASH_NOT_READY')));
  proc.once('close',code=>{
   clearTimeout(timer);signal.removeEventListener('abort',stop);
   if(signal.aborted)return reject(Error('CANCELED'));
   const version=/FLASH_VERSION=(v\d+\.\d+\.\d+)/.exec(log)?.[1];
   if(code||!version||timedOut||bytes<1024||bytes>53000000)return reject(Error(log.match(/FLASH_(?:HQ_REQUIRED|NOT_READY|BUSY|FFMPEG_REQUIRED)/)?.[0]||'FLASH_GENERATION_FAILED'));
   const audio=Buffer.concat(parts);
   if(hq?!(audio.toString('ascii',0,4)==='RIFF'&&audio.toString('ascii',8,12)==='WAVE'&&audio.readUInt32LE(24)===48000&&audio.readUInt16LE(22)===2&&audio.readUInt16LE(34)===24):audio.toString('ascii',0,3)!=='ID3'&&audio[0]!==255)return reject(Error('INVALID_MUSIC'));
   resolve({bytes:audio,extension:hq?'wav':'mp3',model:hq?MUSIC_MODEL:'ace-music-v1-flash',version,seed:req.seed});
  });
 });
}
export async function prepareFlash({plan,cache,signal,report,localOnly,seconds}){
 const hq=plan.options.musicSource==='ace-flash-hq';
 const model=hq?MUSIC_MODEL:'ace-music-v1-flash';
 const input={quality:hq?'high':'standard',title:plan.title,direction:plan.options.style==='auto'?'':({nova:'bright modern',ember:'energetic',ice:'quiet',jade:'acoustic',noir:'nocturnal noir'})[plan.options.style],timeline:{fps:30,durationInFrames:Math.ceil(seconds*30),rows:plan.cuts}};
 const key=sha(JSON.stringify([model,flashDirection(input),plan.title,plan.cuts.map(c=>c.caption)]));
 const file=path.join(cache,'flash-'+key+(hq?'.wav':'.mp3')),meta=file+'.json';
 const saved=await readFile(meta,'utf8').then(JSON.parse).catch(e=>{if(e.code!=='ENOENT')throw Error('ACE_CACHE_INVALID')});
 if(saved){
  if(saved.source!==model||sha(await readFile(file))!==saved.sha256)throw Error('ACE_CACHE_INVALID');
  return {file,receipt:saved};
 }
 if(localOnly)throw Error('ACE_CACHE_REQUIRED');
 const progress=()=>report(hq?'ACE Music → YuE2 で高音質の伴奏を作っています':'ACE Music v1 Flash で伴奏を作っています',1);
 progress();
 const result=await flashMusic(input,signal,progress);
 signal.throwIfAborted();
 const receipt={source:model,version:result.version,seed:result.seed,sha256:sha(result.bytes)};
 await atomicWrite(file,result.bytes);await atomicWrite(meta,JSON.stringify(receipt));
 return {file,receipt};
}
