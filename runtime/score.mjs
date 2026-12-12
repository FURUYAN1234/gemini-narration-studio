import {wrapPCM} from './openai.mjs';
import {hyperframesInstallation} from './hyperframes-runtime.mjs';
import {run} from './blender.mjs';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {musicTimeline} from './music.mjs';
export function score(seconds,{bgm=true,sfx=true,volume=36,style='nova',mode,intensity=85,impact=false,fadeSeconds=.28}={},cues=[0]){
 const pcm=Buffer.alloc(2*Math.ceil(seconds*24000));
 const beat=60/(style==='ember'?136:116),notes=[110,164.814,220,329.63,440,659.25,880,987.77];
 let k=0,seed=1781,low=0;
 const tau=2*Math.PI,s=Math.sin;
 for(let i=0;i<pcm.length/2;i++){
  const t=i/24000,step=Math.floor(t/beat),tick=t%beat;
  while(cues[k+1]<=t)k++;
  const x=t-cues[k],next=(cues[k+1]??seconds)-t;
  const noise=((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648)-1;
  low+=.24*(noise-low);
  const root=[1,.793700526,.890898718,1.189207][Math.floor(step/8)%4];
  const phase=tau*t*root,pluck=notes[[1,3,2,5,4,2,3,6,2,3,4,7,2,4,3,5][Math.floor(2*t/beat)%16]];
  const pad=.19*s(phase*55)+.085*(s(phase*110)+s(phase*164.8)+s(phase*220.3)+s(phase*261.6));
  const rhythm=.47*s(tau*(54*tick+1.58*(1-Math.exp(-48*tick))))*Math.exp(-15*tick)
    +(.14*(noise-low)*Math.exp(-85*(t%(beat/2))))+(step%2?.28*low*Math.exp(-13*tick):0);
  const synth=.17*(s(phase*pluck)+.25*s(phase*pluck*2))*Math.exp(-10*(t%(beat/2)));
  const score=bgm?((pad+synth)*(.77-.23*Math.cos(tau*tick/beat))+rhythm):0;
  const fx=sfx?.48*s(tau*(43*x+3.5*(1-Math.exp(-30*x))))*Math.exp(-6*x)+.35*low*(Math.exp(-6*x)+(k+1<cues.length?Math.exp(-8*next):0))+.09*s(tau*(470*x-48*x*x))*Math.exp(-7*x):0;
  const hitImpact=.62*s(tau*(48*x+2.45*(1-Math.exp(-29*x))))*Math.exp(-5.9*x);
  const blast=.43*(noise-low)*Math.exp(-19*x)+.42*low*Math.exp(-7*x);
  const pre=k+1<cues.length&&next<.64?(.11*noise+.42*low+.16*s(tau*(155*next+105*next*next)))*Math.pow(1-next/.64,1.8):0;
  const snapTime=x-.22;
  const snap=snapTime>0?.20*(noise-low)*Math.exp(-21*snapTime):0;
  const digital=.1*s(tau*(420*x-73*x*x))*Math.exp(-10*x);
  const trailer=mode==='ultimate'&&intensity>=90;
  const emphasis=sfx&&trailer&&impact?(hitImpact+blast+pre+snap+digital)*(.74+.24*(intensity-90)/10):fx*.6;
  const voiceSpace=trailer?.73+.27*Math.exp(-6*x):1;
  pcm.writeInt16LE(Math.round(28500*Math.tanh(score*volume/100*voiceSpace+emphasis)*Math.min(1,t/.025,(seconds-t)/fadeSeconds)),i*2);
 }
 return wrapPCM(pcm);
}
export async function studioScore(input,signal){
 const tools=await hyperframesInstallation();if(!tools)throw new Error('VIDEO_RENDERER_UNAVAILABLE');
 const timeline=input.timeline||musicTimeline(input.current);
 const dir=await mkdtemp(path.join(tmpdir(),'studio-score-'));
 try{
  const seconds=Math.max(3,Math.min(65,timeline.durationInFrames/timeline.fps));
  await writeFile(path.join(dir,'score.wav'),score(seconds,{volume:82,sfx:false,style:/速|激|アップテンポ/.test(input.direction)?'ember':'nova'}));
  await run(tools.ffmpeg,['-v','error','-i','score.wav','-c:a','libmp3lame','-b:a','192k','score.mp3'],{signal,cwd:dir});
  return {bytes:await readFile(path.join(dir,'score.mp3')),durationSeconds:seconds,extension:'mp3'};
 }finally{await rm(dir,{recursive:true,force:true})}
}
