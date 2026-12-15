import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {NarrationSession} from '../core.mjs';
import {ProductionInputs} from '../production.mjs';
import {startServer} from '../server.mjs';
test('fresh launch isolates old materials, script and selection without deleting prior productions',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'studio-fresh-start-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const s=await NarrationSession.open({outputDir:root});await s.replaceJob({...s.job,title:'保存済みの制作',rows:[{id:'old',caption:'前の台本。',speech:'まえのだいほん。'}]});
 const p=await ProductionInputs.open(root);await p.saveBrief({...p.status().brief,references:{text:'前の参考本文',urls:[]}});await p.addAsset('old.txt',Buffer.from('前の素材です。'));
 const before=await Promise.all(['job.json','production.json'].map(f=>readFile(path.join(root,f))));
 const server=await startServer({session:s,port:0,startupMode:'new'});t.after(()=>server.close());
 const state=await (await fetch(server.url+'/api/status')).json();assert.equal(state.rows.length,0);assert.equal(state.production.assets.length,0);assert.equal(state.production.brief.references.text,'');assert.notEqual(state.projectId,'original');assert.equal(state.resumed,false);
 const after=await Promise.all(['job.json','production.json'].map(f=>readFile(path.join(root,f))));assert.deepEqual(after,before);
 const {token}=await (await fetch(server.url+'/api/bootstrap')).json();const r=await fetch(server.url+'/api/project',{method:'POST',headers:{'Content-Type':'application/json','X-Narration-Token':token},body:JSON.stringify({id:'original',sessionId:state.sessionId,revision:state.revision})});
 assert.equal(r.status,404);const current=await(await fetch(server.url+'/api/status')).json();assert.equal(current.projectId,state.projectId);assert.equal(current.rows.length,0);assert.deepEqual(await Promise.all(['job.json','production.json'].map(f=>readFile(path.join(root,f)))),before);
});

test('a scoped resume only opens the selected stored project',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'studio-scoped-start-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const id=randomUUID();
 const base=await NarrationSession.open({outputDir:root});
 const saved=await NarrationSession.open({outputDir:path.join(root,'projects',id)});
 await saved.replaceJob({...saved.job,title:'検証対象の制作',rows:[{id:'saved',caption:'保存済み。',speech:'ほぞんずみ。'}]});
 await writeFile(path.join(root,'active-project.json'),JSON.stringify({id}));
 await assert.rejects(startServer({session:base,port:0,fixedProjectId:randomUUID()}),{message:'PROJECT_SCOPE_MISMATCH'});
 const server=await startServer({session:base,port:0,fixedProjectId:id});t.after(()=>server.close());
 const state=await (await fetch(server.url+'/api/status')).json();
 assert.equal(state.projectId,id);assert.equal(state.title,'検証対象の制作');assert.equal(state.rows.length,1);
 const {token}=await (await fetch(server.url+'/api/bootstrap')).json();
 for(const route of ['new-project','revision-project']){
  const response=await fetch(server.url+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Narration-Token':token},body:JSON.stringify({sessionId:state.sessionId,revision:state.revision,discardPrevious:true})});
  assert.equal(response.status,403);assert.deepEqual(await response.json(),{error:'PROJECT_SCOPE_FIXED'});
 }
 const current=await (await fetch(server.url+'/api/status')).json();
 assert.equal(current.projectId,id);assert.equal(current.revision,state.revision);
});
