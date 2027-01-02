import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {NarrationSession} from '../core.mjs';
import {startServer} from '../server.mjs';
import {promoPresentation} from '../promo.mjs';
import {recordingEditRequest} from '../recording-edits.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSUMAAAAASUVORK5CYII=','base64');

test('MCP grant is browser-scoped and only permits current, imported promo assets',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'narration-promo-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const session=await NarrationSession.open({outputDir:root});
  let renderCalls=0;
  const runner=async({sourceDir,output,promo})=>{
    renderCalls+=1;
    assert.equal(promo,true);
    const model=await promoPresentation(sourceDir,path.join(sourceDir,'test-public'));
    assert.equal(model.bookends.watermarkEnabled,false);
    assert.equal(model.bookends.frames,120);
    assert.deepEqual(model.bookends.tools.slice(1,3),['Remotion','FFmpeg']);
    assert.equal(model.durationInFrames,240);
    const draft=JSON.parse(await readFile(path.join(sourceDir,'promo.json'),'utf8'));
    assert.equal(Boolean(model.music),draft.soundEnabled);
    if(model.music)assert.deepEqual(await readFile(path.join(sourceDir,'test-public',model.music.src)),score);
    await writeFile(output,Buffer.from('0000ftypdemo0000'));
  };
  const score=Buffer.from('mock score for a validated test duration');
  let scoreCalls=0;
  const musicFactory=async ({timeline})=>{
    scoreCalls++;
    assert.equal(timeline.durationInFrames,240);
    assert.equal(timeline.rows[0].caption,'実画面 ');
    return {bytes:score,durationSeconds:8};
  };
  const studio=await startServer({session,port:0,videoRendererRoot:root,downloadsDir:path.join(root,'downloads'),videoRunner:runner,musicFactory});
  t.after(()=>studio.close());
  const get=async route=>(await fetch(studio.url+route)).json();
  const {token}=await get('/api/bootstrap');
  const post=(route,data,origin)=>fetch(studio.url+route,{
    method:'POST',headers:{'Content-Type':'application/json','X-Narration-Token':token,...(origin?{Origin:origin}:{})},body:JSON.stringify(data)
  });
  const initial=await get('/api/status');
  assert.equal(initial.mcp.allowed,false);
  assert.equal((await post('/api/mcp-action',{action:'project'})).status,403);
  assert.equal((await post('/api/mcp-access',{enabled:true,projectId:initial.projectId})).status,403);
  assert.equal((await post('/api/mcp-access',{enabled:true,projectId:initial.projectId},studio.url)).status,200);
  assert.equal((await post('/api/mcp-action',{action:'project'},studio.url)).status,403);
  const response=await fetch(studio.url+'/api/material?name=screen.png',{method:'POST',headers:{'X-Narration-Token':token},body:png});
  assert.equal(response.status,200);
  const current=await (await post('/api/mcp-action',{action:'project'})).json();
  const {projectId,revision,productionRevision}=current;
  const input={action:'promo',projectId,revision,productionRevision,title:'紹介動画',watermarkEnabled:false,cuts:[{image:current.assets[0].file,title:'実画面'}]};
  assert.equal((await post('/api/mcp-action',input)).status,409);
  input.direction={title:'紹介動画',template:'clean',motion:null,layouts:['visual']};
  assert.notEqual((await post('/api/mcp-action',input)).status,202);
  assert.equal(scoreCalls,0);
  input.planConsent=true;
  assert.equal((await post('/api/mcp-action',{...input,revision:'0'.repeat(64)})).status,409);
  assert.notEqual((await post('/api/mcp-action',{...input,cuts:[{image:'../hidden.png',title:'不正'}]})).status,202);
  assert.equal((await post('/api/mcp-action',input)).status,202);
  for(let i=0;i<60&&(await get('/api/status')).promo.running;i++)await new Promise(resolve=>setTimeout(resolve,20));
  const done=await get('/api/status');
  assert.equal(done.promo.stage,'complete');
  assert.equal(renderCalls,1);
  assert.equal((await fetch(studio.url+'/api/promo-video',{headers:{Range:'bytes=0-3'}})).status,206);
  assert.equal((await post('/api/mcp-action',{...input,soundEnabled:false})).status,202);
  for(let i=0;i<60&&(await get('/api/status')).promo.running;i++)await new Promise(resolve=>setTimeout(resolve,20));
  const silent=await get('/api/status');
  assert.equal(silent.promo.stage,'complete');
  assert.equal(renderCalls,2);
  assert.equal(scoreCalls,1);
  assert.equal((await post('/api/mcp-access',{enabled:false,projectId},studio.url)).status,200);
  assert.equal((await post('/api/mcp-action',{action:'project'})).status,403);
  assert.equal((await get('/api/status')).promo.result.sha256,silent.promo.result.sha256);
});

