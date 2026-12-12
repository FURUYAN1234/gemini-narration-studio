import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ProductionInputs} from '../production.mjs';
import {normalizeRecording,recordingRuntime} from '../demo-recording.mjs';
import {recordingCuts,recordingEditRequest,recordingMetadata} from '../recording-edits.mjs';


test('recording runtime retries an incomplete Chromium extraction and waits for the completion marker',async t=>{
  const cache=await mkdtemp(path.join(os.tmpdir(),'narration-recording-install-'));
  const previousBrowserPath=process.env.PLAYWRIGHT_BROWSERS_PATH;
  t.after(async()=>{
    if(previousBrowserPath===undefined)delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH=previousBrowserPath;
    await rm(cache,{recursive:true,force:true});
  });
  const manifest=JSON.parse(await readFile(new URL('../../scripts/recording-runtime/package.json',import.meta.url),'utf8'));
  const version=manifest.dependencies['playwright-core'];
  const root=path.join(cache,version);
  const browser=path.join(root,'browsers','chromium-fixture');
  const packageDir=path.join(root,'node_modules','playwright-core');
  const executable=path.join(browser,'chrome-win64','chrome.exe');
  const marker=path.join(browser,'INSTALLATION_COMPLETE');
  await mkdir(path.dirname(executable),{recursive:true});
  await mkdir(packageDir,{recursive:true});
  await writeFile(path.join(packageDir,'package.json'),JSON.stringify({name:'playwright-core',version,main:'index.cjs'}));
  await writeFile(path.join(packageDir,'index.cjs'),'exports.chromium={executablePath:()=>'+JSON.stringify(executable)+'};');
  await writeFile(executable,'partially extracted');
  await writeFile(path.join(packageDir,'cli.js'),'process.exit(0);');
  const recorder=recordingRuntime(cache);
  assert.equal(await recorder.prepare(),false);
  assert.equal(recorder.status(),'unavailable');
  await writeFile(path.join(packageDir,'cli.js'),'process.exit(77);');
  const rendererBrowser=path.join(cache,'node_modules','.remotion','chrome-headless-shell','fixture','chrome-headless-shell.exe');
  await mkdir(path.dirname(rendererBrowser),{recursive:true});
  await writeFile(rendererBrowser,'installed renderer browser');
  const sharedRecorder=recordingRuntime(cache,{rendererRoot:cache});
  assert.equal(await sharedRecorder.prepare(),true);
  assert.equal(sharedRecorder.status(),'ready');
  await writeFile(path.join(packageDir,'cli.js'),'require("node:fs").writeFileSync('+JSON.stringify(marker)+',"");');
  assert.equal(await recorder.prepare(),true);
  assert.equal(recorder.status(),'ready');
});

const metadata={duration:6,events:[
  {action:'fill',target:'Project name',startMs:800,endMs:880,text:'Sample field content'},
  {action:'click',target:'Show Preview',startMs:1650,endMs:1700},
  {action:'click',target:'Show Preview',startMs:4800,endMs:4900}
]};
test('recording accepts a scoped loopback URL and declarative steps only',()=>{
  const input={url:'http://127.0.0.1:6088/demo',steps:[{action:'click',target:'開始'}]};
  assert.equal(normalizeRecording(input).url.port,'6088');
  for(const url of ['https://127.0.0.1:6088/','http://127.0.0.1/','http://localhost:6088/','http://127.0.0.1:6088/?key=example','http://user@127.0.0.1:6088/']){
    assert.throws(()=>normalizeRecording({...input,url}),/INVALID_RECORDING_URL/);
  }
  assert.throws(()=>normalizeRecording({...input,steps:[{action:'run',target:'開始'}]}),/INVALID_RECORDING_STEPS/);
});
test('AI input omits values and media, and an edit can skip redundant input',()=>{
  const request=JSON.stringify(recordingEditRequest(metadata));
  assert.match(request,/Project name/);
  assert.doesNotMatch(request,/Sample field content|inlineData|https?:/);
  const file='a'.repeat(64)+'.mp4';
  const cuts=recordingCuts({cuts:[{first:0,last:1,title:'確認',caption:'表示する'}]},metadata,file);
  assert.equal(cuts[0].image,file);
  assert.ok(cuts[0].startFrame+cuts[0].frames<Math.floor(4.8*30));
  assert.throws(()=>recordingCuts({cuts:[{first:1,last:2,title:'A',caption:''},{first:2,last:2,title:'B',caption:''}]},metadata,file),/INVALID_RECORDING_EDIT/);
  assert.throws(()=>recordingMetadata({...metadata,duration:2}),/INVALID_RECORDING_METADATA/);
});
test('saved operation recordings reopen with timing and preserve original bytes',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'narration-recording-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const p=await ProductionInputs.open(dir),fixture=Buffer.from('xxxxftyp fixture only');
  await p.addAsset('操作録画.mp4',fixture,{origin:'operation-recording',recording:metadata});
  const restored=await ProductionInputs.open(dir),[asset]=restored.status().assets;
  assert.deepEqual(asset.recording,recordingMetadata(metadata));
  assert.deepEqual(await restored.readAsset(asset.file),fixture);
});

test('a recording remains selectable in the regular narration workflow after reopening',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'narration-film-cut-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const p=await ProductionInputs.open(dir);
  const row={id:'demo',scene:'第一場面',caption:'操作画面',speech:'そうさがめん'};
  await p.addAsset('操作録画.mp4',Buffer.from('xxxxftyp fixture only'),{origin:'operation-recording',recording:metadata});
  const [asset]=p.status().assets;
  assert.equal(p.cutInfo(row).cutVideo,undefined);
  assert.ok(p.cutInfo(row).cutFingerprint,'a video in the material list is optional');
  await p.assignCutImage(row,asset.file);
  const saved=await ProductionInputs.open(dir);
  assert.equal(saved.cutInfo(row).cutVideo.file,asset.file);
  assert.equal(saved.cutImage(row),null);
  assert.equal(saved.cutFingerprint(row),p.cutFingerprint(row));
  await saved.removeAsset(asset.file,[row]);
  assert.equal(saved.cutMedia(row),null);
});
