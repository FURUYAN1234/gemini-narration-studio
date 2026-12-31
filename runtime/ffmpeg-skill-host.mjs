import path from 'node:path';
import {access, open, realpath, stat} from 'node:fs/promises';
import {hyperframesInstallation} from './hyperframes-runtime.mjs';

export const FFMPEG_SKILL_VERSION = '5.6.7';
export const FFMPEG_SKILL_ACTIONS = Object.freeze(['check', 'normalize', 'vertical']);
export const FFMPEG_SKILL_TARGETS = Object.freeze(['video', 'promo', 'cinema']);

let cachedModule;
let cachedAttempted = false;

export async function loadFfmpegSkillModule(injected) {
  if (injected) {
    if (typeof injected.skillStatus !== 'function' || typeof injected.installSkill !== 'function' || typeof injected.runSkill !== 'function') {
      throw new Error('FFMPEG_SKILL_UNAVAILABLE');
    }
    return injected;
  }
  if (cachedAttempted && cachedModule) return cachedModule;
  try {
    const mod = await import('./ffmpeg-skill.mjs');
    if (typeof mod?.skillStatus !== 'function' || typeof mod?.installSkill !== 'function' || typeof mod?.runSkill !== 'function') {
      return null;
    }
    cachedModule = mod;
    cachedAttempted = true;
    return mod;
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND' || error?.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export function normalizeSkillStatus(raw, available = true) {
  return {
    installed: Boolean(raw?.installed),
    version: typeof raw?.version === 'string' && raw.version.trim() ? raw.version.trim().slice(0, 40) : FFMPEG_SKILL_VERSION,
    supported: Boolean(raw?.supported),
    available: Boolean(available),
  };
}

async function hasFfmpegExecutable(dir, platform = process.platform) {
  if (!dir) return false;
  const bin = path.join(dir, platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  try {
    await access(bin);
    return true;
  } catch {
    return false;
  }
}

export async function resolveBundledFfmpegDir({
  rendererRoot,
  hyperframes,
  hyperframesLookup = hyperframesInstallation,
  platform = process.platform,
} = {}) {
  if (hyperframes?.ffmpeg) {
    const dir = path.dirname(hyperframes.ffmpeg);
    if (await hasFfmpegExecutable(dir, platform)) return dir;
  }
  if (typeof hyperframesLookup === 'function') {
    try {
      const env = await hyperframesLookup();
      if (env?.ffmpeg) {
        const dir = path.dirname(env.ffmpeg);
        if (await hasFfmpegExecutable(dir, platform)) return dir;
      }
    } catch {}
  }
  if (rendererRoot) {
    const candidates = platform === 'win32'
      ? [path.join(rendererRoot, 'node_modules', '@remotion', 'compositor-win32-x64-msvc')]
      : [
          path.join(rendererRoot, 'node_modules', '@remotion', 'compositor-linux-x64-gnu'),
          path.join(rendererRoot, 'node_modules', '@remotion', 'compositor-linux-x64-musl'),
          path.join(rendererRoot, 'node_modules', '@remotion', 'compositor-darwin-arm64'),
          path.join(rendererRoot, 'node_modules', '@remotion', 'compositor-darwin-x64'),
        ];
    for (const dir of candidates) {
      if (await hasFfmpegExecutable(dir, platform)) return dir;
    }
  }
  return undefined;
}

export function isPathInside(rootReal, targetReal) {
  const rel = path.relative(rootReal, targetReal);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export async function validateSkillOutputPath({outputPath, inputPath, projectRoot}) {
  if (typeof outputPath !== 'string' || !path.isAbsolute(outputPath) || !/\.mp4$/i.test(outputPath)) {
    throw new Error('FFMPEG_SKILL_OUTPUT_INVALID');
  }
  let outputReal, rootReal, inputReal;
  try {
    [outputReal, rootReal, inputReal] = await Promise.all([
      realpath(outputPath),
      realpath(projectRoot),
      realpath(inputPath),
    ]);
  } catch {
    throw new Error('FFMPEG_SKILL_OUTPUT_INVALID');
  }
  if (outputReal === inputReal || !isPathInside(rootReal, outputReal)) {
    throw new Error('FFMPEG_SKILL_OUTPUT_INVALID');
  }
  const info = await stat(outputReal).catch(() => null);
  if (!info?.isFile() || info.size < 12) {
    throw new Error('FFMPEG_SKILL_OUTPUT_INVALID');
  }
  const header = Buffer.alloc(12);
  const fh = await open(outputReal, 'r');
  try {
    const {bytesRead} = await fh.read(header, 0, 12, 0);
    if (bytesRead < 12 || header.toString('ascii', 4, 8) !== 'ftyp') {
      throw new Error('FFMPEG_SKILL_OUTPUT_INVALID');
    }
  } finally {
    await fh.close();
  }
  return {path: outputReal, bytes: info.size};
}

export function outputDownloadName(baseFilename, action) {
  const suffix = action === 'normalize' ? '-normalized.mp4' : action === 'vertical' ? '-vertical.mp4' : '-processed.mp4';
  const cleaned = String(baseFilename || 'Narration-Video.mp4')
    .replace(/\.mp4$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 80) || 'Narration-Video';
  return cleaned + suffix;
}
