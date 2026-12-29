import {chooseFx} from './fx-plan.mjs';
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=10000);
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
function range(n,a,b,label){
 if(!Number.isFinite(n)||n<a||n>b) throw Error(label+' は '+a+'〜'+b+' で指定してください');
 return n;
}
export function validateThree(p){
 if(!p||!Number.isInteger(p.frames)||p.frames<2||p.frames>1440)throw Error('2〜1440フレームを指定してください');
 const {frames,stage='stage',vertical=false,keys,assetId,audioId}=p;
 if(typeof vertical!=='boolean'||!['stage','nightPlatform','platform','tunnel','glb'].includes(stage))throw Error('背景を選択してください');
 if(stage==='glb'&&!(typeof assetId==='string'&&uuid.test(assetId)))throw Error('GLBを登録してください');
 if(audioId!==undefined&&!(typeof audioId==='string'&&uuid.test(audioId)))throw Error('音源のIDを確認してください');
 if(!Array.isArray(keys)||keys.length<2||keys.length>frames||keys[0]?.frame!==0||keys.at(-1)?.frame!==frames-1)
  throw Error('最初と最後のカメラ位置が必要です');
 const track=keys.map((k,i)=>{
  if(!Number.isInteger(k.frame)||i&&k.frame<=keys[i-1].frame||!vector(k.eye)||!vector(k.target)||
     Math.hypot(k.eye[0]-k.target[0],k.eye[2]-k.target[2])<.0001)throw Error('カメラ位置と時刻を確認してください。点 '+(i+1));
  return {frame:k.frame,eye:k.eye,target:k.target,fov:range(k.fov??42,8,110,'縦画角'),roll:range(k.roll??0,-180,180,'傾き'),
    exposure:range(k.exposure??1,.05,5,'露出'),dawn:range(k.dawn??0,0,1,'朝焼け'),cut:k.cut===true,linear:k.linear===true};
 });
 const labels={};
 for(const field of ['title','author','credit']){
  const text=p[field]??'';
  if(typeof text!=='string'||text.length>72||/[\x00-\x1f]/.test(text))throw Error('表示文字は各72文字までです');
  labels[field]=text;
 }
 if(!Number.isInteger(p.clip??0)||!Number.isInteger(p.stars??0))throw Error('番号と粒子数は整数で指定してください');
 return {...(p.fx!==undefined?{fx:chooseFx(p.fx)}:{}),frames,stage,vertical,keys:track,...labels,...(stage==='glb'?{assetId}:{}),...(audioId?{audioId}:{}),
   fog:range(p.fog??.025,0,.4,'霧'),bloom:range(p.bloom??.32,0,2,'光のにじみ'),
   water:p.water===true,sky:p.sky===true,stars:range(p.stars??0,0,12000,'光粒'),
   clip:range(p.clip??0,0,31,'アニメーション番号')};
}
export function poseAt(keys,f){
 let i=keys.findIndex(k=>k.frame>f);
 if(i<0)return keys.at(-1);
 if(i===0||keys[i].cut)return keys[Math.max(0,i-1)];
 const a=keys[i-1],b=keys[i],l=i>1&&!a.cut?keys[i-2]:a,r=keys[i+1]&&!keys[i+1].cut?keys[i+1]:b;
 const dt=b.frame-a.frame,t=(f-a.frame)/dt;
 const lerp=(x,y)=>x+(y-x)*t;
 function curve(field,j){
  const x=a[field][j],y=b[field][j];
  if(a.linear)return lerp(x,y);
  const u=(y-l[field][j])*dt/(b.frame-l.frame),v=(r[field][j]-x)*dt/(r.frame-a.frame);
  return lerp(x,y)+t*(1-t)*((1-t)*(u-(y-x))-t*(v-(y-x)));
 }
 return {eye:a.eye.map((_,j)=>curve('eye',j)),target:a.target.map((_,j)=>curve('target',j)),
  ...Object.fromEntries(['roll','fov','exposure','dawn'].map(k=>[k,lerp(a[k],b[k])]))};
}