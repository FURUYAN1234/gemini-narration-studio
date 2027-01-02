import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {NarrationSession,wavInfo} from '../core.mjs';
import {OpenAIClient,ASTRA,SPEECH,wrapPCM} from '../openai.mjs';
import {Cinema} from '../cinema.mjs';
import {score} from '../score.mjs';
import {cinemaTiming,estimatedCinemaAudioUSD} from '../cinema-timing.mjs';
import {captionCards,captionTimes,fitCinemaHeading,graphics} from '../cinema-type.mjs';
test('illustrated cuts reserve their own title zones and keep a full-width subtitle clause on one line',()=>{
 const text='比較、手順、数字強調、棒グラフから、内容に合う見せ方を使えます。';
 assert.deepEqual(captionCards(text),[[text]]);
 const title='ナレーション動画メーカー';
 const cover=graphics({asset:'cover.png'},title,5,{},0);
 assert.ok(cover.includes(title));
 assert.doesNotMatch(cover,/AI NARRATION|LOCAL VOICE/);
 assert.match(graphics({},title,5,{},0),/AI NARRATION.*GEMINI/);
 assert.match(graphics({},title,5,{speechModel:SPEECH[0]},0),/AI NARRATION.*OPENAI/);
 assert.doesNotMatch(graphics({asset:'guide.png',caption:text},title,5,{},1),/pos\(93,69\)/);
});

