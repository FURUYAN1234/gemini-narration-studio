import {mkdir,writeFile,readFile,copyFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline/promises';
import {fxSetup} from './fx-runtime.mjs';
import {chooseFx,ids} from './fx-plan.mjs';
import {previewThree,exportThree} from './three-job.mjs';
const root=fileURLToPath(new URL('.',import.meta.url)),data=join(root,'data');
const run=(args,input)=>new Promise((resolve,reject)=>{
 if(!['fx_worker.py','three_stage.py'].includes(args[0]))return reject(Error('Unknown renderer'));
 const cp=spawn('wsl.exe',['-d','Ubuntu','--cd',root.replace(/[\\/]$/,''),'--exec','/usr/bin/python3','-B',...args],{windowsHide:true});
 const buffers=[];let count=0;
 cp.stdout.on('data',b=>{count+=b.length;if(count<8e6)buffers.push(b)});
 cp.stderr.on('data',()=>{});cp.stdin.on('error',()=>{});cp.once('error',reject);
 cp.on('close',code=>{try{const r=JSON.parse(Buffer.concat(buffers));if(code||r.error)throw Error(r.error||'Ubuntuの描画環境を確認してください');resolve(r)}catch(e){reject(e)}});
 cp.stdin.end(JSON.stringify(input));
});
const ctx={data,run};
const preset=(brief,seconds,stage,variant,effects)=>{
 if(!Number.isInteger(seconds)||seconds<1||seconds>60)throw Error('長さは1〜60の整数です');
 if(!['nightPlatform','platform','tunnel','stage'].includes(stage))throw Error('背景を確認してください');
 const fx=chooseFx({mode:effects?'manual':'auto',brief,variant,effects:effects||[]});
 const frames=24*seconds;
 const forest=fx.effects.includes('genesis')||fx.effects.includes('infinigen');
 const keys=forest?[{frame:0,eye:[-3.3,1.8,1.8],target:[-.5,1,-5],fov:43,dawn:.65},{frame:frames-1,eye:[1.7,1,1],target:[.9,.7,-5],fov:40,dawn:.9}]:
 [{frame:0,eye:[-1.8,1.3,1.5],target:[0,1.6,-5],fov:42},{frame:frames-1,eye:[1.5,1.2,.5],target:[0,1.45,-5],fov:39}];
 return {fx,frames,stage,bloom:.41,sky:true,fog:.032,keys};
};
async function preview(plan){
 const proof=await previewThree({plan},ctx);
 const id=randomUUID(),folder=join(data,id);await mkdir(folder);
 for(const [i,b] of proof.images.entries())await writeFile(join(folder,i+'.jpg'),Buffer.from(b.data,'base64'));
 await writeFile(join(folder,'proof.json'),JSON.stringify({hash:proof.hash,plan}));
 console.log('試写',id,plan.fx.effects.join(' / '));console.log(folder);return id;
}
async function deliver(id){
 if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))throw Error('試写IDが不正です');
 const input=JSON.parse(await readFile(join(data,id,'proof.json'),'utf8'));
 if(input.plan.stage==='glb'||input.plan.audioId)throw Error('内蔵背景の無音素材のみ対応しています');
 const task={id:randomUUID()};await exportThree({plan:input.plan,hash:input.hash},ctx,task);
 if(task.checks.checked!==input.plan.frames)throw Error('フレーム数が一致しません');
 const name=join(root,'output',task.id+'.mp4');
 await copyFile(join(data,task.id,'anime.mp4'),name);
 console.log(task.stage,task.checks.checked);console.log(name);
}
async function main(){
 await mkdir(join(data,'cache'),{recursive:true});await mkdir(join(root,'output'),{recursive:true});
 const [mode,a,b,c,d,e]=process.argv.slice(2);
 if(mode==='install'){
  if(!['genesis','infinigen'].includes(a))throw Error('genesis または infinigen を指定してください');
  console.log(await run(['fx_worker.py','install',a],{}));return;
 }
 console.log('基本パック',await fxSetup(true));
 if(mode==='status'){console.log(await run(['fx_worker.py','status'],{}));return}
 if(mode==='render')return deliver(a);
 if(mode==='preview')return preview(preset(a,Number(b||5),c||'nightPlatform',Number(d||0),e?.split(',')));
 if(mode)throw Error('READMEのコマンドを確認してください');
 const ui=createInterface({input:process.stdin,output:process.stdout});
 try{
  console.log('ナレーション動画メーカー　3D素材作成　/　ローカル検証版');
  const brief=await ui.question('場面の説明（例　夜の駅、雨、魔法、水面、ゆっくり旋回）\n> ');
  const seconds=Number(await ui.question('秒数（1〜60、空欄で6）> ')||6);
  const stage=await ui.question('背景 nightPlatform / platform / tunnel / stage（空欄で夜の駅）> ')||'nightPlatform';
  const variant=Number(await ui.question('ドミノ・森林のパターン（0〜7、空欄で0）> ')||0);
  console.log('自動選択',chooseFx({brief,variant}).effects.join(' / '));
  console.log('指定可能',ids.join(','));
  const manual=await ui.question('手動指定はカンマ区切り、空欄で自動 > ');
  const id=await preview(preset(brief,seconds,stage,variant,manual?manual.split(',').map(x=>x.trim()):undefined));
  if((await ui.question('試写画像を確認後、書き出す場合は Y > ')).trim().toLowerCase()==='y')await deliver(id);
 }finally{ui.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
