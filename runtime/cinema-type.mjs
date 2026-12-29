// ASS timecodes follow the measured WAVs, including the actual end of the last utterance.
function clock(t){
 const v=Math.round(t*100);
 return Math.floor(v/360000)+':'+[Math.floor(v/6000)%60,Math.floor(v/100)%60].map(x=>String(x).padStart(2,'0')).join(':')+'.'+String(v%100).padStart(2,'0');
}
const clean=t=>t.replace(/[{}\\\r\n]/g,' ').trim();
// Explicit lines are timed as separate caption cards. Otherwise split on sentence punctuation,
// then wrap at word boundaries. Keep Japanese particles and auxiliary verbs with their phrase.
const opener=/^[「『（(【［]$/u;
const closer=/^[、。！？!?、）」』】］]$/u;
const ties=/^(は|が|を|に|へ|と|で|も|の|や|から|まで|より|だけ|ほど|など|です|ます|でした|ません|できる|できません|する|し|した|したら|て|たり|ない|よう|こと)$/u;
const words=new Intl.Segmenter('ja',{granularity:'word'});
const chunks=text=>{
 const groups=[];
 for(const {segment, isWordLike} of words.segment(text)){
  const tail=groups.at(-1);
  if(tail&&(closer.test(segment)||ties.test(segment)||opener.test(tail)||!isWordLike&&segment.trim()===''))groups[groups.length-1]+=segment;
  else groups.push(segment);
 }
 return groups;
};
const width=s=>Array.from(s).reduce((n,c)=>n+(/[ -~]/.test(c)?.58:1),0);
const titleWidth=s=>Array.from(s).reduce((n,c)=>n+(/[MW@%]/.test(c)?1:/[ilI .,:!']/u.test(c)?.38:/^[\x21-\x7e]$/u.test(c)?.8:1.05),0);

function wrapHeading(text,limit){
 const output=[];
 let line='';
 for(const group of chunks(text)){
  if(line&&titleWidth(line+group)>limit){output.push(line.trim());line='';}
  line+=group;
 }
 if(line.trim())output.push(line.trim());
 return output;
}

export function fitCinemaHeading(text,{opening=false,typography}={}){
 // Reserve space for the widest point of the entrance, including rotation,
 // sideways movement and the outline around each line.
 const width=typography==='trailer'?1390:typography==='glide'?1450:typography==='still'?1650:1470;
 const height=opening?300:370;
 const maxSize=opening?168:126;
 const minSingleLine=opening?78:62;
 const value=clean(text).replace(/\s+/gu,' ');
 if(!value)return {lines:[],size:maxSize};
 for(let size=maxSize;size>0;size--){
  const limit=width/size;
  const lines=titleWidth(value)<=limit?[value]:size>minSingleLine?wrapHeading(value,limit):[];
  if(lines.length&&lines.length*size*1.25<=height&&lines.every(line=>titleWidth(line)<=limit)){
   if(lines.length===1||titleWidth(value)>width/minSingleLine)return {lines,size};
  }
 }
 return {lines:[value],size:1};
}
// One cue may contain several spoken clauses. Choose all line endings
// together, so filling the first row cannot strand part of a verb on the next.
function balancedRows(sentence,limit){
 if(width(sentence)<=limit)return [sentence];
 const units=chunks(sentence);
 const count=units.length;
 const widths=[0];
 for(const s of units)widths.push(widths.at(-1)+width(s));
 const cost=Array(count+1).fill(Infinity),next=[];
 cost[count]=0;
 for(let i=count-1;i>=0;i--){
  let row='';
  for(let j=i+1;j<=count;j++){
   row+=units[j-1];
   const w=widths[j]-widths[i];
   if(w>limit&&j>i+1)break;
   const left=row.trimEnd(),right=units[j]??'';
   const boundary=j===count?0:
    /[。！？!?]$/u.test(left)?0:
    /[、，,：:；;]$/u.test(left)?6:
    /(?:では|なら|には|から|まで|ので|ときは|したら|ても|せず|ながら|てから)$/u.test(left)?23:
    /[をにはへがもとやで]$/u.test(left)?37:
    /\s$/u.test(row)?45:95;
   const split=j<count&&(/^[、。，）」』】っゃゅょぁぃぅぇぉー]/u.test(right)||
    /^[ぁ-ん]/u.test(right)&&/[ぁ-ん一-龯]$/u.test(left)&&boundary>=90||
    /[「『【（]$/u.test(left)||/[A-Za-z0-9]$/u.test(row)&&/^[A-Za-z0-9]/u.test(right));
   const penalty=(split?240:0)+boundary+85+65*(1-w/limit)**2+
     (w<limit*.26?100:0)+cost[j];
   if(penalty<cost[i]){cost[i]=penalty;next[i]=j}
  }
 }
 const rows=[];
 for(let i=0;i<count;i=next[i])rows.push(units.slice(i,next[i]).join('').trim());
 return rows;
}

export function captionCards(text,limit=37){
 const explicit=text.trim().split(/\r?\n+/).map(clean).filter(Boolean);
 if(!explicit.length)return [];
 const sentences=explicit.length>1?explicit:explicit[0].match(/[^。！？!?]+[。！？!?]*|[。！？!?]+/gu)||explicit;
 const pages=[];
 for(const sentence of sentences){
  const rows=balancedRows(sentence,limit);
  for(let i=0;i<rows.length;i+=2)pages.push(rows.slice(i,i+2));
 }
 return pages;
}
// Narration in this path is normalized mono 16-bit PCM. Use quiet gaps close to
// the predicted boundary so an unrelated breath cannot pull a caption far off time.
function pauses(wav){
 if(!Buffer.isBuffer(wav)||wav.length<44||wav.toString('ascii',8,12)!=='WAVE')return [];
 let rate,data;
 for(let p=12;p+8<=wav.length;){
  const length=wav.readUInt32LE(p+4),tag=wav.toString('ascii',p,p+4),from=p+8;
  if(from+length>wav.length)break;
  if(tag==='fmt '&&length>=16&&wav.readUInt16LE(from)===1&&wav.readUInt16LE(from+2)===1&&wav.readUInt16LE(from+14)===16)rate=wav.readUInt32LE(from+4);
  if(tag==='data')data=wav.subarray(from,from+length);
  p=from+length+(length%2);
 }
 const step=Math.round((rate||0)*.02);
 if(!data||step<80)return [];
 const length=Math.floor(data.length/2),points=[];
 let quietStart=null;
 for(let i=0;i+step<=length;i+=step){
  let square=0;
  for(let j=i;j<i+step;j+=3){const s=data.readInt16LE(j*2)/32768;square+=s*s}
  const quiet=square/Math.ceil(step/3)<.012**2;
  if(quiet&&quietStart===null)quietStart=i;
  if(!quiet&&quietStart!==null){
   const seconds=(i-quietStart)/rate;
   if(quietStart>rate*.22&&seconds>=.08&&i<length-rate*.18)points.push((quietStart+Math.min((i-quietStart)*.7,rate*.18))/rate);
   quietStart=null;
  }
 }
 return points;
}
export function captionTimes(weights,span,wav){
 const sum=weights.reduce((a,b)=>a+b,0),quiet=pauses(wav),out=[0];
 const gap=Math.min(.38,span/(2*Math.max(1,weights.length)));
 let accumulated=0;
 for(let i=0;i<weights.length-1;i++){
  accumulated+=weights[i];
  const proposed=span*accumulated/sum;
  const min=out.at(-1)+gap,max=span-gap*(weights.length-i-1);
  const closest=quiet.filter(t=>t>=min&&t<=max&&Math.abs(t-proposed)<.55)
    .sort((a,b)=>Math.abs(a-proposed)-Math.abs(b-proposed))[0];
  out.push(closest??Math.min(max,Math.max(min,proposed)));
 }
 return out.concat(span);
}
export function graphics(cut,title,sec,mode,no){
 const output=['[Script Info]','ScriptType: v4.00+','PlayResX: 1920','PlayResY: 1080','WrapStyle: 2','ScaledBorderAndShadow: yes','[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  'Style: Base,Yu Gothic,54,&H00FFFFFF,&H00FFFFFF,&H00120A08,&H85100604,-1,0,0,0,100,100,0,0,1,2,2,5,0,0,0,1',
  '[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'];
 const put=(start,end,layer,tags,text)=>output.push('Dialogue: '+[layer,clock(start),clock(end),'Base','',0,0,0,'','{'+tags+'}'+text].join(','));
 const trailer=mode.typography==='trailer';
 if(trailer){
  const accent=['F6DC64','FFA59D','FFD956','408EFF','D3FF40'][no%5];
  const edge='\\an7\\p1\\bord0\\shad0\\blur.6\\c&H'+accent+'&';
  const rail='m 0 0 l 780 0 765 7 0 7';
  const block='m 0 12 l 14 0 36 0 22 12';
  put(.036,.68,0,edge+'\\move(-860,368,566,368,0,278)\\fad(30,120)',rail);
  put(.10,.83,0,edge+'\\move(2010,627,593,627,0,285)\\fad(40,155)',rail);
  put(.08,.95,1,edge+'\\move(95,330,557,343,0,460)\\fad(70,180)',block);
  put(.23,Math.min(sec-.15,2.4),0,'\\an7\\pos(571,594)\\p1\\bord0\\shad0\\c&H'+accent+'&\\alpha&H25&\\fscx15\\t(0,560,\\fscx100)\\fad(75,200)','m 0 0 l 754 0 744 8 0 8');
 }
 const heading=no===0?title:cut.headline;
 const motion=trailer?'\\pos(960,495)\\fscx116\\fscy112\\frz-4\\t(0,182,0.55,\\fscx98\\fscy101\\frz1)\\t(182,315,\\fscx100\\fscy100\\frz0)':mode.typography==='still'?'\\pos(960,495)':mode.typography==='glide'?'\\move(810,495,960,495,0,390)':'\\pos(960,495)\\fscx116\\fscy116\\t(0,245,\\fscx100\\fscy100)';
 const end=no===0?sec:Math.min(sec*.77,2.25);
 if(heading){
  const {lines:text,size:fs}=fitCinemaHeading(heading,{opening:no===0,typography:mode.typography});
  const face=trailer?(no===0?'\\fnArial Black':'\\fnYu Gothic UI'):'';
  put(0,end,1,face+motion+'\\fs'+fs+'\\1a&HFF&\\blur15\\bord16\\3a&H40&\\fad(100,160)',text.join('\\N'));
  put(0,end,2,face+motion+'\\fs'+fs+(trailer?'\\bord2\\shad2\\fad(65,170)':'\\bord1\\shad0\\fad(100,160)'),text.join('\\N'));
 }
 if(no===0&&!cut.asset)put(.09,sec,2,'\\pos(960,706)\\fs25\\fsp6\\bord0\\shad1\\fad(160,140)',mode.preview?'LOCAL VOICE   /   PREVIEW':mode.speechModel?.startsWith('gpt-')?'AI NARRATION   /   OPENAI':'AI NARRATION   /   GEMINI');
 if(no>0){
  const pages=captionCards(cut.caption);
  const weights=pages.map(rows=>Math.max(1,width(rows.join('').replace(/[、。！？!?（）「」\s]/gu,''))));
  const available=Math.max(.12,Math.min(sec-.19,(mode.speechSeconds??sec-.25)+.10));
  const boundaries=captionTimes(weights,available,mode.narrationWav);
  for(const [i,page] of pages.entries()){
   const size=Math.min(55,Math.floor(1670/Math.max(...page.map(width))));
   put(.09+boundaries[i],.09+boundaries[i+1],3,'\\an2\\pos(960,994)\\fs'+size+'\\bord3.4\\blur0.3\\fad(50,75)',page.join('\\N'));
  }
  if(!cut.asset)put(0,sec,1,'\\an7\\pos(93,69)\\fs28\\fsp2\\bord1\\fad(110,110)',String(no).padStart(2,'0')+'   /   '+clean(title).slice(0,35));
 }
 return output.join('\n')+'\n';
}
