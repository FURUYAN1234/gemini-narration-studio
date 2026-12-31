export function initFfmpegSkill({$,element,api,guarded,readState,errors}){
  const panel=$('ffmpeg-skill-panel');
  if(!panel)return null;
  let skillState=null,working=false,statusLoaded=false,lastProjectId=null,statusNotice='',targetsKey='';

  Object.assign(errors,{
    FFMPEG_SKILL_UNAVAILABLE:'ffmpeg-skill の共通モジュールが見つかりません。更新版の配置を確認してください。',
    FFMPEG_SKILL_UNSUPPORTED:'この環境では ffmpeg-skill の自動導入・実行に対応していません。',
    FFMPEG_SKILL_NOT_INSTALLED:'ffmpeg-skill 5.6.7 が未導入です。「ffmpeg-skill 5.6.7 を導入」または起動バッチから導入してください。',
    FFMPEG_SKILL_INSTALL_CONSENT_REQUIRED:'導入ボタンから明示的に実行してください。',
    FFMPEG_SKILL_BROWSER_ONLY:'この操作はアプリの画面から実行してください。',
    FFMPEG_SKILL_INSTALL_FAILED:'ffmpeg-skill の導入に失敗しました。通信状態や書き込み権限を確認してください。',
    FFMPEG_SKILL_RUN_FAILED:'ffmpeg-skill の処理に失敗しました。対象のMP4と環境を確認してください。',
    FFMPEG_SKILL_NO_AUDIO:'対象のMP4に音声トラックがないため音量調整できません。',
    FFMPEG_SKILL_OUTPUT_INVALID:'出力されたMP4を検証できませんでした。元の書き出し済MP4は保持しています。',
    INVALID_FFMPEG_SKILL_ACTION:'実行する操作を確認してください。',
    INVALID_FFMPEG_SKILL_TARGET:'対象の書き出し済MP4を確認してください。',
    VIDEO_NOT_READY:'対象の書き出し済MP4が見つかりません。先に動画を書き出してください。',
  });

  function availableTargets(s){
    const items=[];
    if(s?.video?.result?.file){
      items.push({value:'video',label:'完成動画（通常制作）：'+(s.video.result.filename||s.video.result.file),file:s.video.result.file});
    }
    if(s?.cinema?.result?.id){
      const size=s.cinema.result.width&&s.cinema.result.height?`（${s.cinema.result.width}×${s.cinema.result.height}）`:'';
      items.push({value:'cinema',label:'映像スタジオの動画'+size,id:s.cinema.result.id});
    }
    if(s?.promo?.result?.file){
      items.push({value:'promo',label:'短い紹介動画：'+(s.promo.result.filename||s.promo.result.file),file:s.promo.result.file});
    }
    return items;
  }

  function clearResult(){
    $('ffmpeg-skill-result').hidden=true;
    $('ffmpeg-skill-summary').textContent='';
    $('ffmpeg-skill-report-box').hidden=true;
    $('ffmpeg-skill-report').textContent='';
    $('ffmpeg-skill-output').hidden=true;
    $('ffmpeg-skill-player').removeAttribute('src');
    $('ffmpeg-skill-player').load?.();
    $('ffmpeg-skill-open').removeAttribute('href');
    $('ffmpeg-skill-download').removeAttribute('href');
    $('ffmpeg-skill-output-path').textContent='';
  }

  function showResult(data){
    $('ffmpeg-skill-result').hidden=false;
    $('ffmpeg-skill-summary').textContent=data.summary||'処理が完了しました。';
    if(data.report&&typeof data.report==='object'){
      $('ffmpeg-skill-report-box').hidden=false;
      $('ffmpeg-skill-report').textContent=JSON.stringify(data.report,null,2);
    }else{
      $('ffmpeg-skill-report-box').hidden=true;
      $('ffmpeg-skill-report').textContent='';
    }
    if(data.output?.url){
      $('ffmpeg-skill-output').hidden=false;
      $('ffmpeg-skill-player').src=data.output.url;
      $('ffmpeg-skill-open').href=data.output.url;
      $('ffmpeg-skill-download').href=data.output.downloadUrl||data.output.url;
      $('ffmpeg-skill-download').download=data.output.filename||'ffmpeg-skill-output.mp4';
      $('ffmpeg-skill-output-path').textContent='出力ファイル：'+(data.output.path||data.output.filename||'');
    }else{
      $('ffmpeg-skill-output').hidden=true;
      $('ffmpeg-skill-player').removeAttribute('src');
      $('ffmpeg-skill-open').removeAttribute('href');
      $('ffmpeg-skill-download').removeAttribute('href');
      $('ffmpeg-skill-output-path').textContent='';
    }
  }

  function updateView(s=readState()){
    if(!s)return;
    if(s.projectId!==lastProjectId){
      lastProjectId=s.projectId;
      statusNotice='';
      clearResult();
    }
    const targets=availableTargets(s);
    const key=targets.map(t=>t.value+':'+(t.file||t.id||'')).join('|');
    const select=$('ffmpeg-skill-target');
    if(targetsKey!==key){
      clearResult();
      const previous=select.value;
      if(targets.length){
        select.replaceChildren(...targets.map(t=>element('option',t.label,{value:t.value})));
        select.value=targets.some(t=>t.value===previous)?previous:targets[0].value;
      }else{
        select.replaceChildren(element('option','書き出し済みのMP4がありません',{value:''}));
        select.value='';
      }
      targetsKey=key;
    }
    const busy=Boolean(working||s.busy||s.video?.running||s.promo?.running||s.cinema?.running||skillState?.busy);
    select.disabled=busy||!targets.length;
    const badge=$('ffmpeg-skill-badge');
    const installed=Boolean(skillState?.installed);
    const supported=Boolean(skillState?.supported);
    const available=Boolean(skillState?.available);
    badge.textContent=working?'処理中':!skillState?'確認中':!available?'未配置':!supported?'未対応':installed?'導入済み v'+(skillState.version||'5.6.7'):'未導入';
    badge.classList?.toggle('ready',installed&&!working);

    const installButton=$('ffmpeg-skill-install');
    installButton.hidden=!skillState||!available||!supported||installed;
    installButton.disabled=busy;
    $('ffmpeg-skill-refresh').disabled=busy;
    select.disabled=busy||!targets.length;

    const canRun=!busy&&installed&&Boolean(select.value)&&targets.some(t=>t.value===select.value);
    for(const id of ['ffmpeg-skill-check','ffmpeg-skill-normalize','ffmpeg-skill-vertical']){
      $(id).disabled=!canRun;
    }

    if(!statusNotice){
      const defaultMessage=!skillState
        ?'ffmpeg-skill の状態を確認しています…'
        :!available
          ?'ffmpeg-skill 共通モジュールが未配置です。配置後に「状態を再確認」を押してください。'
          :!supported
            ?'この環境では ffmpeg-skill の自動導入・実行に対応していません。'
            :!installed
              ?'未導入です。自動ではダウンロードしません。「ffmpeg-skill 5.6.7 を導入」または起動バッチの start_narration_studio.bat --install-ffmpeg-skill で導入できます。'
              :targets.length
                ?'導入済み（v'+(skillState.version||'5.6.7')+'）です。対象のMP4を選んで、検査・音量調整コピー・9:16余白付きコピーを実行できます。元のMP4は保持されます。'
                :'導入済み（v'+(skillState.version||'5.6.7')+'）です。通常制作・映像スタジオ・短い紹介動画でMP4を書き出すと、ここから3操作を実行できます。';
      $('ffmpeg-skill-status').textContent=defaultMessage;
      $('ffmpeg-skill-status').classList?.remove('error');
    }
  }

  async function loadStatus(){
    try{
      skillState=await api('ffmpeg-skill/status');
      statusLoaded=true;
      statusNotice='';
    }catch(error){
      skillState={installed:false,version:'5.6.7',supported:false,available:false,busy:false};
      statusNotice=errors[error.message]||'状態を確認できませんでした：'+error.message;
      $('ffmpeg-skill-status').textContent=statusNotice;
      $('ffmpeg-skill-status').classList?.add('error');
    }finally{
      updateView();
    }
  }

  async function runAction(action){
    const s=readState(),targets=availableTargets(s),selected=$('ffmpeg-skill-target').value;
    const targetInfo=targets.find(t=>t.value===selected);
    if(!targetInfo)throw new Error('VIDEO_NOT_READY');
    const labels={check:'音量・形式・同期長を検査しています…',normalize:'音量調整コピーを作成しています…',vertical:'9:16余白付きコピーを作成しています…'};
    working=true;
    statusNotice=labels[action]||'処理しています…';
    $('ffmpeg-skill-status').textContent=statusNotice;
    $('ffmpeg-skill-status').classList?.remove('error');
    updateView();
    try{
      const data=await api('ffmpeg-skill/run',{
        projectId:s.projectId,
        target:targetInfo.value,
        action,
        ...(targetInfo.file?{file:targetInfo.file}:{}),
        ...(targetInfo.id?{id:targetInfo.id}:{}),
      });
      statusNotice='';
      showResult(data);
    }finally{
      working=false;
      updateView();
    }
  }

  function focusTarget(target){
    panel.open=true;
    updateView();
    const select=$('ffmpeg-skill-target');
    if(availableTargets(readState()).some(t=>t.value===target)){
      select.value=target;
      updateView();
    }
    panel.scrollIntoView?.({block:'start'});
    if(skillState?.installed&&!$('ffmpeg-skill-check').disabled)$('ffmpeg-skill-check').focus?.();
    else if(!$('ffmpeg-skill-install').hidden)$('ffmpeg-skill-install').focus?.();
  }

  $('ffmpeg-skill-refresh').addEventListener('click',guarded(async()=>{
    working=true;statusNotice='ffmpeg-skill の状態を再確認しています…';$('ffmpeg-skill-status').textContent=statusNotice;updateView();
    try{await loadStatus();}finally{working=false;updateView();}
  },'ffmpeg-skill-status'));

  $('ffmpeg-skill-install').addEventListener('click',guarded(async()=>{
    const s=readState();
    working=true;
    statusNotice='ffmpeg-skill 5.6.7 を導入しています…（完了までそのままお待ちください）';
    $('ffmpeg-skill-status').textContent=statusNotice;
    $('ffmpeg-skill-status').classList?.remove('error');
    updateView();
    try{
      skillState=await api('ffmpeg-skill/install',{projectId:s.projectId,consent:true});
      statusNotice='';
    }finally{
      working=false;
      updateView();
    }
  },'ffmpeg-skill-status'));

  $('ffmpeg-skill-target').addEventListener('change',()=>{clearResult();updateView()});
  $('ffmpeg-skill-check').addEventListener('click',guarded(()=>runAction('check'),'ffmpeg-skill-status'));
  $('ffmpeg-skill-normalize').addEventListener('click',guarded(()=>runAction('normalize'),'ffmpeg-skill-status'));
  $('ffmpeg-skill-vertical').addEventListener('click',guarded(()=>runAction('vertical'),'ffmpeg-skill-status'));

  for(const [id,target] of [['video-ffmpeg-skill','video'],['promo-ffmpeg-skill','promo'],['film-ffmpeg-skill','cinema']]){
    $(id)?.addEventListener('click',()=>focusTarget(target));
  }

  return {
    sync(s){
      updateView(s);
      if(!statusLoaded){
        statusLoaded=true;
        void loadStatus();
      }
    },
    refresh:loadStatus,
  };
}