import {readPlan,estimate,MODES,resolveCut} from '../cinema-options.mjs';
const fixture=async(t)=>{
 const outputDir=await mkdtemp(path.join(os.tmpdir(),'cinema-'));
 t.after(()=>rm(outputDir,{recursive:true,force:true}));
 const session=await NarrationSession.open({outputDir});
 const c=await new Cinema(session,{status:()=>({assets:[]})}).open();return {session,c,outputDir};
};
const sample={title:'星',options:{mode:'ultimate'},cuts:[{caption:'星',speech:'ほし'},{caption:'光',speech:'ひかり'}]};
test('five levels progressively enable controls and preserve BGM and Astra defaults',()=>{
 for(const [tier,mode] of MODES.entries()){
  const p=readPlan({...sample,options:{mode,camera:'dive'}},true),cut=resolveCut(p.options,p.cuts[0]);
  assert.equal(p.options.model,ASTRA);assert.equal(p.options.bgm,true);assert.equal(cut.tier,tier);
  assert.equal(estimate(p).advanced,tier>0);assert.equal(cut.physics,tier===4);assert.equal(cut.impact,tier>=3);
  assert.equal(cut.camera==='dive',tier>=2);assert.equal(cut.intensity>0,tier>0);
 }
 assert.throws(()=>readPlan({...sample,title:'月'},true),/TITLE_CALL_REQUIRED/);
 assert.throws(()=>readPlan({...sample,options:{particles:30000}}));
 const trailer=readPlan({...sample,options:{mode:'ultimate',camera:'roll',typography:'trailer'}},true);
 assert.equal(resolveCut(trailer.options,trailer.cuts[0]).camera,'roll');
 assert.throws(()=>readPlan({...sample,brief:'sk-'+'a'.repeat(40)}),/CREDENTIAL/);
 assert.throws(()=>readPlan({...sample,cuts:[{...sample.cuts[0],asset:'../a.png'}]}));
});
test('supplier credentials stay separate, settings round trip and invalid provider is rejected',async t=>{
 const {session}=await fixture(t);const g='AIza'+'a'.repeat(35),a='sk-'+'z'.repeat(44);
 session.setKey(g);assert.throws(()=>session.setKey(a),/INVALID_API_KEY/);
 const old=session.status().settings;await session.selectSupplier('openai');
 assert.equal(session.status().keyConfigured,false);assert.throws(()=>session.setKey(g),/INVALID_API_KEY/);
 session.setKey(a);assert.equal(session.openAI.model,ASTRA);
 assert.ok(!JSON.stringify(session.status()).includes(a));assert.ok(!JSON.stringify(session.status()).includes(g));
 await session.configure({...session.status().settings,voice:'cedar',model:SPEECH[1]});
 await session.selectSupplier('gemini');assert.deepEqual(session.status().settings,old);session.clearKey();
 await session.selectSupplier('openai');assert.equal(session.status().settings.voice,'cedar');assert.equal(session.status().keyConfigured,true);
 await assert.rejects(session.selectSupplier('unknown'),/INVALID_PROVIDER/);
});
test('model list filters incompatible endpoints and never substitutes an unavailable model',async()=>{
 const client=new OpenAIClient('sk-'+'t'.repeat(32));
 client.call=async()=>({data:[ASTRA,'gpt-6.2-sol','gpt-image-2.6-flare','bad','gpt-4o-mini-tts'].map(id=>({id}))});
 const catalog=await client.catalog();assert.deepEqual(catalog.models,[ASTRA,'gpt-6.2-sol']);
 assert.deepEqual(catalog.voices,[SPEECH[1]]);assert.throws(()=>client.choose('bad'),/MODEL_NOT_FOUND/);
 client.choose('gpt-6.2-sol');assert.equal(client.model,'gpt-6.2-sol');
 client.call=async()=>({data:[{id:'gpt-6.2-sol'}]});await client.catalog();
 assert.throws(()=>client.choose(ASTRA),/MODEL_NOT_FOUND/);
});
test('studio plan validation, stale edit, no key, setup consent and persistence',async t=>{
 const {c,session,outputDir}=await fixture(t);
 await assert.rejects(c.action({op:'catalog'}),/OPENAI_REQUIRED/);
 const base={version:c.info().revision,plan:sample};
 await assert.rejects(c.action({...base,op:'setup',consent:true},true),/SETUP_REQUIRES_CLICK/);
 const next=await c.action({...base,op:'save'},true);
 await assert.rejects(c.action({...base,op:'save'}),/STALE_REVISION/);
 await assert.rejects(c.action({op:'render',version:next.revision,plan:sample,consent:true}),/API_KEY_REQUIRED/);
 await assert.rejects(c.action({op:'rehearse',version:next.revision,plan:sample}),/CONSENT_REQUIRED/);
 await assert.rejects(c.action({op:'remix',version:next.revision,plan:sample,consent:true}),/NO_VOICE_TAKE/);
 assert.equal((await new Cinema(session,{}).open()).info().revision,next.revision);
 assert.equal(JSON.parse(await readFile(path.join(outputDir,'cinema','project.json'))).plan.title,'星');
});
const generatedCuts=[...sample.cuts,{caption:'空',speech:'そら'}];
async function planFixture(t){
 const state=await fixture(t),{session,c}=state;
 await session.selectSupplier('openai');session.setKey('sk-'+'t'.repeat(32));
 const model='gpt-6-luna',calls=[];
 session.openAI.available=[model];
 const run=async data=>{
  session.openAI.call=async(route,body)=>{
   calls.push({route,body});
   return {status:'completed',model,id:'response-test',output:[{content:[{type:'output_text',text:JSON.stringify(data)}]}]};
  };
  await c.action({op:'plan',consent:true,version:c.info().revision,plan:{title:sample.title,brief:'一場面、5秒。',options:{model}}});
  await c.done;return c.info();
 };
 return {...state,run,calls};
}
test('storyboarding uses the selected model and requests only the supported cut fields',async t=>{
 const {run,calls,outputDir}=await planFixture(t);
 const cuts=generatedCuts.map(cut=>({...cut,headline:'',scene:'orbit',note:''}));
 const result=await run({cuts});
 assert.equal(result.error,undefined);assert.equal(result.requestId,'response-test');
 assert.equal(calls.length,1);const [{route,body}]=calls;
 assert.equal(route,'responses');assert.equal(body.model,'gpt-6-luna');assert.equal(body.store,false);
 const format=body.text.format;
 assert.equal(format.type,'json_schema');assert.equal(format.strict,true);
 assert.equal(format.schema.additionalProperties,false);assert.deepEqual(format.schema.required,['cuts']);
 const item=format.schema.properties.cuts.items;
 assert.equal(item.additionalProperties,false);
 assert.deepEqual(item.required.toSorted(),['caption','headline','note','scene','speech']);
 assert.deepEqual(item.properties.scene.enum.toSorted(),['burst','city','code','grid','orbit','prism','process','vortex','wave']);
 assert.deepEqual(JSON.parse(await readFile(path.join(outputDir,'cinema','project.json'))).plan,result.plan);
});
test('malformed generated cuts are classified without leaking text, overwriting the plan or retrying',async t=>{
 const {c,run,calls}=await planFixture(t);
 await c.action({op:'save',version:c.info().revision,plan:sample});
 const revision=c.info().revision;
 for(const data of [null,{cuts:[sample.cuts[0],{...sample.cuts[1],scene:'confidential'},generatedCuts[2]]},{cuts:[{...sample.cuts[0],duration:2},sample.cuts[1],generatedCuts[2]]}]){
  const result=await run(data);
  assert.equal(result.error,'INVALID_STORYBOARD_RESPONSE');
  assert.equal(result.revision,revision);assert.equal(result.running,false);
  assert.doesNotMatch(JSON.stringify(result),/confidential/);
 }
 assert.equal(calls.length,3);
});
test('only generated plans enforce the requested three to eight cuts',async t=>{
 const {run,c,calls}=await planFixture(t);
 for(const n of [3,2,8,9]){
  const revision=c.info().revision;
  const cuts=Array.from({length:n},(_,i)=>generatedCuts[Math.min(i,2)]);
  const result=await run({cuts});
  if(n===2||n===9){
   assert.equal(result.error,'INVALID_STORYBOARD_RESPONSE');assert.equal(result.revision,revision);
  }else{assert.equal(result.error,undefined);assert.equal(result.plan.cuts.length,n)}
 }
 assert.equal(calls.length,4);
 assert.equal(readPlan(sample,true).cuts.length,2);
});
test('a wrong title and a local storyboard write failure remain distinct',async t=>{
 const {c,run,calls}=await planFixture(t);
 const wrong=await run({cuts:[{...sample.cuts[0],caption:'月'},sample.cuts[1],generatedCuts[2]]});
 assert.equal(wrong.error,'TITLE_CALL_REQUIRED');
 c.save=async()=>{throw new Error('confidential local path')};
 const failed=await run({cuts:generatedCuts});
 assert.equal(failed.error,'STORYBOARD_SAVE_FAILED');
 assert.doesNotMatch(JSON.stringify(failed),/confidential/);
 assert.equal(calls.length,2);assert.equal(failed.plan,undefined);
});
test('caption cards keep explicit phrase boundaries and avoid particle-led line breaks',()=>{
 assert.deepEqual(captionCards('ブレンダーを準備します。\n完了後に「再検出」を押します。'),[['ブレンダーを準備します。'],['完了後に「再検出」を押します。']]);
 assert.deepEqual(captionCards('GPUを使います。次に音声を確認します。'),[['GPUを使います。'],['次に音声を確認します。']]);
 const rows=captionCards('映像の切り替えと音声を一緒に読み解き、カットの順番を再検討します。',12).flat();
 assert.ok(rows.length>1);assert.ok(rows.every(r=>!/^([はがをにへとでの、。])/.test(r)));
});
test('caption timing uses a nearby pause while keeping the insert readable',()=>{
 const pcm=Buffer.alloc(96000);
 for(let i=0;i<48000;i++)if(i<18000||i>24000)pcm.writeInt16LE(Math.round(7000*Math.sin(i/3)),i*2);
 const times=captionTimes([1,1],2,wrapPCM(pcm));
 assert.ok(times[1]>.85&&times[1]<1);
 assert.deepEqual(captionTimes([1,1],2),[0,1,2]);
});
test('guide audio and synthesized score are valid, silence switch affects actual samples',()=>{
 assert.equal(wavInfo(wrapPCM(Buffer.alloc(48000))).durationSeconds,1);
 const muted=score(1,{bgm:false,sfx:false}),music=score(1,{bgm:true,sfx:false});
 assert.ok(muted.subarray(44).every(x=>x===0));assert.ok(music.subarray(44).some(x=>x!==0));
});

