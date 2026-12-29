export const mvFps=24;
export const mvLayouts={single:0,duet:1,cast:4};
const validId=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const timeRange=/^(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})$/;

export function mvLyrics(text){
 if(!text.trim())return [];
 const seconds=value=>{
  const [hour,minute,second]=value.replace(',','.').split(':').map(Number);
  if(minute>59||second>=60)throw Error('歌詞字幕の時刻を確認してください');
  return hour*3600+minute*60+second;
 };
 return text.trim().split(/\r?\n\s*\r?\n/u).map(block=>{
  const lines=block.split(/\r?\n/u);
  if(/^\d+$/.test(lines[0]))lines.shift();
  const match=lines.shift()?.match(timeRange);
  if(!match||!lines.length||lines.length>2)throw Error('歌詞字幕はSRT形式で入力してください');
  return {from:seconds(match[1]),to:seconds(match[2]),text:lines.join('\n')};
 });
}

export function mvCaptionMode(mode, lyrics, songKind, preflight=false){
 const selected=mode??'auto';
 if(!['auto','lyrics','none'].includes(selected))throw Error('歌詞字幕の設定を確認してください');
 if(selected==='none'&&lyrics.length)throw Error('歌詞字幕を入れる場合は「歌詞字幕を入れる」を選んでください');
 if(!lyrics.length&&(selected==='lyrics'||(preflight&&selected==='auto'&&songKind!=='instrumental')))
  throw Error('歌入りの曲には歌詞字幕（SRT）を入れてください。字幕を省く場合は「字幕なし」を選んでください');
 if(lyrics.length)return 'lyrics';
 return selected==='none'||songKind==='instrumental'?'none':'unknown';
}

// Half-open frame ranges stay on the song clock across cuts, including a one-shot MV.
export function mvTitleCues(placement,frames){
 if(!['opening','ending','both','none'].includes(placement))throw Error('作品名の表示位置を確認してください');
 if(placement==='none'||!frames)return [];
 if(placement==='both'&&frames<3)throw Error('作品名を両方に表示するには映像が3フレーム以上必要です');
 const span=Math.min(3*mvFps,Math.max(1,Math.floor(frames/3)));
 const cues=[];
 if(placement!=='ending')cues.push({start:0,end:span});
 if(placement!=='opening')cues.push({start:frames-span,end:frames});
 return cues;
}

export function validateTimelineDuration(durationFrames,short){
 if(durationFrames>mvFps*300)throw Error('OP／MVは5分以内で編集してください');
 if(short&&(durationFrames<6*mvFps||durationFrames>30*mvFps))throw Error('縦型ショートの尺は6〜30秒です');
}

