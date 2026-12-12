import {test} from 'node:test';
import assert from 'node:assert/strict';
import {downloadMeter} from '../blender.mjs';

function recording(headers){
 let ms=0;
 const rows=[];
 const meter=downloadMeter(new Headers(headers),(...args)=>rows.push(args),()=>ms);
 return {meter,rows,tick(dt){ms+=dt;meter.tick();return rows.at(-1)}};
}
test('Blender download reports measured bytes, rate and ETA without early completion',()=>{
 const {meter,tick}=recording({'content-length':'8000000'});
 meter.add(2_000_000);
 const [,percent,stats]=tick(1000);
 assert.equal(percent,25);
 assert.deepEqual(stats,{received:2_000_000,total:8_000_000,speed:2_000_000,remaining:3});
 assert.equal(tick(5000)[2].remaining,null);
 assert.equal(tick(500)[2].speed,0);
 meter.add(6_000_000);
 assert.equal(tick(1000)[1],99);
 meter.finish();
});
test('Blender download avoids a false percentage or estimate for unmeasurable transfers',()=>{
 for(const headers of [{},{'content-length':'0'},{'content-length':'?'},{'content-length':'40','content-encoding':'gzip'}]){
  const {meter,tick}=recording(headers);
  assert.equal(tick(500)[1],null);
  meter.add(1000);
  const [,percent,stats]=tick(500);
  assert.equal(percent,null);
  assert.deepEqual(stats,{received:1000,total:null,speed:1000,remaining:null});
  meter.finish();
 }
});
test('Blender download rejects empty, oversized, partial or inconsistent packages',()=>{
 const broken=/BLENDER_DOWNLOAD_FAILED/;
 assert.throws(()=>recording({'content-length':'800000001'}),broken);
 assert.throws(()=>recording({}).meter.add(800_000_001),broken);
 assert.throws(()=>recording({}).meter.finish(),broken);
 const {meter}=recording({'content-length':'1000'});
 meter.add(999);
 assert.throws(()=>meter.finish(),broken);
 assert.throws(()=>meter.add(2),broken);
});