test('final cut fades smoothly without a transition hit into silence',()=>{
 const cfg={bgm:false,sfx:true,mode:'ultimate',intensity:96,impact:true,fadeSeconds:1.3};
 const closing=score(5,cfg,[0]),transition=score(5,cfg,[0,4.8]);
 function peak(buffer,from,to){
  let max=0;
  for(let i=Math.ceil(from*24000);i<to*24000;i++)max=Math.max(max,Math.abs(buffer.readInt16LE(44+i*2)));
  return max;
 }
 assert.ok(peak(closing,4.5,4.79)<5);
 assert.ok(peak(transition,4.5,4.79)>100);
 const bed=score(5,{...cfg,bgm:true,sfx:false},[0]);
 assert.ok(peak(bed,4.93,5)<peak(bed,3.7,4.2)*.2);
});

test('cinema headings keep a mixed-width title together and wrap a wide heading at text boundaries',()=>{
 const title='FURU Animation Studio';
 for(const typography of ['still','glide','trailer','punch']){
  const output=fitCinemaHeading(title,{opening:true,typography});
  assert.deepEqual(output.lines,[title]);
  assert.ok(output.size>=78);
 }
 const text='高解像度のプレビューを確認してから、完成した動画を保存します。';
 const wide=fitCinemaHeading(text,{typography:'trailer'});
 assert.ok(wide.lines.length>1);
 assert.equal(wide.lines.join(''),text);
 assert.ok(wide.lines.every(line=>!/[「『（]$/u.test(line)&&!/^[、。」』）]/u.test(line)));
});

