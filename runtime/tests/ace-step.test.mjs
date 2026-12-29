import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepareAce,aceGraph} from '../ace-step.mjs';
import {readPlan,estimate,MODES} from '../cinema-options.mjs';
import {NarrationSession} from '../core.mjs';
import {SPEECH} from '../openai.mjs';
async function fixture(t){
 const cache=await mkdtemp(join(tmpdir(),'ace-check-'));
 t.after(()=>rm(cache,{recursive:true,force:true}));
 return {cache,options:{},signal:new AbortController().signal,report(){},seconds:13};
}
test('new projects always use Gemini and ACE regardless of visual tier',()=>{
 for(const mode of MODES){
  const plan=readPlan({title:'朝',options:{mode}});
  assert.equal(plan.options.speechModel,'gemini-3.8-flash-tts');
  assert.equal(plan.options.voice,'Kore');
  assert.equal(plan.options.musicSource,'ace-flash-hq');
  assert.equal(readPlan({title:'legacy',options:{mode,musicSource:'ace-step'}}).options.musicSource,'ace-step');
  assert.equal(plan.options.bgm,true);
  assert.equal(estimate(plan).audioUSD,null);
 }
 assert.throws(()=>readPlan({title:'x',options:{voice:'marin'}}),/INVALID_VOICE/);
 assert.equal(readPlan({title:'x',options:{voice:'marin',speechModel:SPEECH[0]}}).options.voice,'marin');
});
test('Gemini failures never reach another provider',async t=>{
 const {cache}=await fixture(t);
 const calls=[];
 const session=await NarrationSession.open({outputDir:cache,provider:async ({settings})=>{calls.push(settings.model);throw Error('API_FAILURE')}});
 session.setKey('test-fixture');
 await assert.rejects(session.cinemaSpeech('朝',{model:SPEECH[0],voice:'marin'}),/MISMATCH/);
 await assert.rejects(session.cinemaSpeech('朝',{model:'gemini-3.8-flash-tts',voice:'Kore'}),/API_FAILURE/);
 assert.deepEqual(calls,['gemini-3.8-flash-tts']);
});
test('unavailable or busy ComfyUI never queues work or substitutes music',async t=>{
 const c=await fixture(t);
 await assert.rejects(prepareAce(c,async()=>{throw Error('offline')}),/ACE_UNAVAILABLE/);
 await assert.rejects(prepareAce(c,async url=>{assert.ok(url.endsWith('/queue'));return Response.json({queue_running:[1],queue_pending:[]})}),/ACE_BUSY/);
 await assert.rejects(prepareAce({...c,localOnly:true}),/ACE_CACHE_REQUIRED/);
 assert.equal(aceGraph(270,3,'a')[4].inputs.seconds,180);
});
test('music job is saved once, re-used and checked for corruption',async t=>{
 const c=await fixture(t),id='432bc7c4-eede-487e-957a-0ca0013f55d1';let prefix,count=0;
 const mock=async(url,opts)=>{
  assert.equal(opts.redirect,'error');
  if(url.endsWith('/queue'))return Response.json({queue_running:[],queue_pending:[]});
  if(url.endsWith('/prompt')){
   count++;const g=JSON.parse(opts.body).prompt;
   assert.equal(g[2].inputs.lyrics,'[Instrumental]');prefix=g[8].inputs.filename_prefix;
   return Response.json({prompt_id:id});
  }
  if(url.endsWith('/history/'+id))return Response.json({[id]:{outputs:{8:{audio:[{type:'output',subfolder:'',filename:prefix+'_00001.mp3'}]}}}});
  return new Response(Buffer.concat([Buffer.from('ID3'),Buffer.alloc(1050)]));
 };
 const song=await prepareAce(c,mock);
 assert.deepEqual(await prepareAce({...c,localOnly:true},mock),song);
 assert.equal(count,1);
 await writeFile(song.file,'altered');
 await assert.rejects(prepareAce(c,mock),/ACE_CACHE_INVALID/);
});
