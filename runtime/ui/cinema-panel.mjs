import {CINEMA_MAX_SECONDS,CINEMA_NEAR_LIMIT_SECONDS,cinemaTiming,estimatedCinemaAudioUSD} from '../cinema-timing.mjs';

const $=id=>document.getElementById(id),astra='gpt-6.3-astra';
const modes={standard:'スタンダード',professional:'プロフェッショナル',cinematic:'シネマティック',hyper:'ハイパー',ultimate:'超絶スペクタクル'};
const scenes={auto:'自動で選ぶ',orbit:'軌道リング',wave:'音の波',city:'光の都市',grid:'立体グリッド',prism:'結晶',vortex:'光のトンネル',burst:'粒子の放射',code:'コードと3Dの組み立て',process:'試行と進捗',source:'登録素材'};
const voices=['marin','cedar','coral','sage','ash','alloy','echo','shimmer','verse'];
const speech=['gpt-realtime-2.1-mini','gpt-4o-mini-tts'];
const images=['gpt-image-2.6-flare','gpt-image-2.6-sunburst'];
const names=x=>Object.fromEntries(x.map(v=>[v,v===astra?'GPT-6.3 Astra':v]));
const options=obj=>Object.entries(obj).map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('');
const fields=[
 ['mode','映像モード',modes],['model','台本・演出モデル',names([astra])],
 ['quality','映像品質',{draft:'試写 540p',hd:'HD 720p',full:'フルHD 1080p',fine:'フルHD 高精細'},'full'],
 ['speechModel','音声モデル',names(speech)],['voice','ナレーター',names(voices)],['imageModel','共通編集の画像モデル',names(images)],
 ['instructions','声の演出','text','自然で明瞭な日本語。映画の予告編のように抑揚をつけ、落ち着いた速さで。'],
 ['bgm','BGM',true],['musicSource','伴奏',{'ace-flash-hq':'高音質 · Flash → YuE2','ace-flash':'標準 · ACE Music Flash','ace-step':'ACE-Step（従来版）',builtin:'内蔵音源を使う'}],
 ['musicAsset','伴奏ファイル',{'':'自動作曲（選択した伴奏）'}],['volume','BGM音量（%）',[0,100],36],['sfx','効果音',true],
 ['style','配色',{auto:'カットごとに自動',nova:'パープル',ember:'アンバー',ice:'アイスブルー',jade:'ジェイド',noir:'ノワール'},null,1],
 ['intensity','動きの強さ（%）',[0,100],85,1],['typography','文字の動き',{auto:'自動',punch:'強く出す',glide:'滑り込む',still:'固定',trailer:'予告編風の大見出し'},null,1],
 ['saveBlend','編集用 .blend を保存',true,null,1],
 ['camera','カメラ',{auto:'自動',dive:'飛び込む',sweep:'横移動',orbit:'回り込む',roll:'急旋回と回り込み'},null,2],['optics','焦点距離（mm）',[20,85],43,2],
 ['particles','粒子数',[0,24000],5200,3],['impact','衝撃エフェクト',true,null,3],
 ['physics','物理演算',true,null,4],['review','音声・代表画像をAIで検査（追加料金）',false,null,4]
];
function downloadText({received,total,speed,remaining}){
 const size=n=>n<1e6?Math.floor(n/1000)+' KB':(n/1e6).toFixed(1)+' MB';
 const amount=total?size(received)+' / '+size(total):size(received)+' 受信済み';
 const rate=speed?size(speed)+'/秒':received?'':'速度を計測中';
 const left=remaining?'残り約'+(remaining>=60?Math.floor(remaining/60)+'分':'')+(remaining%60?remaining%60+'秒':''):'';
 return [amount,rate,left].filter(Boolean).join('　');
}
const messages={
 BLENDER_DOWNLOAD_FAILED:'通信状態を確認し、もう一度導入してください。',
 BLENDER_HASH_MISMATCH:'取得したファイルが公式版と一致しません。再度ダウンロードしてください。',
 BLENDER_DISK_FULL:'ディスクの空き容量を確保してから再度導入してください。',
 BLENDER_VERSION_MISMATCH:'展開した Blender のバージョンを確認できません。',
 BLENDER_EXTRACT_FAILED:'ZIP の展開に失敗しました。空き容量と書き込み権限を確認してください。',
 BLENDER_START_FAILED:'Blender を起動できません。Windows のローカルドライブで実行できるか確認してください。',
 BLENDER_INSTALL_FAILED:'専用フォルダーに保存できません。書き込み権限を確認してください。',
 BLENDER_TEST_FAILED:'テスト画像の作成または起動確認に失敗しました。',
 WINDOWS_X64_REQUIRED:'自動導入は Windows x64 で利用できます。',
 INVALID_STORYBOARD_RESPONSE:'AIが返した絵コンテの項目や文字数が指定の形式に合わないため、保存しませんでした。',
 STORYBOARD_SAVE_FAILED:'絵コンテを生成しましたが、保存できませんでした。保存先の空き容量と書き込み権限を確認してください。',
 CINEMA_ESTIMATED_DURATION_LIMIT:'台本と保存済み音声から見積もった尺が10分を超えています。カットを章ごとに分けてから作成してください。',
 CINEMA_DURATION_LIMIT:'実際の読み上げ時間を含む尺が10分を超えました。音声を再利用できる状態で保存しました。カットを章ごとに分けてください。',
 FLASH_HQ_REQUIRED:'高音質モデルが未導入です。このアプリの Setup-Music.cmd でACE MusicとYuE2を準備してください。',FLASH_NOT_READY:'UbuntuのACE Music v1 Flashを確認してください。Setup-Music.cmd --standard で導入できます。',FLASH_FFMPEG_REQUIRED:'UbuntuのFFmpegとFFprobeが必要です。',FLASH_BUSY:'ACE Musicの処理が進行中です。完了後にもう一度お試しください。',FLASH_GENERATION_FAILED:'ACE Music v1 Flashで作曲できませんでした。Ubuntuの環境、モデル、GPUの空きを確認してください。',ACE_BUSY:'ComfyUIは処理中です。既存の生成が終わるまで新しい曲を送信しません。',ACE_CACHE_REQUIRED:'登録した伴奏か、前回の自動作曲を使ってください。',ACE_UNAVAILABLE:'このPCのComfyUI（8188）に接続できません。ACE-Stepの曲を登録して選ぶこともできます。',VOICE_PROVIDER_MISMATCH:'選んだ音声と接続中のAIが異なります。音声モデルとナレーターを確認してください。',NO_VOICE_TAKE:'再利用できる音声付き動画がありません。',VOICE_CACHE_INCOMPLETE:'読みや音声設定が前回と異なるカットがあります。前回と同じ読みに戻すか、選択した声で音声を作成してください。',API_KEY_REQUIRED:'選択した音声の接続状態を確認してください。',PROVIDER_MODEL_NOT_FOUND:'指定モデルを利用できません。モデル一覧を更新し、使用するモデルを選んでください。',INVALID_CINEMA_SETTINGS:'空の字幕や読み、設定の範囲をご確認ください。',TITLE_CALL_REQUIRED:'最初の字幕を正式タイトルに合わせ、本文を1カット以上追加してください。',BLENDER_REQUIRED:'Blenderをセットアップしてください。',BUSY:'処理中です。完了してから操作してください。',STALE_REVISION:'別の画面で変更されています。手元の編集を控えてから再読込してください。',ASSET_NOT_FOUND:'登録素材を選ぶか、別の背景を選んでください。'};
