import {readdir,readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {SAMPLE_SETTINGS,previewFingerprint,wavInfo} from '../runtime/core.mjs';
import {validateAsset} from '../runtime/production.mjs';
const effectFiles = [
  'runtime/ffmpeg-skill.mjs','runtime/ffmpeg-skill-host.mjs','runtime/ui/ffmpeg-skill.mjs',
  'LICENSE-ACE-Music.txt','Setup-Music.cmd',
  'runtime/narration_flash.py','runtime/narration_yue.py','runtime/setup_music.py','runtime/flash.mjs',
  ...['README.md','FX-NOTICE.md','Render-3D.cmd','render.mjs','fx_bake.py','fx_worker.py',
      'fx-manifest.json','fx-plan.mjs','fx-runtime.mjs','genesis.lock','infinigen.lock','mv-plan.mjs',
      'scene_geometry.py','scene-assets.mjs','scene-plan.mjs','three_audit.py','three_stage.py',
      'three-job.mjs','three-plan.mjs','assets/fx-physics.br','assets/fx-view.br',
      'assets/LICENSE-fx.txt','assets/LICENSE-three.txt','assets/three-view.mjs'].map(name=>'Render-3D/'+name)
];
export function allowedFile(relative) {
  if(effectFiles.includes(relative))return true;
  if(/(^|\/)(\.git|node_modules|output|data|dist)(\/|$)/.test(relative))return false;
  if(/(^|\/)(\.env[^/]*|\.npmrc|job\.json|production\.json|active-project\.json|video-receipt\.json|credentials[^/]*|auth\.json)$/.test(relative))return false;
  if(relative==='public/narrated-video-maker-walkthrough-v2.0.1.ja.vtt')return true;
  if(['docs/assets/demo-site-button.png','docs/assets/demo-site-button.svg','docs/assets/local-download-banner.png','docs/assets/manual-pdf-banner.png'].includes(relative))return true;
  if(/^scripts\/hyperframes-runtime\/package(-lock)?\.json$/.test(relative))return true;
  return /^(package(-lock)?\.json|\.gitignore|\.gitattributes|start_narration_studio\.bat|launch\.mjs|LICENSE|index\.html|public\/LICENSE\.txt|README\.md|THIRD_PARTY_NOTICES\.md|scripts\/(bootstrap\.ps1|[^/]+\.mjs|recording-runtime\/package(-lock)?\.json)|tests\/[^/]+\.test\.mjs|docs\/(narration-(?:(?:api|openai)-)?guide\.pdf|manuals\/(?:build_api_guide\.py|update_operation_guide\.py|api_guide_content\.json|README\.md)|deploy\.md|publication\.md|note-draft\.md|licenses\/(?:previous-notices\.md|furu-application-terms-2026-10-08\.txt)|releases\/v\d+\.\d+\.\d+\.md|screenshots\/[A-Za-z0-9_-]+(?:\.\d+){0,2}\.(png|jpg|jpeg|webp))|runtime\/stage\.py|runtime\/[^/]+\.(mjs|tsx)|runtime\/tests\/[^/]+\.test\.mjs|runtime\/ui\/(app\.mjs|cinema-panel\.mjs|ffmpeg-skill\.mjs|promo-tools\.mjs|index\.html|style\.css|mcp-guide\.html)|mcp\/(server\.mjs|skill-archive\.mjs|skills\/narrated-video-production\/(SKILL\.md|agents\/openai\.yaml|3D\.md|shared_3d\.py|tools\.json))|runtime\/vendor\/[A-Za-z0-9_.\/-]+)$/.test(relative);
}
export function validateDependencyAudit(result) {
  const counts=result?.metadata?.vulnerabilities;
  if(result?.error||!counts||!result.vulnerabilities||typeof result.vulnerabilities!=='object'||Array.isArray(result.vulnerabilities))throw new Error('DEPENDENCY_AUDIT_UNAVAILABLE');
  for(const key of ['info','low','moderate','high','critical','total'])if(!Number.isInteger(counts[key])||counts[key]<0)throw new Error('DEPENDENCY_AUDIT_INVALID');
  if(Object.values(counts).some(value=>value!==0)||Object.keys(result.vulnerabilities).length)throw new Error('DEPENDENCY_AUDIT_VULNERABILITIES');
  return counts;
}
export async function audit(root,{tracked=false}={}) {
  let count=0,samples=0;const sampleIds=new Set();
  const hasGit=await stat(path.join(root,'.git')).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  if(hasGit) {
    const files=execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).split('\0').filter(Boolean);
    for(const file of files)if(!allowedFile(file))throw new Error('TRACKED_RELEASE_FILE_REJECTED: '+file);
  }
  async function walk(dir,prefix='') {
    for(const entry of await readdir(dir,{withFileTypes:true})) {
      if(!prefix&&['.git','node_modules','output','data','dist'].includes(entry.name))continue;
      if(!prefix&&entry.name==='HANDOFF.md')continue;
      const rel=prefix+entry.name;
      if(entry.isSymbolicLink())throw new Error('RELEASE_SYMLINK_REJECTED');
      if(entry.isDirectory()){await walk(path.join(dir,entry.name),rel+'/');continue;}
      if(!allowedFile(rel))throw new Error('RELEASE_FILE_REJECTED: '+rel);
      if(['docs/narration-guide.pdf','docs/narration-api-guide.pdf','docs/narration-openai-guide.pdf'].includes(rel)){
        const pdf=await readFile(path.join(root,rel));
        if(pdf.subarray(0,5).toString()!=='%PDF-'||!pdf.subarray(-1024).toString().includes('%%EOF'))throw new Error('DOCUMENTATION_PDF_INVALID');
      }
      if(rel.startsWith('docs/screenshots/')||['docs/assets/demo-site-button.png','docs/assets/local-download-banner.png','docs/assets/manual-pdf-banner.png'].includes(rel)){
        try{validateAsset(entry.name,await readFile(path.join(root,rel)));}
        catch{throw new Error('DOCUMENTATION_IMAGE_INVALID: '+rel);}
      }
      if(/\.(json|mjs|py|tsx|md|html|css|bat|cmd|ps1|svg|vtt|lock|txt)$/.test(rel)) {
        const text=await readFile(path.join(root,rel),'utf8');
        if(/AIza[\w-]{35}|sk-(?:proj-)?[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{30,}/.test(text))throw new Error('RELEASE_SECRET_REJECTED');
        if(rel.startsWith('runtime/vendor/voice-samples/')&&rel.endsWith('.json')) {
          const sample=JSON.parse(text);
          if(!/^[a-f0-9]{64}\.wav$/.test(sample.file)||sample.source!=='Gemini TTS')throw new Error('INVALID_BUNDLED_SAMPLE');
          const wave=await readFile(path.join(root,'runtime/vendor/voice-samples',sample.file));
          wavInfo(wave);
          if(sample.id!==previewFingerprint(sample.settings)||rel!==`runtime/vendor/voice-samples/${sample.id}.json`)throw new Error('INVALID_SAMPLE_FINGERPRINT');
          sampleIds.add(sample.id);
          samples++;
        }
      }
      count++;
    }
  }
  await walk(root);
  if(SAMPLE_SETTINGS.some(config=>!sampleIds.has(previewFingerprint(config))))throw new Error('BUNDLED_180_SAMPLES_REQUIRED');
  for(const required of [...effectFiles,'package.json','package-lock.json','launch.mjs','start_narration_studio.bat','scripts/bootstrap.ps1','scripts/recording-runtime/package.json','scripts/recording-runtime/package-lock.json','scripts/hyperframes-runtime/package.json','scripts/hyperframes-runtime/package-lock.json','README.md','runtime/server.mjs'])await stat(path.join(root,required));
  return {count,samples,presetCoverage:SAMPLE_SETTINGS.length};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
  const result=await audit(root);
  for(const cwd of [root,path.join(root,'scripts','recording-runtime'),path.join(root,'scripts','hyperframes-runtime')]){
    let dependencyResult;
    try {
      const command=process.platform==='win32'?'cmd.exe':'npm';
      const args=process.platform==='win32'?['/d','/s','/c','npm audit --json --ignore-scripts']:['audit','--json','--ignore-scripts'];
      dependencyResult=JSON.parse(execFileSync(command,args,{cwd,encoding:'utf8',windowsHide:true,timeout:180000,stdio:['ignore','pipe','pipe']}));
    }catch{throw new Error('DEPENDENCY_AUDIT_FAILED');}
    validateDependencyAudit(dependencyResult);
  }
  console.log('STANDALONE_DEPENDENCY_AUDIT_OK total=0');
  console.log('STANDALONE_RELEASE_PREFLIGHT_OK '+JSON.stringify(result));
}