const appRoot=path.resolve(import.meta.dirname,'../..');
const appFile=name=>readFile(path.join(appRoot,name),'utf8');

// Lists the published MCP definitions over stdio. The studio is not contacted.
async function mcpTools(){
  const child=spawn(process.execPath,[path.join(appRoot,'mcp/server.mjs')],{stdio:['pipe','pipe','inherit']});
  try{
    const send=message=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
    send({id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}}});
    for await(const line of createInterface({input:child.stdout})){
      const message=JSON.parse(line);
      if(message.id===1){send({method:'notifications/initialized'});send({id:2,method:'tools/list'});}
      if(message.id===2)return message.result.tools;
    }
    throw new Error('MCP_SERVER_CLOSED');
  }finally{child.kill();}
}

for(const supplier of ['gemini','openai'])test('promo planning sends only cut text to the selected provider: '+supplier,async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'narration-promo-provider-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const session=await NarrationSession.open({outputDir:root});
  if(supplier==='openai')await session.selectSupplier('openai');
  session.setKey(supplier==='openai'?'sk-'+'test'.repeat(6):'test-only-not-a-real-key');
  const studio=await startServer({session,port:0,videoRendererRoot:root,downloadsDir:path.join(root,'downloads'),videoRunner:async({output})=>writeFile(output,Buffer.from('0000ftypdemo0000'))});
  t.after(()=>studio.close());
  const realFetch=globalThis.fetch,sent=[];
  const plan=JSON.stringify({template:'clean',motion:null,layouts:['visual']});
  globalThis.fetch=async(url,options)=>{
    if(String(url).startsWith(studio.url))return realFetch(url,options);
    sent.push({host:new URL(url).host,body:options.body});
    return Response.json(supplier==='openai'
      ?{status:'completed',model:JSON.parse(options.body).model,output:[{content:[{type:'output_text',text:plan}]}]}
      :{candidates:[{finishReason:'STOP',content:{parts:[{text:plan}]}}]});
  };
  t.after(()=>{globalThis.fetch=realFetch;});
  const {token}=await (await fetch(studio.url+'/api/bootstrap')).json();
  const headers={'Content-Type':'application/json','X-Narration-Token':token};
  const post=(route,data,origin)=>fetch(studio.url+route,{method:'POST',headers:{...headers,...(origin?{Origin:origin}:{})},body:JSON.stringify(data)});
  const {projectId}=await (await fetch(studio.url+'/api/status')).json();
  await post('/api/mcp-access',{enabled:true,projectId},studio.url);
  await fetch(studio.url+'/api/material?name=screen.png',{method:'POST',headers:{'X-Narration-Token':token},body:png});
  const current=await (await post('/api/mcp-action',{action:'project'})).json();
  const response=await post('/api/mcp-action',{action:'promo',projectId,revision:current.revision,productionRevision:current.productionRevision,title:'送信されない動画名',soundEnabled:false,planConsent:true,cuts:[{image:current.assets[0].file,title:'送信する見出し',caption:'送信する字幕'}]});
  assert.equal(response.status,202,await response.text());
  assert.deepEqual(sent.map(item=>item.host),[supplier==='openai'?'api.openai.com':'generativelanguage.googleapis.com']);
  assert.ok(sent[0].body.includes('送信する見出し')&&sent[0].body.includes('送信する字幕'));
  assert.ok(!sent[0].body.includes('送信されない動画名'));
  for(let i=0;i<60&&(await (await fetch(studio.url+'/api/status')).json()).promo.running;i++)await new Promise(resolve=>setTimeout(resolve,20));
});

test('MCP definitions name the selected provider for consented planning requests',async()=>{
  const tools=await mcpTools();
  for(const name of ['studio_render_promo','studio_edit_recording']){
    const {description}=tools.find(tool=>tool.name===name);
    assert.match(description,/selected (?:API )?provider \(Gemini or OpenAI\)/,name);
    assert.doesNotMatch(description,/one Gemini request|details to Gemini/,name);
  }
  assert.match(tools.find(tool=>tool.name==='studio_render_promo').description,/overall video title is not sent/);
});

