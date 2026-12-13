import {readFile,mkdir,writeFile,cp} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {secureHtml,verifyBuiltSecurity} from './web-security.mjs';
import {makeSkillArchive} from '../mcp/skill-archive.mjs';
export async function buildPublic(root){
 const pkg=JSON.parse(await readFile(new URL('../package.json',root),'utf8'));
 const source=await readFile(new URL('../index.html',root),'utf8');
 const html=secureHtml(source.replaceAll('{{VERSION}}',pkg.version));
 verifyBuiltSecurity(html);
 const skillArchive=await makeSkillArchive(fileURLToPath(new URL('../',root)));
 await mkdir(new URL('../dist/',root),{recursive:true});
 await writeFile(new URL('../dist/index.html',root),html);
 const guideSource=await readFile(new URL('../runtime/ui/mcp-guide.html',root),'utf8');
 const guide=secureHtml(guideSource
  .replace('href="/style.css"','href="mcp-guide-style.css"')
  .replace('href="/narrated-video-production.zip"','href="narrated-video-production.zip"')
  .replace('href="/">制作画面へ戻る','href="./">ダウンロード案内に戻る'));
 await writeFile(new URL('../dist/mcp-guide.html',root),guide);
 await cp(new URL('../runtime/ui/style.css',root),new URL('../dist/mcp-guide-style.css',root));
 await writeFile(new URL('../dist/narrated-video-production.zip',root),skillArchive);
 await cp(new URL('../docs/screenshots/',root),new URL('../dist/screenshots/',root),{recursive:true});
 await cp(new URL('../public/narrated-video-maker-walkthrough-v2.0.1.ja.vtt',root),new URL('../dist/narrated-video-maker-walkthrough-v2.0.1.ja.vtt',root));
 await cp(new URL('../public/LICENSE.txt',root),new URL('../dist/LICENSE.txt',root));
 for(const name of ['narration-guide.pdf','narration-api-guide.pdf','narration-openai-guide.pdf']) await cp(new URL('../docs/'+name,root),new URL('../dist/'+name,root));
 return html;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await buildPublic(import.meta.url);
