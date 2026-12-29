import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('high quality setup identifies the exact YuE2 terms before consent',async()=>{
 const [installer,spec,readme,notice,guide]=await Promise.all(
  ['runtime/setup_music.py','runtime/narration_yue.py','README.md','THIRD_PARTY_NOTICES.md','runtime/ui/mcp-guide.html']
   .map(name=>readFile(new URL('../'+name,import.meta.url),'utf8')));
 const pin=spec.match(/Comfy-Org\/YuE2\/resolve\/([a-f0-9]{40})\//)[1];
 const prompt=installer.indexOf("input('Accept terms");
 assert.ok(prompt>0);
 const before=installer.slice(0,prompt);
 assert.match(before,/if not args:\s+print\('YuE2/);
 for(const t of [before,readme,notice,guide])assert.ok(t.includes('CC BY-NC 4.0'));
 for(const t of [before,readme,notice]){
  assert.ok(t.includes('Comfy-Org/YuE2/blob/'+pin+'/README.md'));
  assert.ok(t.includes('https://creativecommons.org/licenses/by-nc/4.0/'));
 }
 assert.ok(readme.includes('THIRD_PARTY_NOTICES.md#yue2') && notice.includes('## YuE2'));
 assert.ok(before.includes('LICENSE-ACE-Music.txt'));
 assert.ok(installer.indexOf('yue.install(')>prompt);
});