function control([k,name,type,def,level=0]){
 const body=typeof type==='boolean'?'<input type="checkbox" '+(type?'checked':'')+'> '+name:name+(type==='text'?'<textarea rows="2" maxlength="350">'+def+'</textarea>':Array.isArray(type)?'<input type="number" required min="'+type[0]+'" max="'+type[1]+'" value="'+def+'">':'<select>'+options(type)+'</select>');
 return '<label data-tier="'+level+'" class="'+(type==='text'?'wide':typeof type==='boolean'?'toggle':'')+'">'+body.replace(/<(input|textarea|select)/,'<$1 id="film-'+k+'"')+'</label>';
}
export function initCinema({api,get,render,message,dirty}){
 const root=$('cinema-panel'),supplier=$('ai-supplier');
 // Change only static help text captured before the user's script or filenames are inserted.
 const hints=[];
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 while(walker.nextNode()){
  const node=walker.currentNode;
  if(!/Gemini|Google|Lyria/.test(node.data)||node.parentElement.closest('option,textarea,script,#api-summary,#cinema-panel'))continue;
  hints.push([node,node.data]);
 }
 const helpText=(str,a)=>a?str.replace(/カットの尺も添えてLyriaで1回作曲します|タイトルとカットの尺をLyriaにも送り、曲を1回作ります/g,'端末で作曲します').replace(/Gemini 3\.5 Flash/g,'選択中のOpenAIモデル').replace(/Gemini|Google/g,'OpenAI'):str;
 let edited=false,rev,project,catalog,detected,seenKey=false,active=false,busy=false,previousId;
 root.innerHTML='<div class="film-title"><h2>映像スタジオ</h2><span>30 FPS　/　16 : 9</span></div>'+
 '<fieldset id="film-controls"><div class="film-grid">'+fields.map(control).join('')+'</div>'+
 '<div class="film-actions"><button class="secondary" id="film-catalog">利用モデルを更新</button><span id="film-catalog-info"></span></div>'+
 '<div class="film-actions" id="film-blender"><strong id="film-engine">Blender を確認中</strong><button id="film-detect" class="secondary">再検出</button><button id="film-setup" hidden>Blender 4.5 を専用フォルダーに導入</button></div></fieldset><fieldset id="film-editor">'+
 '<div class="film-grid"><label>正式タイトル<input id="film-title" maxlength="100" placeholder="冒頭で表示・読み上げ"></label><label class="wide">テーマ・長さ・演出の希望<textarea id="film-brief" rows="2" maxlength="3600" placeholder="例　約20秒。1カット1文、速いカメラと青い光で。"></textarea></label></div>'+
 '<div class="film-actions"><button id="film-plan">AIで絵コンテを作る（API利用）</button><button class="secondary" id="film-import">下の採用台本を取り込む</button></div>'+
 '<p class="help">AI作成・取り込みで下のカットを置き換えます。手入力の場合はタイトルから始めてください。3Dのプリセットは抽象背景です。操作画面、実物、比較結果を説明するカットには、共通編集に登録した画像・動画を選んでください。素材は背景の設定に優先します。</p>'+
 '<div id="film-list"></div><div class="film-actions"><button id="film-add" class="secondary">＋ カット追加</button><button class="secondary" id="film-save">設定とカットを保存</button><span id="film-dirty"></span></div>'+
 '<p id="film-estimate"></p><p id="film-duration-guidance" class="help" role="status" hidden></p><p class="help">本番の読みと声の指示は選択した音声の提供元に送ります。絵コンテ作成と追加のAI検査はOpenAI選択時に利用できます。既定の伴奏はこのPCの<a href="https://acemusic.ai" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline">ACE Music</a> v1 Flash → YuE2（48 kHz・24 bit）です。従来版のACE-StepはComfyUIを使います。登録済みの曲を選べば再生成しません。前回の声を使った再調整でも、未作成のFlash伴奏はこのPCで作曲します。</p>'+
 '<div class="film-actions"><button id="film-render">ナレーション動画を作る（API利用）</button><button class="secondary" id="film-remix" hidden>前回の音声で演出を再調整</button><button class="secondary" id="film-rehearse">仮ナレーションで試写（Windows・APIなし）</button></div></fieldset>'+
 '<div id="film-status"><div class="film-actions"><button class="secondary" id="film-cancel" hidden>処理を中止</button><span id="film-phase" role="status"></span></div><progress id="film-progress" aria-labelledby="film-phase" max="100" hidden></progress><div id="film-transfer" hidden></div></div><p id="film-warning" role="alert"></p>'+
 '<div id="film-result" hidden><h3 id="film-caption"></h3><video id="film-preview" controls playsinline preload="metadata"></video><div class="film-actions"><a id="film-link">動画を開く</a><a id="film-download">MP4を保存</a><button type="button" id="film-ffmpeg-skill" class="secondary">このMP4を検査・変換（ffmpeg-skill）</button></div><p id="film-review-result"></p></div>';
 const f=k=>$('film-'+k),set=(node,v)=>{if(node.type==='checkbox')node.checked=v;else node.value=v??''};
 const val=node=>node.type==='checkbox'?node.checked:node.type==='number'?node.valueAsNumber:node.value;
 function list(node,map,wanted){
  const items=Object.entries(map).map(([k,n])=>new Option(n,k));
  if(!(wanted in map))items.unshift(new Option(wanted+'（利用不可・再選択）',wanted));
  node.replaceChildren(...items);node.value=wanted;
 }
 function assets(node,wanted){
  const map={'':'素材なし'};
  for(const a of get().production?.assets||[])if(/\.(mp4|webm|png|jpe?g|webp)$/.test(a.file))map[a.file]=a.name||a.file.slice(0,12);
  list(node,map,wanted);
 }
 function add(c={}){
  if(f('list').children.length>=48)return;
  const card=document.createElement('section');card.className='film-shot';
  card.innerHTML='<div class="film-actions"><strong></strong><button class="quiet" data-op="up">上へ</button><button class="quiet" data-op="down">下へ</button><button class="quiet" data-op="delete">削除</button></div><div class="film-grid">'+
  '<label>表示する字幕（改行で区切る）<textarea data-k="caption" maxlength="180" rows="2"></textarea></label><label>読み上げる文（固有名詞や難読語は読みを記入）<textarea data-k="speech" maxlength="300" rows="2"></textarea></label>'+
  '<label>見出し<input data-k="headline" maxlength="60"></label><label>個別モード<select data-k="mode">'+options({inherit:'全体に合わせる',...modes})+'</select></label>'+
  '<label>背景<select data-k="scene">'+options(scenes)+'</select></label><label>登録素材<select data-k="asset"></select></label><label class="wide">背景のヒント（自動選択時）<input data-k="note" maxlength="180"></label></div>';
  for(const n of card.querySelectorAll('[data-k]')){const k=n.dataset.k;if(k==='asset')assets(n,c.asset||'');else if(c[k]!=null)n.value=c[k]}
  f('list').append(card);
 }
 const cuts=()=>Array.from(f('list').children,card=>Object.fromEntries(Array.from(card.querySelectorAll('[data-k]'),n=>[n.dataset.k,n.value])));
 function plan(){
  const o=Object.fromEntries(fields.map(([k])=>[k,val(f(k))]));
  if(!active)o.review=false;
  if(o.musicSource==='builtin')o.musicAsset='';
  f('musicAsset').disabled=!o.bgm||o.musicSource==='builtin';
  if(!o.imageModel||catalog&&!catalog.images.includes(o.imageModel))delete o.imageModel;
  return {title:f('title').value.trim(),brief:f('brief').value,options:o,cuts:cuts()};
 }
 function display(){
  const p=plan(),o=p.options,tier=Object.keys(modes).indexOf(o.mode);
  for(const n of root.querySelectorAll('[data-tier]'))n.hidden=+n.dataset.tier>tier||(!active&&!!n.querySelector('#film-model,#film-imageModel,#film-review'));
  const advanced=p.cuts.length?p.cuts.some(c=>!c.asset&&(c.mode==='inherit'?tier:c.mode!=='standard')):tier>0;
  f('blender').hidden=!advanced;
  Array.from(f('list').children).forEach((e,i)=>{e.querySelector('strong').textContent=i?'CUT '+String(i+1).padStart(2,'0'):'01　タイトル';});
  f('dirty').textContent=edited?'未保存の変更があります':rev&&get().cinema.plan?'保存済み':'';
  const {duration,frames,audioSeconds}=cinemaTiming(p);
  f('estimate').textContent='目安　約'+duration+'秒 ／ '+frames+'フレーム'+(o.speechModel.startsWith('gemini-')?' ／ Gemini 音声の料金は利用量に応じて決まります':' ／ 音声出力 約 USD '+estimatedCinemaAudioUSD(audioSeconds,o.speechModel).toFixed(3)+'（入力・台本・画像・検査は別料金）');
  const guidance=f('duration-guidance');
  guidance.hidden=!p.cuts.length||duration<CINEMA_NEAR_LIMIT_SECONDS;
  guidance.textContent=guidance.hidden?'':'完成尺の上限は'+(CINEMA_MAX_SECONDS/60)+'分です。実際の発話速度により見積もりは変わります。上限に近い台本は章ごとに分けてください。';
 }
 function musicChoices(wanted){
  const choices={'':'自動作曲（選択した伴奏）'};
  for(const a of get().production?.assets||[])if(/\.(mp3|wav)$/.test(a.file))choices[a.file]=a.name||a.file.slice(0,12);
  list(f('musicAsset'),choices,wanted);
 }
 function fill(p){
  f('title').value=p?.title||'';f('brief').value=p?.brief||'';
  for(const [k,,type,d] of fields){
   const wanted=p?.options[k]??d??(typeof type==='boolean'?type:Object.keys(type)[0]);
   if(k==='musicAsset')musicChoices(wanted);
   else if(k==='speechModel'||k==='voice'){
    const gem=get().cinema;
    const choices=k==='voice'?(active?voices:gem.geminiVoices):(active?catalog?.voices||speech:gem.geminiModels);
    list(f(k),names(choices),p?.options[k]??choices[0]);
   }
   else if(['model','imageModel'].includes(k))list(f(k),names(({model:catalog?.models,speechModel:catalog?.voices,imageModel:catalog?.images})[k]||Object.keys(type)),wanted);
   else set(f(k),wanted);
  }
  f('list').replaceChildren();for(const c of p?.cuts||[])add(c);
  edited=false;display();
 }
 function warn(e){f('warning').textContent=messages[e.message]||'処理を確認してください（'+e.message+'）'}
 function sync(s){
  const a=s.supplier==='openai',c=s.cinema;
  supplier.value=s.supplier||'gemini';supplier.disabled=busy||s.busy||c?.running;
  root.hidden=!c;
  if(project!==s.projectId){project=s.projectId;rev=null;edited=false;detected=false;previousId=null;seenKey=false;catalog=null;f('preview').removeAttribute('src');f('preview').load()}
  if(active!==a||(!rev&&a)){
   for(const [node,text] of hints)node.data=helpText(text,a);
   $('model').replaceChildren(...s.models.map(m=>new Option(m.startsWith('gpt')?m:m.includes('lite')?'Gemini 3.8 Flash-Lite TTS':'Gemini 3.8 Flash TTS',m)));
   $('model').value=s.settings.model;
   document.querySelector('label[for="api-key"]').textContent=(a?'OpenAI':'Gemini')+' APIキー';
   active=a;catalog=null;seenKey=false;if(!edited)rev=null;
  }
  if(!c){seenKey=false;return}
  for(const k of ['model','imageModel','review'])f(k).closest('label').hidden=!a||(+f(k).closest('label').dataset.tier>Object.keys(modes).indexOf(f('mode').value));
  f('plan').hidden=f('catalog').hidden=f('catalog-info').hidden=!a;
  if(!s.keyConfigured){if(catalog){for(const [k,models] of [['model',[astra]],['speechModel',speech],['imageModel',images]])list(f(k),names(models),f(k).value)}catalog=null;seenKey=false;f('catalog-info').textContent='キー登録後に、このアカウントの対応モデルを取得します。'}
  if(!edited&&rev!==c.revision){rev=c.revision;fill(c.plan)}
  if(edited&&rev!==c.revision)warn(new Error('STALE_REVISION'));
  if(!detected&&!c.running){detected='checking';void act('detect')}
  if(a&&s.keyConfigured&&!seenKey&&!c.running&&!busy){seenKey=true;void act('catalog')}
  f('editor').disabled=f('controls').disabled=busy||c.running;f('cancel').hidden=!c.running;
  const setup=c.op==='setup',runningSetup=setup&&c.running;
  // Keep cancellation outside disabled fieldsets and beside the active operation.
  const anchor=setup?f('editor'):f('warning');
  if(f('status').nextElementSibling!==anchor)anchor.before(f('status'));
  const known=Number.isFinite(c.percent);
  f('progress').hidden=!c.running;
  if(known)f('progress').value=c.percent;else f('progress').removeAttribute('value');
  const fraction=known&&c.running?'　'+(runningSetup&&c.percent===0?'1%未満':c.percent+'%'):'';
  const error=c.error&&!(setup&&c.error==='CANCELED')?'　'+(messages[c.error]||c.error):'';
  const label=(c.phase||'')+fraction+error;
  if(f('phase').textContent!==label)f('phase').textContent=label;
  const elapsed=runningSetup&&c.phaseStarted?Math.max(0,Math.floor((Date.now()-c.phaseStarted)/1000)):0;
  const waiting=elapsed>=2?'経過 '+Math.floor(elapsed/60)+'分'+elapsed%60+'秒':'';
  f('transfer').hidden=!c.download&&!waiting;
  f('transfer').textContent=c.download?downloadText(c.download):waiting;
  f('engine').textContent=runningSetup?'Blender 4.5 を導入中':c.blender?'Blender '+c.blender+'　利用可能':detected==='checking'?'Blender を確認中…':'Blender 4.5 系を検出できませんでした';
  f('detect').hidden=runningSetup;
  f('setup').hidden=!!c.blender||c.running||detected!=='checked';
  const r=c.result;
  f('result').hidden=!r;
  f('remix').hidden=!r||r.preview;
  if(r){
   f('caption').textContent=(edited||c.revision!==r.signature?'前回の動画':'確認用動画')+(r.preview?'（仮音声・'+r.voice+'）':'（'+r.speech+' / '+r.voice+'）')+'　'+r.width+' × '+r.height+'　'+r.duration.toFixed(1)+' 秒';
   if(r.id!==previousId){
    const url='/api/cinema-video?id='+r.id;previousId=r.id;
    f('preview').src=url;f('link').href=url;f('download').href=url+'&download=1';
    f('review-result').textContent=r.review?.error?'AI検査を完了できませんでした。'+(r.review.code?'（'+r.review.code+'）':''):r.review?[r.review.summary,...r.review.issues].join(' / '):'';
   }
  }
 }
 async function act(op){
  if(busy&&op!=='cancel')return;
  const s=get(),save=['save','render','plan','rehearse','remix'].includes(op);
  if(save){
   if(!f('title').value.trim()){f('title').focus();f('warning').textContent='正式タイトルを入力してください。';return}
   for(const n of root.querySelectorAll('input[type=number]'))if(!n.reportValidity())return;
   if(op!=='save'&&op!=='rehearse'&&op!=='remix'&&!s.keyConfigured){warn(new Error('API_KEY_REQUIRED'));$('api-settings').open=true;return}
  }
  if(save&&s.cinema?.flashHQ!==true&&plan().options.musicSource.startsWith('ace-flash')){message('このサーバーは更新前です。制作を保存したまま、更新版の起動バッチから新しい画面を開いてください。');return}
  const request={projectId:s.projectId,version:rev,op,consent:['setup','plan','render','rehearse','remix'].includes(op),plan:save?plan():undefined,...(op==='choose'?{options:plan().options}:{})};
  if(op!=='detect'){busy=true;supplier.disabled=true;f('editor').disabled=f('controls').disabled=true;f('warning').textContent=''}
  try{
   const data=await api('cinema',request);if(s.projectId!==get().projectId)return;
   if(op==='catalog'){
    catalog=data;seenKey=true;
    for(const [k,v] of [['model',data.models],['speechModel',data.voices],['imageModel',data.images]])list(f(k),names(v),f(k).value);
    f('catalog-info').textContent=data.models.length+' 件の対応モデル'+(data.models.includes(astra)?'':' ／ Astraはこのキーで利用できません。モデルを選択してください。');
   }else if(op==='choose'){f('catalog-info').textContent='共通編集にも適用しました　'+data.model}
   else if(op==='detect'){detected='checked';get().cinema.blender=data.blender}
   else{if(save){edited=false;rev=data.revision;get().cinema=data;display()}get().cinema=data}
  }catch(e){if(op==='detect')detected='failed';warn(e)}finally{if(op!=='detect')busy=false;sync(get())}
 }
 root.addEventListener('change',e=>{if(get().keyConfigured&&[f('model'),f('imageModel')].includes(e.target))void act('choose')});
 root.addEventListener('input',()=>{edited=true;display()});
 root.addEventListener('focusin',e=>{if(e.target===f('musicAsset'))musicChoices(e.target.value);if(e.target.dataset.k==='asset')assets(e.target,e.target.value)});
 root.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||b.id==='film-ffmpeg-skill')return;
  const op=b.id.slice(5),card=b.closest('.film-shot');
  if(card){
   if(b.dataset.op==='up'&&card.previousElementSibling)card.previousElementSibling.before(card);
   if(b.dataset.op==='down'&&card.nextElementSibling)card.nextElementSibling.after(card);
   if(b.dataset.op==='delete')card.remove();
  }else if(op==='add')add(f('list').children.length?{}:{caption:f('title').value,speech:f('title').value});
  else if(op==='import'){
   const s=get();if(!s.rows.length){f('warning').textContent='共通編集の台本が空です。';return}
   if(s.rows.length>47){f('warning').textContent='本文は47カット以内に分けてください。';return}
   f('title').value=s.title;f('list').replaceChildren();add({caption:s.title,speech:s.title});for(const r of s.rows)add({caption:r.caption||r.text,speech:r.speech});
  }else{void act(op);return}
  edited=true;display();
 });
 supplier.addEventListener('change',async()=>{
  const s=get(),name=supplier.value;supplier.value=s.supplier;
  if(edited||dirty()){message('未保存の変更を保存してからAPIを切り替えてください。',true);if(edited)f('warning').textContent='設定とカットを保存してから切り替えてください。';return}
  try{
   $('api-key').value='';supplier.disabled=true;
   const next=await api('supplier',{supplier:name,projectId:s.projectId,revision:s.revision});
   render(next,true);$('api-settings').open=!next.keyConfigured;
   message((name==='openai'?'OpenAI':'Gemini')+' に切り替えました。');
  }catch(e){message(messages[e.message]||'切り替えできませんでした。'+e.message,true)}finally{supplier.disabled=false}
 });
 return {sync,changed:()=>edited,refresh:()=>{seenKey=false;catalog=null}};
}
