import test from 'node:test';
import assert from 'node:assert/strict';
import {flashDirection,prepareFlash,flashMusic} from '../flash.mjs';
import {normalizeMusic,MUSIC_MODEL} from '../music.mjs';
import {videoCredits} from '../video-credits.mjs';
import {readPlan} from '../cinema-options.mjs';
import {ProductionInputs} from '../production.mjs';
import {mkdtemp,rm,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('new tracks use YuE2, imported and legacy tracks retain their model',()=>{
 const base={file:'a'.repeat(64)+'.wav',signature:'sig',level:.2,direction:'',durationSeconds:23,model:MUSIC_MODEL};
 assert.equal(normalizeMusic(base).model,'ace-music-v1-flash-yue2');
 assert.match(videoCredits({music:base}).at(-1),/YuE2/);
 for(const model of ['lyria-3.5','studio-score','ace-music-v1-flash'])assert.equal(normalizeMusic({...base,file:'a'.repeat(64)+'.mp3',model}).model,model);
 assert.throws(()=>normalizeMusic({...base,file:'../music.wav'}));
 assert.equal(readPlan({title:'test',options:{musicSource:'ace-flash'}}).options.musicSource,'ace-flash');
});
test('score duration follows the rendered cut length and narration is never used as lyrics',()=>{
 const t=flashDirection({timeline:{durationInFrames:731,fps:30,rows:[{caption:'夜の駅を通過する'}]}});
 assert.equal(t.seconds,26);assert.equal(t.bpm,78);assert.doesNotMatch(t.direction,/通過/);
 assert.throws(()=>flashDirection({timeline:{durationInFrames:90100,fps:30,rows:[]}}));
});
test('cancel before launch, no new music in rehearsal, missing materials dir is recoverable',async t=>{
 const cache=await mkdtemp(join(tmpdir(),'narration-test-'));t.after(()=>rm(cache,{recursive:true,force:true}));
 const plan=readPlan({title:'test',options:{mode:'ultimate'}});
 await assert.rejects(prepareFlash({plan,seconds:22,cache,localOnly:true}),/ACE_CACHE_REQUIRED/);
 await assert.rejects(flashMusic({},AbortSignal.abort()),/abort/i);
 const prod=await ProductionInputs.open(cache);await rmdir(join(cache,'materials'));
 await prod.addAsset('speech.txt',Buffer.from('Ready'));
 assert.equal(prod.status().assets.length,1);
});