import {mvFps, validateTimelineDuration} from './mv-plan.mjs';

export const sceneModes = ['keep2d', 'hybrid', 'scene3d'];
export const sceneStrengths = ['off', 'restrained', 'active', 'all'];
export const sceneEngines = ['auto', 'blender', 'formframe'];
export const sceneStages = ['platform', 'stage', 'tunnel', 'nightPlatform'];
export const extendedStages = ['ruinedCity', 'customGlb'];
export const cityMotions = ['aerial', 'dive', 'chase', 'jump', 'vista', 'collapse'];
const formats = ['mv', 'short', 'manga', 'trailer'];
const motions = ['hold', 'truck', 'dolly', 'orbit', 'match'];
const priorities = ['face', 'mouth'];
export const maxSceneCuts = 120;
const samplesPerFrame = 48000 / mvFps;

export function sceneAssetId(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
}

function fail(message) {
  throw new Error(message);
}

function fields(value, names, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !names.includes(key))) {
    fail(label + 'の項目を確認してください');
  }
  return value;
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    fail(label + 'の範囲を確認してください');
  }
  return value;
}

function decimal(value, min, max, label) {
  if (!Number.isFinite(value) || value < min || value > max) {
    fail(label + 'の範囲を確認してください');
  }
  return value;
}

function choice(value, options, label) {
  if (!options.includes(value)) fail(label + 'を確認してください');
  return value;
}

function text(value, max, label, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) {
    fail(label + 'を確認してください');
  }
  return value.trim();
}

function asset(value, kind, assets) {
  if (!sceneAssetId(value) || assets?.get(value) !== kind) {
    fail('登録済みの' + kind + '素材を指定してください');
  }
  return value;
}

function list(value, limit, label) {
  if (!Array.isArray(value) || value.length > limit) fail(label + 'を確認してください');
  return value;
}

function orderedFrames(value, limit, label, required = false) {
  const frames = list(value, 7200, label);
  if (required && (frames[0] !== 0 || frames.at(-1) !== limit)) fail(label + 'の最初と最後を指定してください');
  return frames.map((frame, i) => integer(frame, i ? frames[i - 1] + 1 : 0, limit, label));
}

function source(input, mode, assets) {
  fields(input, ['kind', 'assetId', 'inFrame', 'outFrame', 'sync'], 'カット素材');
  if (input.kind === 'scene' && mode === 'scene3d' && Object.keys(input).length === 1) {
    return {kind: 'scene'};
  }
  if (input.kind === 'pending-video' && mode !== 'scene3d' && Object.keys(input).length === 1) {
    return {kind: 'pending-video'};
  }
  if (input.kind !== 'video' || mode === 'scene3d') fail('カット素材と演出の組み合わせを確認してください');
  const inFrame=integer(input.inFrame, 0, 3600 * mvFps, '素材開始フレーム');
  return {
    kind: 'video',
    assetId: asset(input.assetId, 'video', assets),
    inFrame,
    ...(input.outFrame===undefined?{}:{outFrame:integer(input.outFrame,inFrame+1,3600*mvFps,'素材終了フレーム')}),
    sync: choice(input.sync ?? 'free', ['free', 'locked'], '歌唱同期'),
  };
}