test('promo guides describe the provider and the text that is sent',async()=>{
  const [guide,readme,ui]=await Promise.all(['runtime/ui/mcp-guide.html','README.md','runtime/ui/index.html'].map(appFile));
  const guideItem=guide.split('\n').find(line=>line.startsWith('<li><code>studio_render_promo</code>'));
  assert.match(guideItem,/見出しと字幕を選択中のAPI（GeminiまたはOpenAI）へ送り/);
  assert.match(guideItem,/動画全体のタイトルは送りません/);
  assert.doesNotMatch(guide,/紹介動画にはGemini APIキーは要りません/);
  const readmeItem=readme.split('\n').find(line=>line.includes('open the short promo panel'));
  assert.match(readmeItem,/receives each cut's heading and caption/);
  assert.match(readmeItem,/overall video title is not sent/);
  assert.match(readmeItem,/各カットの見出しと字幕を渡して/);
  assert.match(readmeItem,/動画全体のタイトルは送りません/);
  assert.doesNotMatch(readmeItem,/receives the title|タイトル・見出し・字幕を渡して/);
  // The studio replaces Gemini with OpenAI in this help text when OpenAI is selected.
  const help=ui.split('\n').find(line=>line.includes('演出を1回提案します'));
  assert.match(help,/各カットの見出しと字幕をGeminiに送り/);
  assert.match(help,/動画名は送りません/);
});

test('archived publication notes point to the current version and keep their own',async()=>{
  const {version}=JSON.parse(await appFile('package.json'));
  for(const [name,archived] of [['docs/publication.md','v1.3.0'],['docs/note-draft.md','v1.3.6']]){
    const text=await appFile(name),current=[...text.matchAll(/(?:current|現行) v(\d+\.\d+\.\d+)/g)].map(match=>match[1]);
    assert.ok(current.length,name);
    assert.deepEqual([...new Set(current)],[version],name);
    assert.ok(text.includes(archived),name);
  }
});

test('MCP annotations mark every tool that can contact a provider as open world',async()=>{
  const hints=Object.fromEntries((await mcpTools()).map(({name,annotations})=>[name,annotations]));
  assert.deepEqual(Object.fromEntries(Object.entries(hints).map(([name,value])=>[name,value.openWorldHint])),{
    studio_project:false,studio_render_preview:false,studio_cinema:true,studio_record_demo:false,studio_edit_recording:true,studio_render_promo:true
  });
  assert.equal(hints.studio_render_promo.readOnlyHint,false);
  assert.equal(hints.studio_render_promo.destructiveHint,false);
});

test('cut drafting discloses each field sent for a recorded operation',async()=>{
  const request=recordingEditRequest({duration:6,events:[
    {action:'fill',target:'Project name',startMs:800,endMs:880,text:'Sample field content'},
    {action:'click',target:'Show Preview',startMs:1650,endMs:1700}
  ]});
  // A new field here also needs to be added to the descriptions below.
  assert.deepEqual(JSON.parse(request.contents[0].parts[0].text),[
    {index:0,action:'fill',target:'Project name',startMs:800,endMs:880},
    {index:1,action:'click',target:'Show Preview',startMs:1650,endMs:1700}
  ]);
  const line=async(name,marker)=>(await appFile(name)).split('\n').find(text=>text.includes(marker));
  const edit=(await mcpTools()).find(tool=>tool.name==='studio_edit_recording').description;
  assert.match(edit,/names, types \(click or fill\) and timing of recorded operations/);
  assert.match(edit,/Never sends footage or entered values/);
  assert.match(await line('README.md','Edit up to six clips'),/share only operation names, types \(click or fill\) and timings.*操作名・種別（click／fill）・時刻の送信/);
  assert.match(await line('runtime/ui/index.html','id="recording-consent"'),/操作名・種別（click／fill）・時刻をGeminiに送って/);
  assert.match(await line('runtime/ui/mcp-guide.html','<code>studio_edit_recording</code>'),/操作名・種別（click／fill）・時刻を選択中のAPIへ送る/);
  assert.match(await line('mcp/skills/narrated-video-production/SKILL.md','`studio_edit_recording`'),/操作名・種別（click／fill）・時刻を送る明示許可/);
});

test('the hidden legacy script panel stays hidden and describes its actual request',async()=>{
  const panel=(await appFile('runtime/ui/index.html')).split('\n').find(text=>text.includes('<summary>旧台本作成</summary>'));
  assert.match(panel,/^<details class="text-only-alternative" hidden>/);
  assert.match(panel,/制作指示・参考本文・URL・素材ファイルをGeminiへ送り/);
  assert.doesNotMatch(panel,/素材名を見出しと字幕を|素材ファイル本体は送信しません|演出案を1回/);
  for(const id of ['draft-script','draft-status','draft-key-link'])assert.ok(panel.includes('id="'+id+'"'),id);
});