export function mvProject(input){
 const short=input?.format==='short';
 if(!input||!(validId(input.song)||(short&&input.song===null))||!Array.isArray(input.cuts)||!input.cuts.length||input.cuts.length>120)
  throw Error('曲と1〜120カットの映像を指定してください');
 let durationFrames=0;
 const cuts=input.cuts.map((c,i)=>{
  if(!c||!validId(c.asset)||!Number.isInteger(c.frames)||c.frames<1||c.frames>7200
     ||!Number.isFinite(c.from)||!Number.isFinite(c.to)||c.from<0||c.to<=c.from||c.to>3600)
   throw Error('カット '+(i+1)+' の素材・開始・終了・長さを確認してください');
  durationFrames+=c.frames;
  const layout=c.layout??'single';
  if(short&&layout!=='single')throw Error('縦型ショートは単画面で編集してください');
  const focus=c.focus??.5;
  if(short&&(!Number.isFinite(focus)||focus<0||focus>1))throw Error('縦型の切り抜き位置を確認してください');
  const layers=c.layers??[];
  if(!Object.hasOwn(mvLayouts,layout)||!Array.isArray(layers)||layers.length!==mvLayouts[layout]||
    layers.some(layer=>!validId(layer.asset)||!Number.isFinite(layer.from)||layer.from<0||layer.from>3600))
   throw Error('カット '+(i+1)+' の分割画面に使う素材と開始時刻を確認してください');
  const graphic=c.graphic??'';
  if(graphic&&!validId(graphic))throw Error('カット '+(i+1)+' の透過ロゴ素材を確認してください');
  const title=String(c.title??'').trim().replace(/[\r\n]+/gu,' ').slice(0,32);
  const reviewNote=typeof c.reviewNote==='string'?c.reviewNote.trim():'';
  if(reviewNote.length>500)throw Error('カット '+(i+1)+' の確認指示は500字以内です');
  return {asset:c.asset,from:c.from,to:c.to,frames:c.frames,label:String(c.label||'カット '+(i+1)).slice(0,72),
   layout,layers:layers.map(({asset,from})=>({asset,from})),title,...(graphic?{graphic}:{}),...(reviewNote?{reviewNote}:{}),...(short?{focus}:{})};
 });
 validateTimelineDuration(durationFrames,short);
 const songStart=input.songStart??0;
 const resolution=input.resolution??1080;
 if(short&&(!Number.isInteger(songStart)||songStart<0||songStart>3600*mvFps||(!input.song&&songStart!==0)))throw Error('曲の開始位置を確認してください');
 if(short&&![720,1080].includes(resolution))throw Error('縦型ショートの解像度を確認してください');
 const raw=input.lyrics??[];
 if(!Array.isArray(raw)||raw.length>300)throw Error('歌詞字幕を確認してください');
 const lyrics=raw.map((x,i)=>{
  if(!x||!Number.isFinite(x.from)||!Number.isFinite(x.to)||x.from<0||x.to<=x.from
    ||x.to>durationFrames/mvFps+.05||typeof x.text!=='string'||!x.text.replace(/[\\{}\s]/gu,'')||x.text.length>120
    ||x.text.split(/\r?\n/u).length>2||(i&&x.from<raw[i-1].to-.001))
   throw Error('歌詞字幕 '+(i+1)+' の時刻と本文を確認してください');
  return {from:x.from,to:x.to,text:x.text.trim()};
 });
 const name=String(input.title??'').trim().replace(/[\r\n]+/gu,' ').slice(0,72);
 // Old projects only used the title for metadata. Keep their hand-lettered cuts intact.
 const titlePlacement=input.titlePlacement??'none';
 const titleStyle=input.titleStyle??'font';
 const titleEffect=input.titleEffect??'fade';
 const titleLogo=input.titleLogo??null;
 if(!['font','ai','upload','none'].includes(titleStyle)||!['assemble','fade','none'].includes(titleEffect))
  throw Error('作品名の題字と登場方法を確認してください');
 if(titleLogo!==null&&!validId(titleLogo))throw Error('題字画像の番号を確認してください');
 const titleCues=mvTitleCues(titlePlacement,titleStyle==='none'?0:durationFrames);
 if(titleCues.length&&['ai','upload'].includes(titleStyle)&&!titleLogo)throw Error('表示する透過PNGの題字を指定してください');
 if(titleCues.length&&!name.replace(/[\\{}\s]/gu,''))throw Error('画面に表示する作品名を入力してください');
 const title=name||'FURU Animation Studio';
 const credit={};
 for(const [flag,field] of [['showAuthor','author'],['showWatermark','watermark']]){
  if(input[flag]===undefined&&input[field]===undefined)continue;
  const enabled=input[flag]??false;
  const value=input[field]??'';
  if(typeof enabled!=='boolean'||typeof value!=='string'||value.length>72||/[\r\n]/.test(value))throw Error('クレジットの表示と文言を確認してください');
  const sanitized=value.replace(/[\\{}]/gu,'').trim();
  if(enabled&&!sanitized)throw Error('表示するクレジットの文言を入力してください');
  credit[flag]=enabled;
  credit[field]=sanitized;
 }
 const captionMode=input.captionMode??'auto';
 const captionRaised=input.captionRaised??short;
 if(typeof captionRaised!=='boolean')throw Error('字幕スタイルを確認してください');
 mvCaptionMode(captionMode,lyrics);
 return {song:input.song,cuts,durationFrames,lyrics,title,titlePlacement,titleStyle,titleLogo,titleEffect,titleCues,captionMode,...credit,
  ...(short?{format:'short',songStart,resolution}:{}),...((short||input.captionRaised!==undefined)?{captionRaised}:{})};
}

export function recommendShort(spans, songSpan=null){
 const durations=spans.filter(span=>Number.isFinite(span)&&span>0);
 if(!durations.length)return null;
 const material=durations.reduce((sum,value)=>sum+value,0);
 const budget=songSpan!==null?Math.min(30,songSpan):30;
 if(!Number.isFinite(budget)||budget<6)return null;
 // In an editable clip timeline, the selected source intervals are stronger evidence than the number of files.
 const frames=Math.min(Math.floor(budget*mvFps),Math.max(6*mvFps,Math.round(material*mvFps)));
 const seconds=Number((frames/mvFps).toFixed(2));
 const why=material<6?'選んだ動きの合計が短いため、追加素材か短い余韻を検討してください。':
  material>budget?'選択した曲区間または上限に収まる尺です。歌や台詞の終わりを試聴してください。':
  '選択した映像区間をほぼ元の速さで使えます。';
 return {frames,seconds,reason:`${seconds}秒がおすすめです。${why}`};
}