function validateCamera(input, frames, mode, protectedAreas, actor, stage, clip, assets) {
  fields(input, ['move', 'travelM', 'verticalFovDeg', 'keys', 'orbitDegrees', 'track', 'sourceAssetId', 'solveAssetId', 'stageAnchor'], 'カメラ');
  const extended=extendedStages.includes(stage);
  const move = choice(input.move, [...motions,...(stage==='ruinedCity'&&mode==='scene3d'?cityMotions:[]),
    ...(extended?['solve']:[])], 'カメラ移動');
  const travelM = decimal(input.travelM ?? 0, 0, mode === 'hybrid' ? 1.2 : stage==='ruinedCity' ? 120 : 12, '移動距離');
  if ((['hold','match','solve'].includes(move)) !== (travelM === 0)) fail('移動種別と距離を合わせてください');
  if (mode === 'hybrid' && (move === 'orbit' || (protectedAreas.length && move === 'dolly'))) {
    fail('顔や口元を守る2D人物カットでは指定のカメラ移動を使えません');
  }
  if(mode==='hybrid'&&!['hold','match','solve'].includes(move)){
    fail('2D人物に合わせて3D背景を動かすカットでは、人物映像を測ったカメラ軌道を指定してください');
  }
  if(input.orbitDegrees!==undefined&&(!actor||move!=='orbit')){
    fail('人物を中心に回る角度は3D人物の周回カメラで使えます');
  }
  if(move==='match'&&mode!=='hybrid'||input.track!==undefined&&move!=='match'){
    fail('H3映像から読み合わせたカメラは人物と3D背景の合成で使います');
  }
  const keys=orderedFrames(input.keys,frames-1,'カメラ境界',true);
  let solve;
  if(move==='solve'){
    const sourceAssetId=asset(input.sourceAssetId,'video',assets);
    if(mode==='hybrid'&&sourceAssetId!==clip.assetId)fail('解析に使う動画と人物映像を合わせてください');
    solve={sourceAssetId,solveAssetId:asset(input.solveAssetId,'camera',assets)};
  }else if(input.sourceAssetId!==undefined||input.solveAssetId!==undefined){
    fail('カメラ解析の素材は解析したカメラを使うときに指定してください');
  }
  let track;
  if(move==='match'){
    track=list(input.track,96,'カメラ照合点').map((point,index)=>{
      fields(point,['frame','yaw','pitch','radius','fov','shiftX','shiftY','offset'],'カメラ照合点');
      let offset;
      if(point.offset!==undefined){
        if(stage!=='ruinedCity'||!Array.isArray(point.offset)||point.offset.length!==3)
          fail('背景内の移動量は街並みのカメラ照合点で指定してください');
        const [x,y,z]=point.offset;
        offset=[decimal(x,-50,50,'背景の横移動'),decimal(y,-120,120,'背景の前後移動'),
          decimal(z,-5,40,'背景の高低移動')];
      }
      if(point.frame!==keys[index])fail('撮影時刻とカメラ照合点を合わせてください');
      return {frame:point.frame,yaw:decimal(point.yaw,-135,135,'左右の回り込み'),
        pitch:decimal(point.pitch,-50,55,'上下の撮影角度'),radius:decimal(point.radius,2.5,22,'人物との距離'),
        fov:decimal(point.fov,10,75,'撮影画角'),shiftX:decimal(point.shiftX??0,-.4,.4,'人物の横位置'),
        shiftY:decimal(point.shiftY??0,-.4,.4,'人物の縦位置'),...(offset?{offset}:{})};
    });
    if(track.length!==keys.length||track.length<2)fail('最初と最後のカメラ照合点を記録してください');
  }
  let stageAnchor;
  if(input.stageAnchor!==undefined){
    if(stage!=='ruinedCity'||move!=='match'||!Array.isArray(input.stageAnchor)||input.stageAnchor.length!==3)
      fail('背景内の注視位置は街並みで人物とカメラを合わせるときに指定してください');
    const [x,y,z]=input.stageAnchor;
    stageAnchor=[decimal(x,-50,50,'背景内の左右位置'),decimal(y,-100,220,'背景内の前後位置'),
      decimal(z,-5,40,'背景内の高さ')];
  }
  return {
    move, travelM, ...solve, ...(stageAnchor?{stageAnchor}:{}),
    ...(track?{track}:{}),
    ...(input.orbitDegrees===undefined?{}:{orbitDegrees:decimal(input.orbitDegrees,15,360,'人物を中心に回る角度')}),
    verticalFovDeg: decimal(input.verticalFovDeg, 18, 75, '縦画角'),
    keys,
  };
}

