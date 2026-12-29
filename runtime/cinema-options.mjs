import {MODELS,VOICES} from './core.mjs';
import * as z from 'zod/v4';
import {cinemaTiming,estimatedCinemaAudioUSD} from './cinema-timing.mjs';
import {ASTRA,IMAGE,NARRATORS,SPEECH} from './openai.mjs';
export const MODES=['standard','professional','cinematic','hyper','ultimate'];
export const SCENES=['auto','orbit','wave','prism','city','vortex','burst','grid','code','process','source'];
export const OPTIONS=z.object({
 mode:z.enum(MODES).default('standard'),model:z.string().regex(/^gpt-[a-z0-9.-]{1,50}$/).default(ASTRA),
 imageModel:z.enum([IMAGE,'gpt-image-2.6-sunburst']).optional(),
 voice:z.enum([...VOICES,...NARRATORS]).default(VOICES[0]),speechModel:z.enum([...MODELS,...SPEECH]).default(MODELS[0]),
 musicSource:z.enum(['ace-flash-hq','ace-flash','ace-step','builtin']).default('ace-flash-hq'),
 musicAsset:z.string().regex(/^([a-f0-9]{64}\.(mp3|wav))?$/).default(''),
 instructions:z.string().max(350).default('自然で明瞭な日本語。映画の予告編のように抑揚をつけ、落ち着いた速さで。'),
 quality:z.enum(['draft','hd','full','fine']).default('full'),
 style:z.enum(['auto','nova','ember','ice','jade','noir']).default('auto'),
 intensity:z.number().int().min(0).max(100).default(85),
 typography:z.enum(['auto','punch','glide','still','trailer']).default('auto'),
 camera:z.enum(['auto','dive','sweep','orbit','roll']).default('auto'),
 optics:z.number().min(20).max(85).default(43),
 particles:z.number().int().min(0).max(24000).default(5200),
 impact:z.boolean().default(true),physics:z.boolean().default(true),
 review:z.boolean().default(false),saveBlend:z.boolean().default(true),
 bgm:z.boolean().default(true),sfx:z.boolean().default(true),volume:z.number().min(0).max(100).default(36)
}).strict();
export const CUT=z.object({
 caption:z.string().trim().min(1).max(180),speech:z.string().trim().min(1).max(300),
 headline:z.string().trim().max(60).default(''),scene:z.enum(SCENES).default('auto'),
 mode:z.enum(['inherit',...MODES]).default('inherit'),asset:z.string().regex(/^([a-f0-9]{64}\.(?:mp4|webm|png|jpe?g|webp))?$/).default(''),
 note:z.string().max(180).default('')
}).strict();
export const PLAN=z.object({title:z.string().trim().min(1).max(100),brief:z.string().max(3600).default(''),options:OPTIONS,cuts:z.array(CUT).max(48).default([])}).strict();
export function resolveCut(options,cut){
 const mode=cut.mode==='inherit'?options.mode:cut.mode,tier=MODES.indexOf(mode);
 return {...options,mode,tier,scene:cut.scene,asset:cut.asset,note:cut.note,
  typography:tier?options.typography:'still',camera:tier>=2?options.camera:'sweep',optics:tier>=2?options.optics:50,
  intensity:tier?options.intensity:0,particles:tier>=3?options.particles:0,impact:tier>=3&&options.impact,physics:tier===4&&options.physics};
}
export function readPlan(input,ready=false){
 const plan=PLAN.parse(input);
 const {speechModel,voice,musicSource,musicAsset}=plan.options;
 if(!(MODELS.includes(speechModel)?VOICES:NARRATORS).includes(voice))throw new Error('INVALID_VOICE');
 if(musicSource==='builtin'&&musicAsset)throw new Error('INVALID_MUSIC_SOURCE');
 if(/(?:sk-[a-zA-Z0-9_-]{16,}|AIza[A-Za-z0-9_-]{24,})/.test(JSON.stringify(plan)))throw new Error('CREDENTIAL_IN_TEXT');
 if(ready&&(!plan.cuts.length||plan.cuts[0].caption!==plan.title||plan.cuts.length<2))throw new Error('TITLE_CALL_REQUIRED');
 return plan;
}
export function estimate(plan){
 const {duration,frames,audioSeconds,exceedsLimit}=cinemaTiming(plan);
 const advanced=plan.cuts.some(c=>!c.asset&&resolveCut(plan.options,c).tier>0)||(!plan.cuts.length&&plan.options.mode!=='standard');
 return {duration,frames,exceedsLimit,advanced,megabytes:Math.ceil(frames*(advanced?.58:.06)+80),
  audioUSD:estimatedCinemaAudioUSD(audioSeconds,plan.options.speechModel)};
}
