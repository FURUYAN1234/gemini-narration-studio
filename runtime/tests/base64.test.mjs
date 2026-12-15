import test from 'node:test';
import assert from 'node:assert/strict';
import { isBase64 } from '../base64.mjs';
import { parseMusic } from '../music.mjs';
import { decodeAudio } from '../core.mjs';
import { wrapPCM } from '../openai.mjs';
import { requestArtwork } from '../image-generation.mjs';

const song = data => ({ candidates:[{finishReason:'STOP',content:{parts:[{inlineData:{mimeType:'audio/mpeg',data}}]}}] });
const image = data => requestArtwork({request:async()=>({status:'completed',steps:[{type:'model_output',content:[{type:'image',mime_type:'image/png',data}]}]})});
test('large Base64 media are scanned without recursive backtracking',async()=>{
  const mp3=Buffer.alloc(3500000);
  mp3.write('ID3');
  assert.deepEqual(parseMusic(song(mp3.toString('base64'))).bytes,mp3);
  const wav=wrapPCM(Buffer.alloc(3600000));
  assert.deepEqual(decodeAudio({output_audio:{mime_type:'audio/wav',data:wav.toString('base64')}}).bytes,wav);
  const png=Buffer.alloc(3500000);
  Buffer.from('89504e470d0a1a0a','hex').copy(png);
  assert.deepEqual((await image(png.toString('base64'))).bytes,png);
  const corrupt='A'.repeat(5000000)+'AAA!';
  assert.throws(()=>parseMusic(song(corrupt)),/INVALID_MUSIC/);
  await assert.rejects(image(corrupt),/INVALID_GENERATED_IMAGE/);
  assert.throws(()=>decodeAudio({output_audio:{mime_type:'audio/wav',data:corrupt}}),/INVALID_AUDIO_RESPONSE/);
});
test('reject misplaced padding, invalid lengths, line breaks and non-ASCII data',()=>{
  for(const s of ['AA==','AAA=','AAAA','/a+B','AAAABw=='])assert.ok(isBase64(s));
  for(const s of [null,undefined,'','==AA','A===','AA=A','AAAA=','AA','AAAA\n','AAA\n','AAAあ','AAAA===='])assert.equal(isBase64(s),false);
});
