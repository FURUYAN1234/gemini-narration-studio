import {copyFile} from 'node:fs/promises';
import path from 'node:path';

// The renderer bundles an isolated project. Include transitive local imports.
export async function stagePresentation(work){
  for(const name of ['presentation.tsx','explain-presentation.tsx','explain-scenes.mjs','motion-presentation.tsx','promo-presentation.tsx','motion.mjs','music.mjs','font-loader.mjs','subtitles.mjs','base64.mjs']){
    await copyFile(new URL(name,import.meta.url),path.join(work,name));
  }
}