function validateMatte(input, assets, frames) {
  fields(input, ['kind', 'assetId', 'anchors'], '人物マスク');
  const kind = choice(input.kind, ['provided', 'alpha', 'tracked', 'chroma'], '人物マスク方式');
  if(kind==='tracked'){
    if(input.assetId!==undefined)fail('人物追跡では元の映像に人物選択を指定してください');
    if(frames>240)fail('人物追跡は10秒以内のカットに分けてください');
    const anchors=list(input.anchors,12,'追跡の人物選択').map(anchor=>{
      fields(anchor,['frame','box'],'人物選択');
      const frame=integer(anchor.frame,0,frames-1,'人物を指定するフレーム');
      const box=list(anchor.box,4,'人物を囲む範囲').map(value=>decimal(value,0,1,'人物の位置'));
      if(box.length!==4||box[2]-box[0]<.025||box[3]-box[1]<.025)fail('人物を囲む範囲を確認してください');
      return {frame,box};
    }).sort((a,b)=>a.frame-b.frame);
    if(!anchors.length||new Set(anchors.map(anchor=>anchor.frame)).size!==anchors.length){
      fail('異なるフレームに人物を指定してください');
    }
    return {kind,anchors};
  }
  if(input.anchors!==undefined)fail('人物選択は人物追跡で使います');
  if (kind === 'provided') return {kind, assetId: asset(input.assetId, 'mask', assets)};
  if (input.assetId !== undefined) fail('この方式はカット素材から人物マスクを作ります');
  return {kind};
}

function validateActor(input, frames, assets) {
  fields(input, ['actorId', 'rigId', 'clipId', 'firstPose', 'lastPose', 'scale', 'rootTravelM', 'ground'], '3D人物');
  const firstPose = integer(input.firstPose, 0, 3600 * mvFps, '動きの開始姿勢');
  return {
    actorId: text(input.actorId, 64, '人物名'),
    rigId: asset(input.rigId, 'glb', assets),
    clipId: text(input.clipId, 128, 'モデル内の動き'),
    firstPose,
    lastPose: integer(input.lastPose, firstPose + (frames > 1 ? 1 : 0), 3600 * mvFps, '動きの終了姿勢'),
    scale: decimal(input.scale ?? 1, .1, 5, '人物の縮尺'),
    rootTravelM: decimal(input.rootTravelM ?? 0, 0, 12, '人物の移動距離'),
    ground: choice(input.ground ?? 'floor', ['floor'], '接地対象'),
  };
}

