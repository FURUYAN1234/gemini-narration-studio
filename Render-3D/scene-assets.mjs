import {open,readFile,stat} from 'node:fs/promises';
import {sceneAssetId} from './scene-plan.mjs';

const maximum = 96 * 1024 * 1024;
const supported = new Set(['KHR_materials_unlit','KHR_materials_emissive_strength','KHR_texture_transform']);

function checked(condition, message){
  if(!condition)throw Error(message);
}

export async function validateSceneAsset(file,kind){
  const {size}=await stat(file);
  checked(size>8&&size<=maximum,'3D素材とマスクは96 MiB以内です');
  if(kind==='camera'){
    checked(size<=256*1024,'カメラ解析のJSONは256 KiB以内です');
    let bundle;
    try{bundle=JSON.parse(await readFile(file,'utf8'));}
    catch{throw Error('カメラ解析のJSONを読み取れません');}
    const {schemaVersion,sourceAssetId,fps,frameMap,scene}=bundle??{};
    const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
    checked(object(bundle)&&Object.keys(bundle).length===5&&schemaVersion===1&&fps===24&&sceneAssetId(sourceAssetId)&&
      object(frameMap)&&object(scene),'カメラ解析の形式と24 fpsを確認してください');
    const frameEntries=Object.entries(frameMap);
    checked(frameEntries.length>=2&&frameEntries.length<=40&&frameEntries.every(([key,frame],i)=>
      /^[1-9][0-9]{0,4}$/.test(key)&&Number.isInteger(frame)&&frame>=0&&frame<=86400&&
      (!i||frame>frameEntries[i-1][1])),'元動画と対応する順序の解析フレームを2〜40件指定してください');
    checked(Object.keys(scene).every(key=>['image_size','extract_fps','focal_guess','scale_hint','room','surfaces',
      'points','grids','relations','cameras'].includes(key))&&(!scene.points||Object.keys(scene.points).length<=160),
      '対応するBlender Anythingの解析マークを指定してください');
    return {sourceAssetId,frames:frameEntries.map(([,frame])=>frame)};
  }
  if(kind==='mask'){
    const handle=await open(file,'r');
    try{
      const buffer=Buffer.alloc(12);
      await handle.read(buffer,0,buffer.length,0);
      const video=buffer.toString('ascii',4,8)==='ftyp'||buffer.readUInt32BE(0)===0x1a45dfa3;
      checked(video,'マスクは自己完結したMP4、MOVまたはWebMを指定してください');
    }finally{await handle.close();}
    return;
  }
  const bytes=await readFile(file);
  checked(bytes.toString('ascii',0,4)==='glTF'&&bytes.readUInt32LE(4)===2&&bytes.readUInt32LE(8)===bytes.length,
    '自己完結したGLB 2.0を指定してください');
  checked(bytes.length>=28&&bytes.readUInt32LE(16)===0x4e4f534a,'GLBの構造が不正です');
  const jsonLength=bytes.readUInt32LE(12);
  const binary=20+jsonLength;
  checked(jsonLength<=4*1024*1024&&binary+8<=bytes.length&&bytes.readUInt32LE(binary+4)===0x004e4942,
    'GLBに埋め込みバイナリが必要です');
  const binaryLength=bytes.readUInt32LE(binary);
  checked(binary+8+binaryLength===size,'GLBの素材範囲が不正です');
  let model;
  try{model=JSON.parse(bytes.toString('utf8',20,binary));}
  catch{throw Error('GLBのJSONを読み取れません');}
  checked(model.asset?.version==='2.0'&&model.buffers?.length===1&&model.buffers[0].uri===undefined&&
    Number.isInteger(model.buffers[0].byteLength)&&model.buffers[0].byteLength<=binaryLength,
    'GLBの外部ファイルは使えません');
  checked((model.extensionsUsed??[]).every(key=>supported.has(key))&&
    (model.extensionsRequired??[]).every(key=>supported.has(key)),'未対応のGLB拡張が含まれています');
  checked(Array.isArray(model.meshes)&&model.meshes.length>0&&model.meshes.length<=128&&
    (model.nodes??[]).length<=1024&&(model.skins??[]).length<=8&&(model.animations??[]).length<=32,
    'GLBのメッシュ・ノード・スキン・動きの上限を確認してください');
  checked((model.skins??[]).every(skin=>Array.isArray(skin.joints)&&skin.joints.length<=256),
    'GLBのボーンは1スキンあたり256本までです');
  const views=model.bufferViews??[];
  checked(views.length<=8192&&views.every(view=>view.buffer===0&&Number.isInteger(view.byteLength)&&
    Number.isInteger(view.byteOffset??0)&&(view.byteOffset??0)>=0&&view.byteLength>=0&&
    (view.byteOffset??0)+view.byteLength<=binaryLength),'GLBのバッファがはみ出しています');
  checked((model.accessors??[]).length<=8192&&(model.accessors??[]).every(accessor=>
    Number.isInteger(accessor.count)&&accessor.count<=1_000_000&&accessor.count>0),'GLBの頂点またはキーフレームが上限を越えています');
  checked((model.images??[]).length<=12&&(model.images??[]).every(image=>image.uri===undefined&&
    Number.isInteger(image.bufferView)&&views[image.bufferView]?.byteLength<=16*1024*1024&&
    ['image/png','image/jpeg'].includes(image.mimeType)),'画像は埋め込んだPNGまたはJPEGにしてください');
  const animations=model.animations??[];
  const motions=animations.map((clip,i)=>{
    checked(Array.isArray(clip.samplers)&&clip.samplers.length<=256,'GLBのモーション設定を確認してください');
    const times=clip.samplers.map(sampler=>model.accessors?.[sampler.input]);
    checked(times.every(input=>input?.type==='SCALAR'&&Number.isFinite(input.max?.[0])&&input.max[0]>=0&&input.max[0]<=3600),
      'GLBのモーションの長さを確認してください');
    return {name:clip.name??'Animation '+(i+1),lastPose:Math.max(0,...times.map(input=>Math.round(input.max[0]*24)))};
  });
  return {clips:motions.map(motion=>motion.name),motions,rigged:(model.skins??[]).length>0};
}
