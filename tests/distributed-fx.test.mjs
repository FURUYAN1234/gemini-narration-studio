import test from 'node:test';
import assert from 'node:assert/strict';
import {allowedFile} from '../scripts/preflight.mjs';
import {readFile} from 'node:fs/promises';
import {brotliDecompressSync} from 'node:zlib';
import {createHash} from 'node:crypto';
test('standalone FX and music: explicit distribution boundaries',async()=>{
 for(const item of ['LICENSE-ACE-Music.txt','Setup-Music.cmd','Render-3D/fx_worker.py','Render-3D/assets/fx-view.br'])assert.ok(allowedFile(item));
 for(const item of ['Render-3D/abc.cmd','Render-3D/output/private.mp4','Render-3D/data/project.json','Render-3D/assets/unknown.br','runtime/unreviewed.py','Render-3D/.env','work/plan.json'])assert.equal(allowedFile(item),false);
 const base=new URL('../Render-3D/',import.meta.url);
 const manifest=JSON.parse(await readFile(new URL('fx-manifest.json',base)));
 for(const k of ['physics','view']){
  const data=brotliDecompressSync(await readFile(new URL('assets/fx-'+k+'.br',base)));
  assert.equal(data.length,manifest[k].size);
  assert.equal(createHash('sha256').update(data).digest('hex'),manifest[k].sum);
 }
 assert.match(await readFile(new URL('fx_worker.py',base),'utf8'),/furu-narration-studio\/fx-lab/);
});
