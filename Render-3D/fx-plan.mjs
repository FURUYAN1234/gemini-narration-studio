// Local, multi-label nearest-neighbour model. Short labelled examples are also
// useful for shots whose description does not name a VFX package or preset.
const examples={
 rain:['雨 雨粒 夕立 時雨 豪雨 にわか雨 雨天 rain shower downpour','傘をさす 窓を打つ雫 どしゃ降り 路地が濡れる'],
 sparks:['火花 火の粉 花火 鍛冶 溶接 spark fireworks ember','刀がぶつかる 刃を交える 鋼が激突 線香花火'],
 fire:['炎 焚き火 火災 燃える flame fire bonfire','薪をくべる たいまつを掲げる 赤く燃え上がる'],
 smoke:['煙 蒸気 噴煙 煙幕 steam smoke mist','白い息が漂う 湯気が立つ 粉塵が舞う'],
 magic:['魔法 魔術 妖精 蛍 オーロラ 幻想 magic fairy spell aurora','光の輪を描く 異世界への扉 魔力を解き放つ'],
 glow:['発光 逆光 ネオン 夜景 夜の駅 照明 光芒 レーザー glow neon bloom backlight','街灯が灯る 夜の繁華街 眩しく輝く ひかりが滲む'],
 shards:['破片 崩壊 衝突 瓦礫 爆発 落下 砕ける 破壊 crash collision debris shatter','ガラスが割れる 岩が崩れる 宝石が散る'],
 water:['海 湖 波 水面 水辺 潮 河川 川辺 水たまり 波紋 ocean lake sea wave ripples water','水鏡に映る 川の流れ しぶきが上がる 船が揺れる'],
 ease:['滑らか なめらか 回り込み ドリー 旋回 ゆっくり 急接近 カメラ smooth dolly orbit crane','緩やかに近づく 手前から奥へ 加速して止まる'],
 genesis:['多体 衝突実験 連鎖反応 玉突き ドミノ 剛体実験 domino chain-reaction','次々と倒れる 順番に倒す 連続して倒れる'],
 infinigen:['森林 森 林間 木立 樹木 針葉樹 松林 山林 自然景観 forest woodland pine grove','木々の間を抜ける 木漏れ日が差す 並木道を走る']
};
export const ids=Object.keys(examples);
const feats=s=>new Set(Array.from({length:Math.max(1,s.length-1)},(_,i)=>s.slice(i,i+2)));
const training=Object.entries(examples).flatMap(([id,[keys,samples]])=>samples.split(' ').map(text=>({id,vec:feats(text)})));
const weight=new Map();
for(const {vec} of training)for(const x of vec)weight.set(x,(weight.get(x)??0)+1);
for(const [x,n] of weight)weight.set(x,Math.log((1+training.length)/(1+n)));
function classify(cue){
 const result=new Set();
 const parts=cue.split(/[、。！？,;.\n]/);
 for(const part of parts){
  const negated=/(?:なし|無し|不要|禁止|使わない|降らない|入れない|除く|\b(?:no|without)\b)/.test(part);
  if(negated)continue;
  for(const [id,[keys]] of Object.entries(examples)){
   if(keys.split(' ').some(key=>/^[a-z]/.test(key)?new RegExp('\\b'+key+'(?:s|ing|y)?\\b').test(part):part.includes(key)))result.add(id);
  }
  const query=feats(part);
  for(const {id,vec} of training){
   let total=0,hit=0;
   for(const x of vec){const w=weight.get(x);total+=w;if(query.has(x))hit+=w}
   if(hit/total>=.65)result.add(id);
  }
 }
 if(result.has('genesis')&&!/破片|瓦礫|ガラス|debris|shatter/.test(cue))result.delete('shards');
 return ids.filter(id=>result.has(id));
}
export function chooseFx({mode='auto',brief='',effects=[],variant=0}={}){
 if(!Number.isInteger(variant)||variant<0||variant>7)throw Error('パターンは0〜7です');
 if(!['off','auto','manual'].includes(mode)||typeof brief!=='string'||brief.length>400||
  !Array.isArray(effects)||effects.length>ids.length||effects.some(x=>!ids.includes(x)))throw Error('演出の指定を確認してください');
 const selected=mode==='manual'?[...new Set(effects)]:mode==='off'?[]:classify(brief.normalize('NFKC').toLowerCase());
 return {mode,brief,variant,effects:selected};
}