test('cinema rejects an overlong video before choosing or contacting a paid model, but saves its draft',async t=>{
 const {c,session}=await fixture(t);
 await session.selectSupplier('openai');
 const plan={...sample,cuts:[sample.cuts[0],...Array.from({length:47},()=>({caption:'光',speech:'あ'.repeat(90)}))]};
 const before=c.info();
 assert.equal(estimate(readPlan(plan)).exceedsLimit,true);
 await assert.rejects(c.action({op:'render',version:before.revision,plan,consent:true}),/CINEMA_ESTIMATED_DURATION_LIMIT/);
 assert.equal(c.info().revision,before.revision);
 assert.equal(c.info().running,false);
 assert.equal((await c.action({op:'save',version:before.revision,plan})).plan.cuts.length,48);
 const timings=Array.from({length:48},()=>1);
 assert.equal(cinemaTiming(readPlan(plan),timings).exceedsLimit,false);
 assert.equal(cinemaTiming(readPlan(sample),[400,200]).exceedsLimit,true);
 assert.equal(estimatedCinemaAudioUSD(60,SPEECH[0]),.024);
});

test('caption line wrapping keeps verbs, product names and second sentences intact',()=>{
 for(const [sentence,tail] of [
  ['地図をじっくり見せたい場面では、文字が動きすぎないか、見本を再生して確かめます。','確かめます。'],
  ['ウィンドウズで未導入なら、専用フォルダーへの導入を選び、完了後に再検出します。','再検出します。'],
  ['手動の初期値はスタンダード。制作スキルにモードを指定せず新作を頼むと、超絶スペクタクルを使います。','超絶スペクタクルを使います。'],
  ['書き出した動画を素材に追加し、絵コンテで使いたいカットに割り当ててください。','割り当ててください。']
 ]){
  const pages=captionCards(sentence+'\n確認します。');
  assert.equal(pages.length,2);
  assert.equal(pages[0].length,2);
  assert.equal(pages[0].join(''),sentence);
  assert.match(pages[0][0],/[、。]$/u);
  assert.ok(pages[0][1].endsWith(tail));
 }
});