export function validateScenePlan(input, assets) {
  fields(input, ['schemaVersion', 'mode', 'fps', 'songId', 'songStart', 'beats', 'strength', 'budget', 'cuts'], '3D演出の設計');
  if (input.schemaVersion !== 1 || input.fps !== mvFps) fail('設計の形式と24 fpsを確認してください');
  const mode = choice(input.mode, formats, '制作モード');
  const strength = choice(input.strength, sceneStrengths, '3D演出の強度');
  const songId = input.songId == null && mode !== 'mv' ? null : asset(input.songId, 'audio', assets);
  const songStart = integer(input.songStart ?? 0, 0, songId ? 3600 * mvFps : 0, '曲の開始フレーム');
  const budget = fields(input.budget ?? {}, ['seconds', 'maxApiCalls'], '処理上限');
  const cuts = list(input.cuts, maxSceneCuts, 'カット数');
  if (!cuts.length) fail('カットを1件以上指定してください');
  const ids = new Set();
  let cursor = 0;
  const result = cuts.map(cut => {
    fields(cut, ['cutId', 'startFrame', 'frames', 'mode', 'source', 'intent', 'locked', 'sceneId', 'engine',
      'camera', 'matte', 'actor', 'foregroundIds', 'protected', 'onFailure', 'city', 'environment', 'stageAssetId'], 'カット');
    if (!sceneAssetId(cut.cutId) || ids.has(cut.cutId)) fail('カット識別子が重複または無効です');
    ids.add(cut.cutId);
    const kind = choice(cut.mode, sceneModes, 'カットの演出');
    if (strength === 'off' && kind !== 'keep2d') fail('3D演出がオフの作品は2Dカットだけを保存できます');
    if (cut.startFrame !== cursor) fail('カット同士に隙間、重なり、または逆転があります');
    const frames = integer(cut.frames, 1, 7200, 'カットの長さ');
    const clip = source(cut.source, kind, assets);
    if(kind==='hybrid'&&clip.outFrame!==undefined&&clip.outFrame-clip.inFrame!==frames){
      fail('人物映像と3Dカットの尺をフレーム単位で合わせてください');
    }
    const locked = cut.locked ?? false;
    if (typeof locked !== 'boolean') fail('カットの固定状態を確認してください');
    const common = {cutId: cut.cutId, startFrame: cursor, frames, mode: kind, source: clip,
      intent: text(cut.intent ?? '', 240, '演出の理由', true), locked};
    cursor += frames;
    if (kind === 'keep2d') {
      if (cut.sceneId !== undefined || cut.camera !== undefined || cut.matte !== undefined ||
          cut.actor !== undefined || cut.engine !== undefined || cut.foregroundIds !== undefined ||
          cut.protected !== undefined || cut.onFailure !== undefined || cut.city !== undefined ||
          cut.environment !== undefined || cut.stageAssetId !== undefined) {
        fail('2Dカットに3D描画の設定が含まれています');
      }
      return common;
    }
    const protectedAreas = list(cut.protected ?? [], 2, '守る画面領域').map(item => choice(item, priorities, '守る画面領域'));
    const foregroundIds = list(cut.foregroundIds ?? [], 2, '手前の物').map(item => choice(item, ['pillar', 'particles'], '手前の物'));
    if (new Set(foregroundIds).size !== foregroundIds.length || new Set(protectedAreas).size !== protectedAreas.length) {
      fail('手前の物または守る領域が重複しています');
    }
    if (kind === 'hybrid' && cut.actor !== undefined || kind === 'scene3d' && cut.matte !== undefined) {
      fail('演出に合ったマスクまたは3D人物を指定してください');
    }
    const sceneId=choice(cut.sceneId,[...sceneStages,...extendedStages],'舞台');
    const extended=extendedStages.includes(sceneId);
    if(!extended&&cut.environment!==undefined||sceneId!=='ruinedCity'&&cut.city!==undefined||
       sceneId!=='customGlb'&&cut.stageAssetId!==undefined)fail('舞台に合った背景設定を指定してください');
    const engine=choice(cut.engine??'auto',extended?['auto','blender']:sceneEngines,'描画方式');
    const scene = {
      ...common, sceneId, engine,
      camera: validateCamera(cut.camera, frames, kind, protectedAreas, cut.actor, sceneId, clip, assets),
      protected: protectedAreas,
      foregroundIds,
      onFailure: choice(cut.onFailure ?? 'hold', ['hold'], '描画に失敗した場合の扱い'),
    };
    if(extended){
      const environment=fields(cut.environment??{},['lighting','weather'],'背景の光と天候');
      scene.environment={lighting:choice(environment.lighting??'sunset',['day','sunset','night'],'時間帯'),
        weather:choice(environment.weather??'clear',['clear','haze','rain'],'天候')};
    }
    if(sceneId==='ruinedCity'){
      const city=fields(cut.city??{},['seed','collapse','quality'],'街の設定');
      if(city.collapse!==undefined&&typeof city.collapse!=='boolean')fail('崩落の設定を確認してください');
      scene.city={seed:integer(city.seed??47,0,4294967295,'街の配置番号'),
        collapse:city.collapse??false,quality:choice(city.quality??'production',['preview','production'],'街の品質')};
    }
    if(sceneId==='customGlb')scene.stageAssetId=asset(cut.stageAssetId,'glb',assets);
    if (kind === 'hybrid') scene.matte = validateMatte(cut.matte, assets, frames);
    if (cut.actor !== undefined) scene.actor = validateActor(cut.actor, frames, assets);
    return scene;
  });
  validateTimelineDuration(cursor, mode === 'short');
  const beats = orderedFrames(input.beats ?? [], cursor - 1, '拍');
  return {
    schemaVersion: 1, mode, fps: mvFps, songId, songStart, beats, strength,
    budget: {
      seconds: integer(budget.seconds ?? 300, 5, 7200, '処理秒数の上限'),
      maxApiCalls: integer(budget.maxApiCalls ?? 0, 0, 20, '追加API回数の上限'),
    },
    cuts: result,
  };
}

export function songSamples(plan, cut) {
  return {start: (plan.songStart + cut.startFrame) * samplesPerFrame, length: cut.frames * samplesPerFrame};
}

export function sceneBeatFrames({bpm, firstBeat = 0, frames}){
  decimal(bpm, 30, 300, 'BPM');
  decimal(firstBeat, 0, 3600, '最初の拍の時刻');
  integer(frames, 1, 7200, '曲区間の長さ');
  const origin = firstBeat * mvFps;
  const period = 60 * mvFps / bpm;
  const beats = [];
  for (let beat = 0; ; beat++) {
    const frame = Math.round(origin + beat * period);
    if (frame >= frames) break;
    beats.push(frame);
  }
  return beats;
}
