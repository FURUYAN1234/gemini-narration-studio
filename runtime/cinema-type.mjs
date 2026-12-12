// ASS timecodes follow the measured WAVs, including the actual end of the last utterance.
function clock(t){
 const v=Math.round(t*100);
 return Math.floor(v/360000)+':'+[Math.floor(v/6000)%60,Math.floor(v/100)%60].map(x=>String(x).padStart(2,'0')).join(':')+'.'+String(v%100).padStart(2,'0');
}
const clean=t=>t.replace(/[{}\\\r\n]/g,' ').trim();
const lines=(s,size)=>Array.from(s).reduce((a,x)=>{if([...a.at(-1)].length>=size&&!/[、。！？）」』]/.test(x))a.push('');a[a.length-1]+=x;return a},['']);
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
 const motion=trailer?'\\pos(960,495)\\fscx181\\fscy178\\frz-9\\fax-.14\\t(0,182,0.55,\\fscx98\\fscy101\\frz1\\fax0)\\t(182,315,\\fscx100\\fscy100\\frz0)':mode.typography==='still'?'\\pos(960,495)':mode.typography==='glide'?'\\move(810,495,960,495,0,390)':'\\pos(960,495)\\fscx132\\fscy132\\t(0,245,\\fscx100\\fscy100)';
 const end=no===0?sec:Math.min(sec*.77,2.25);
 if(heading){
  const text=lines(clean(heading),no===0?18:15);
  const fs=Math.min(trailer?(no===0?174:141):(no===0?168:126),Math.floor(1450/Math.max(...text.map(row=>row.replace(/[ -~]/g,'a').split('').reduce((a,c)=>a+(c==='a'?.62:1),0)))),Math.floor(460/text.length));
  const face=trailer?(no===0?'\\fnArial Black\\fsp4':'\\fnYu Gothic UI\\fsp4'):'';
  put(0,end,1,face+motion+'\\fs'+fs+'\\1a&HFF&\\blur15\\bord16\\3a&H40&\\fad(100,160)',text.join('\\N'));
  put(0,end,2,face+motion+'\\fs'+fs+(trailer?'\\bord2\\shad2\\fad(65,170)':'\\bord1\\shad0\\fad(100,160)'),text.join('\\N'));
 }
 if(no===0)put(.09,sec,2,'\\pos(960,678)\\fs25\\fsp6\\bord0\\shad1\\fad(160,140)',mode.preview?'LOCAL VOICE   /   PREVIEW':'AI NARRATION   /   OPENAI');
 else{
  const blocks=lines(clean(cut.caption),22),pages=[];
  for(let i=0;i<blocks.length;i+=2)pages.push(blocks.slice(i,i+2).join('\\N'));
  let pos=0,amount=pages.reduce((a,t)=>a+t.length,0);
  for(const page of pages){
   const duration=(sec-.23)*page.length/amount;
   put(.075+pos,.075+pos+duration,3,'\\an2\\pos(960,994)\\fs55\\bord3.4\\blur0.3\\fad(50,75)',page);pos+=duration;
  }
  put(0,sec,1,'\\an7\\pos(93,69)\\fs28\\fsp2\\bord1\\fad(110,110)',String(no).padStart(2,'0')+'   /   '+clean(title).slice(0,35));
 }
 return output.join('\n')+'\n';
}
