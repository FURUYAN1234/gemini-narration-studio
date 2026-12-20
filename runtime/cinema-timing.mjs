export const CINEMA_FPS=30;
export const CINEMA_MAX_SECONDS=600;
export const CINEMA_NEAR_LIMIT_SECONDS=540;

export function estimatedCinemaAudioUSD(audioSeconds,speechModel){
 // Realtime assistant audio accrues one token every 50 ms ($20/1M).
 if(speechModel?.startsWith('gemini-'))return null;
 return speechModel==='gpt-4o-mini-tts'?audioSeconds*.015/60:audioSeconds*20*20/1e6;
}

export function estimateSpeechSeconds(speech){
 return speech.trim().length/6.2;
}

export function cinemaCutFrames(speechSeconds,{index,count,tier,asset}){
 const last=index===count-1;
 const tail=last&&tier>0&&!asset?1.75:index===0?.56:last?.78:.36;
 return Math.ceil((speechSeconds+tail)*CINEMA_FPS);
}

export function cinemaTiming(plan,speechSeconds=[]){
 const count=plan.cuts.length;
 const readings=plan.cuts.map((cut,index)=>speechSeconds[index]??estimateSpeechSeconds(cut.speech));
 const frames=count?plan.cuts.reduce((sum,cut,index)=>{
  const mode=cut.mode==='inherit'||!cut.mode?plan.options.mode:cut.mode;
  return sum+cinemaCutFrames(readings[index],{index,count,tier:mode==='standard'?0:1,asset:cut.asset});
 },0):20*CINEMA_FPS;
 return {frames,duration:Math.ceil(frames/CINEMA_FPS),
  audioSeconds:count?readings.reduce((sum,seconds)=>sum+seconds,0):20,
  exceedsLimit:frames>CINEMA_MAX_SECONDS*CINEMA_FPS};
}
