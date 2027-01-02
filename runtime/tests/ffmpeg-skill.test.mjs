import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {createHash, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, readFile, rm, copyFile} from 'node:fs/promises';
import {NarrationSession} from '../core.mjs';
import {ProductionInputs} from '../production.mjs';
import {startServer} from '../server.mjs';
import {
  resolveBundledFfmpegDir,
  validateSkillOutputPath,
  outputDownloadName,
} from '../ffmpeg-skill-host.mjs';
import {initFfmpegSkill} from '../ui/ffmpeg-skill.mjs';
import {options, installFfmpegSkillRuntime} from '../../launch.mjs';
import {allowedFile} from '../../scripts/preflight.mjs';

const VALID_MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypisom'),
  Buffer.from([0x00, 0x00, 0x02, 0x00]),
  Buffer.from('isomiso2mp41'),
  Buffer.from('fixture-mp4-payload-bytes'),
]);

async function seedExportedVideo(outputDir, session, production) {
  const videoDir = path.join(outputDir, 'video');
  await mkdir(videoDir, {recursive: true});
  const sha256 = createHash('sha256').update(VALID_MP4).digest('hex');
  const file = sha256 + '.mp4';
  const mp4Path = path.join(videoDir, file);
  await writeFile(mp4Path, VALID_MP4);
  const record = {
    running: false,
    stage: 'complete',
    progress: 1,
    error: null,
    result: {
      revision: session.revision(),
      inputsHash: production.finalInputsHash(),
      reviewState: 'confirmed',
      file,
      filename: '動画-テスト-12345678.mp4',
      savedPath: path.join(outputDir, 'downloads', '動画-テスト-12345678.mp4'),
      bytes: VALID_MP4.length,
      sha256,
      completedAt: new Date().toISOString(),
    },
  };
  await writeFile(path.join(outputDir, 'video-render.json'), JSON.stringify(record, null, 2));
  return {file, mp4Path, sha256};
}

async function seedExportedPromo(outputDir) {
  const promoDir = path.join(outputDir, 'promo');
  const videoDir = path.join(promoDir, 'video');
  await mkdir(videoDir, {recursive: true});
  const bytes = Buffer.concat([VALID_MP4, Buffer.from('-promo')]);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const file = sha256 + '.mp4';
  const mp4Path = path.join(videoDir, file);
  await writeFile(mp4Path, bytes);
  const record = {
    running: false,
    stage: 'complete',
    progress: 1,
    error: null,
    result: {
      revision: 'promo-rev-1',
      file,
      filename: '紹介動画-テスト.mp4',
      savedPath: path.join(outputDir, 'downloads', '紹介動画-テスト.mp4'),
      bytes: bytes.length,
      sha256,
      completedAt: new Date().toISOString(),
    },
  };
  await writeFile(path.join(promoDir, 'video-render.json'), JSON.stringify(record, null, 2));
  return {file, mp4Path};
}

async function seedExportedCinema(outputDir) {
  const id = randomUUID();
  const cinemaDir = path.join(outputDir, 'cinema');
  const runDir = path.join(cinemaDir, id);
  await mkdir(runDir, {recursive: true});
  const bytes = Buffer.concat([VALID_MP4, Buffer.from('-cinema')]);
  const mp4Path = path.join(runDir, 'movie.mp4');
  await writeFile(mp4Path, bytes);
  const project = {
    plan: {
      title: 'テスト映像',
      brief: '',
      options: {
        mode: 'standard',
        model: 'gpt-6.3-astra',
        quality: 'full',
        speechModel: 'gemini-3.8-flash-tts',
        voice: 'Kore',
        instructions: '自然な日本語。',
        bgm: false,
        musicSource: 'ace-flash-hq',
        musicAsset: '',
        volume: 36,
        sfx: false,
        style: 'auto',
        intensity: 85,
        typography: 'auto',
        saveBlend: false,
        camera: 'auto',
        optics: 43,
        particles: 5200,
        impact: false,
        physics: false,
        review: false,
      },
      cuts: [
        {caption: 'テスト映像', speech: 'てすとえいぞう。', headline: '', scene: 'auto', mode: 'inherit', asset: '', note: ''},
        {caption: '本編です。', speech: 'ほんぺんです。', headline: '', scene: 'auto', mode: 'inherit', asset: '', note: ''},
      ],
    },
    result: {
      id,
      width: 1920,
      height: 1080,
      frames: 90,
      duration: 3,
      blends: [],
      mode: 'standard',
      preview: false,
      model: null,
      speech: 'gemini-3.8-flash-tts',
      voice: 'Kore',
      bgm: false,
      music: null,
      sfx: false,
      signature: 'fixture-sig',
    },
  };
  await writeFile(path.join(cinemaDir, 'project.json'), JSON.stringify(project, null, 2));
  return {id, mp4Path};
}

test('resolveBundledFfmpegDir prefers HyperFrames FFmpeg and falls back to Remotion compositor', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ffskill-ffmpeg-dir-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const remotionDir = path.join(
    root,
    'node_modules',
    '@remotion',
    process.platform === 'win32' ? 'compositor-win32-x64-msvc' : 'compositor-linux-x64-gnu',
  );
  await mkdir(remotionDir, {recursive: true});
  await writeFile(path.join(remotionDir, exe), 'stub');

  const hfDir = path.join(root, 'hf-bin');
  await mkdir(hfDir, {recursive: true});
  await writeFile(path.join(hfDir, exe), 'stub');

  assert.equal(
    await resolveBundledFfmpegDir({
      rendererRoot: root,
      hyperframes: {ffmpeg: path.join(hfDir, exe)},
      hyperframesLookup: async () => null,
    }),
    hfDir,
  );
  assert.equal(
    await resolveBundledFfmpegDir({
      rendererRoot: root,
      hyperframes: null,
      hyperframesLookup: async () => null,
    }),
    remotionDir,
  );
  assert.equal(
    await resolveBundledFfmpegDir({
      rendererRoot: path.join(root, 'missing'),
      hyperframes: null,
      hyperframesLookup: async () => null,
    }),
    undefined,
  );
});

test('validateSkillOutputPath enforces project containment, copy preservation and MP4 signature', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ffskill-output-path-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const projectRoot = path.join(root, 'project');
  const videoDir = path.join(projectRoot, 'video');
  await mkdir(videoDir, {recursive: true});
  const inputPath = path.join(videoDir, 'input.mp4');
  const validCopy = path.join(videoDir, 'input-normalized.mp4');
  const nonMp4 = path.join(videoDir, 'fake.mp4');
  const outside = path.join(root, 'outside.mp4');
  await writeFile(inputPath, VALID_MP4);
  await writeFile(validCopy, Buffer.concat([VALID_MP4, Buffer.from('-copy')]));
  await writeFile(nonMp4, 'not-an-mp4-container');
  await writeFile(outside, VALID_MP4);

  const verified = await validateSkillOutputPath({outputPath: validCopy, inputPath, projectRoot});
  assert.equal(verified.bytes, VALID_MP4.length + 5);

  for (const bad of [
    'relative.mp4',
    path.join(videoDir, 'output.txt'),
    inputPath,
    nonMp4,
    outside,
    path.join(videoDir, 'missing.mp4'),
  ]) {
    await assert.rejects(
      validateSkillOutputPath({outputPath: bad, inputPath, projectRoot}),
      /FFMPEG_SKILL_OUTPUT_INVALID/,
    );
  }
  assert.equal(outputDownloadName('動画-デモ:テスト.mp4', 'normalize'), '動画-デモ テスト-normalized.mp4');
  assert.equal(outputDownloadName('紹介.mp4', 'vertical'), '紹介-vertical.mp4');
});

test('server exposes explicit install, 3 operations on exported MP4s, safe output streaming and blocks auto-DL or boundary bypasses', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ffskill-server-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const rendererRoot = path.join(root, 'renderer');
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const bundledDir = path.join(
    rendererRoot,
    'node_modules',
    '@remotion',
    process.platform === 'win32' ? 'compositor-win32-x64-msvc' : 'compositor-linux-x64-gnu',
  );
  await mkdir(bundledDir, {recursive: true});
  await writeFile(path.join(bundledDir, exe), 'stub');

  const outDir = path.join(root, 'studio');
  await mkdir(outDir, {recursive: true});
  const session = await NarrationSession.open({outputDir: outDir});
  await session.appendRow({id: 'row-1', caption: 'テストです。', speech: 'てすとです。'});
  const production = await ProductionInputs.open(outDir);
  const videoSeed = await seedExportedVideo(outDir, session, production);
  const promoSeed = await seedExportedPromo(outDir);
  const cinemaSeed = await seedExportedCinema(outDir);

  let installed = false;
  let installCalls = 0;
  const runCalls = [];
  let forceBadOutput = false;
  const mockSkill = {
    async skillStatus() {
      return {installed, version: '5.6.7', supported: true};
    },
    async installSkill() {
      installCalls++;
      installed = true;
      return {installed: true, version: '5.6.7', supported: true};
    },
    async runSkill(inputAbsoluteMp4, action, opts = {}) {
      runCalls.push({inputAbsoluteMp4, action, opts});
      if (action === 'check') {
        return {
          summary: '音量 -15.8 LUFS / H.264 + AAC / 同期長一致',
          report: {loudnessI: -15.8, videoCodec: 'h264', audioCodec: 'aac', syncDeltaMs: 4},
        };
      }
      if (forceBadOutput) {
        const escaped = path.join(root, 'escaped.mp4');
        await writeFile(escaped, VALID_MP4);
        return {summary: 'bad output', output: escaped};
      }
      const outPath = inputAbsoluteMp4.replace(/\.mp4$/i, '-' + action + '.mp4');
      await writeFile(outPath, Buffer.concat([VALID_MP4, Buffer.from('-' + action)]));
      return {
        summary: action === 'normalize' ? '音量調整コピーを作成しました (-16 LUFS)' : '9:16余白付きコピーを作成しました (1080x1920)',
        output: outPath,
        report: {action, input: path.basename(inputAbsoluteMp4)},
      };
    },
  };

  const service = await startServer({
    session,
    port: 0,
    videoRendererRoot: rendererRoot,
    hyperframes: null,
    ffmpegSkill: mockSkill,
  });
  t.after(() => service.close());

  const {token} = await (await fetch(service.url + '/api/bootstrap')).json();
  const status0 = await (await fetch(service.url + '/api/status')).json();
  const headers = {
    'Content-Type': 'application/json',
    'X-Narration-Token': token,
    Origin: service.url,
  };

  // Status check must never auto-install.
  const skill0 = await (await fetch(service.url + '/api/ffmpeg-skill/status')).json();
  assert.deepEqual(skill0, {installed: false, version: '5.6.7', supported: true, available: true, busy: false});
  assert.equal(installCalls, 0);

  // Run before install fails cleanly without auto-installing.
  const runBefore = await fetch(service.url + '/api/ffmpeg-skill/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({projectId: status0.projectId, target: 'video', action: 'check', file: videoSeed.file}),
  });
  assert.equal(runBefore.status, 409);
  assert.equal((await runBefore.json()).error, 'FFMPEG_SKILL_NOT_INSTALLED');
  assert.equal(installCalls, 0);

  // Security boundaries on install: CSRF, Origin, consent, projectId.
  const noOrigin = await fetch(service.url + '/api/ffmpeg-skill/install', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Narration-Token': token},
    body: JSON.stringify({projectId: status0.projectId, consent: true}),
  });
  assert.equal(noOrigin.status, 403);
  assert.equal((await noOrigin.json()).error, 'FFMPEG_SKILL_BROWSER_ONLY');

  const foreignOrigin = await fetch(service.url + '/api/ffmpeg-skill/install', {
    method: 'POST',
    headers: {...headers, Origin: 'https://evil.invalid'},
    body: JSON.stringify({projectId: status0.projectId, consent: true}),
  });
  assert.equal(foreignOrigin.status, 403);
  assert.equal((await foreignOrigin.json()).error, 'FOREIGN_ORIGIN');

  const noCsrf = await fetch(service.url + '/api/ffmpeg-skill/install', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: service.url},
    body: JSON.stringify({projectId: status0.projectId, consent: true}),
  });
  assert.equal(noCsrf.status, 403);
  assert.equal((await noCsrf.json()).error, 'CSRF_TOKEN_REQUIRED');

  const noConsent = await fetch(service.url + '/api/ffmpeg-skill/install', {
    method: 'POST',
    headers,
    body: JSON.stringify({projectId: status0.projectId, consent: false}),
  });
  assert.equal(noConsent.status, 409);
  assert.equal((await noConsent.json()).error, 'FFMPEG_SKILL_INSTALL_CONSENT_REQUIRED');

  // Explicit install succeeds.
  const installRes = await fetch(service.url + '/api/ffmpeg-skill/install', {
    method: 'POST',
    headers,
    body: JSON.stringify({projectId: status0.projectId, consent: true}),
  });
  assert.equal(installRes.status, 200);
  assert.deepEqual(await installRes.json(), {installed: true, version: '5.6.7', supported: true, available: true, busy: false});
  assert.equal(installCalls, 1);

  // Reject invalid action / target.
  const badAction = await fetch(service.url + '/api/ffmpeg-skill/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({projectId: status0.projectId, target: 'video', action: 'delete'}),
  });
  assert.equal(badAction.status, 409);
  assert.equal((await badAction.json()).error, 'INVALID_FFMPEG_SKILL_ACTION');

  const badTarget = await fetch(service.url + '/api/ffmpeg-skill/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({projectId: status0.projectId, target: '../etc/passwd', action: 'check'}),
  });
  assert.equal(badTarget.status, 409);
  assert.equal((await badTarget.json()).error, 'INVALID_FFMPEG_SKILL_TARGET');

  // 1) check on main video (passes bundled ffmpegDir fallback!)
  const checkRes = await fetch(service.url + '/api/ffmpeg-skill/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({projectId: status0.projectId, target: 'video', action: 'check', file: videoSeed.file}),
  });
  assert.equal(checkRes.status, 200);
  const checkBody = await checkRes.json();
  assert.equal(checkBody.action, 'check');
  assert.match(checkBody.summary, /LUFS/);
  assert.equal(checkBody.report.videoCodec, 'h264');
  assert.equal(checkBody.output, undefined);
  assert.ok(runCalls[0].opts.ffmpegDir, 'expected fallback ffmpegDir option');

  // Lock before asynchronous capability checks. Abort the active request and release the lock.
  const gate=Promise.withResolvers(), entered=Promise.withResolvers();
  const originalStatus=mockSkill.skillStatus;
  mockSkill.skillStatus=async()=>{entered.resolve();await gate.promise;return originalStatus()};
  const post=(route,body)=>fetch(service.url+'/api/'+route,{method:'POST',headers,body:JSON.stringify({projectId:status0.projectId,...body})});
  const pending=post('ffmpeg-skill/run',{target:'video',action:'check'});
  await entered.promise;
  try{
    for(const [route,body] of [['ffmpeg-skill/install',{consent:true}],['ffmpeg-skill/run',{target:'video',action:'check'}],['draft',{}]]){
      const conflict=await post(route,body);
      assert.equal((await conflict.json()).error,'BUSY');
    }
    await post('cancel',{});
  }finally{gate.resolve();mockSkill.skillStatus=originalStatus}
  assert.equal((await (await pending).json()).error,'CANCELED');

  // 2) normalize on promo video -> streams, range 206, download header, original preserved
  const normRes = await fetch(service.url + '/api/ffmpeg-skill/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({projectId: status0.projectId, target: 'promo', action: 'normalize', file: promoSeed.file}),
  });
  assert.equal(normRes.status, 200);
  const normBody = await normRes.json();
  assert.equal(normBody.target, 'promo');
  assert.match(normBody.output.url, /^\/api\/ffmpeg-skill-output\?id=[a-f0-9-]{36}$/);
  assert.match(normBody.output.filename, /-normalized\.mp4$/);

  const openRes = await fetch(service.url + normBody.output.url);
  assert.equal(openRes.status, 200);
  assert.equal(openRes.headers.get('content-type'), 'video/mp4');
  assert.equal(openRes.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await openRes.arrayBuffer()), Buffer.concat([VALID_MP4, Buffer.from('-normalize')]));

  const rangeRes = await fetch(service.url + normBody.output.url, {headers: {Range: 'bytes=0-11'}});
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get('content-range'), `bytes 0-11/${VALID_MP4.length + 10}`);
  assert.equal((await rangeRes.arrayBuffer()).byteLength, 12);

  const dlRes = await fetch(service.url + normBody.output.downloadUrl);
  assert.equal(dlRes.status, 200);
  assert.match(dlRes.headers.get('content-disposition'), /^attachment;/);

  const foreignOut = await fetch(service.url + normBody.output.url, {headers: {Origin: 'https://evil.invalid'}});
  assert.equal(foreignOut.status, 403);

  // 3) vertical on cinema video
  const vertRes = await fetch(service.url + '/api/ffmpeg-skill/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({projectId: status0.projectId, target: 'cinema', action: 'vertical', id: cinemaSeed.id}),
  });
  assert.equal(vertRes.status, 200);
  const vertBody = await vertRes.json();
  assert.equal(vertBody.target, 'cinema');
  assert.match(vertBody.output.filename, /-vertical\.mp4$/);
  // Original exported MP4s remain untouched.
  assert.deepEqual(await readFile(videoSeed.mp4Path), VALID_MP4);
  assert.deepEqual(await readFile(cinemaSeed.mp4Path), Buffer.concat([VALID_MP4, Buffer.from('-cinema')]));

  // Reject output path escaping session.outputDir.
  forceBadOutput = true;
  const escapedRes = await fetch(service.url + '/api/ffmpeg-skill/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({projectId: status0.projectId, target: 'video', action: 'normalize', file: videoSeed.file}),
  });
  assert.equal(escapedRes.status, 409);
  assert.equal((await escapedRes.json()).error, 'FFMPEG_SKILL_OUTPUT_INVALID');
  forceBadOutput = false;

  // Switching project invalidates previous project's output links.
  const clearRes = await fetch(service.url + '/api/new-project', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sessionId: status0.sessionId,
      revision: status0.revision,
      discardPrevious: true,
    }),
  });
  assert.equal(clearRes.status, 200);
  const oldOutputAfterSwitch = await fetch(service.url + normBody.output.url);
  assert.equal(oldOutputAfterSwitch.status, 404);
});

test('launch options and Windows bootstrap support explicit ffmpeg-skill install without auto-downloading', async t => {
  assert.equal(Boolean(options([]).installFfmpegSkill), false);
  assert.equal(Boolean(options(['--no-browser', '--resume']).installFfmpegSkill), false);
  assert.equal(options(['--install-ffmpeg-skill']).installFfmpegSkill, true);
  assert.equal(options(['--install-ffmpeg-skill', '--setup-only']).installFfmpegSkill, true);

  const root = await mkdtemp(path.join(os.tmpdir(), 'ffskill-launch-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await assert.rejects(installFfmpegSkillRuntime({root}), /FFMPEG_SKILL_UNAVAILABLE/);

  await mkdir(path.join(root, 'runtime'), {recursive: true});
  const fakeScript = path.join(root, 'runtime', 'ffmpeg-skill.mjs');
  await writeFile(fakeScript, 'console.log("FFSKILL_CLI_INSTALL_OK:" + process.argv.slice(2).join(","));\n');

  const invoked = [];
  await installFfmpegSkillRuntime({
    root,
    run: async (script, args, cwd) => { invoked.push({script, args, cwd}); },
  });
  assert.deepEqual(invoked, [{script: fakeScript, args: ['install'], cwd: root}]);

  if (process.platform === 'win32') {
    await mkdir(path.join(root, 'scripts'), {recursive: true});
    await copyFile(new URL('../../scripts/bootstrap.ps1', import.meta.url), path.join(root, 'scripts', 'bootstrap.ps1'));
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts', 'bootstrap.ps1'), '-InstallFfmpegSkill'],
      {encoding: 'utf8', cwd: root},
    );
    assert.match(out, /FFSKILL_CLI_INSTALL_OK:install/);
  }
});

test('UI controller handles status, explicit install, 3 operations, open/download links and project switch cleanup', async () => {
  class StubElement {
    constructor(tag, id) {
      this.tagName = tag;
      this.id = id || '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.value = '';
      this.textContent = '';
      this.src = '';
      this.href = '';
      this.download = '';
      this.children = [];
      this.listeners = new Map();
      this.classes = new Set();
      this.classList = {
        add: c => this.classes.add(c),
        remove: c => this.classes.delete(c),
        toggle: (c, f) => (f === undefined ? (this.classes.has(c) ? this.classes.delete(c) : this.classes.add(c)) : f ? this.classes.add(c) : this.classes.delete(c)),
      };
    }
    setAttribute(k, v) { this[k] = v; }
    removeAttribute(k) { this[k] = ''; }
    replaceChildren(...nodes) { this.children = nodes; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    async emit(type) {
      for (const fn of this.listeners.get(type) || []) await fn({preventDefault() {}});
    }
    scrollIntoView() { this.scrolled = true; }
    focus() { this.focused = true; }
  }

  const ids = [
    'ffmpeg-skill-panel', 'ffmpeg-skill-badge', 'ffmpeg-skill-status', 'ffmpeg-skill-install',
    'ffmpeg-skill-refresh', 'ffmpeg-skill-target', 'ffmpeg-skill-check', 'ffmpeg-skill-normalize',
    'ffmpeg-skill-vertical', 'ffmpeg-skill-result', 'ffmpeg-skill-summary', 'ffmpeg-skill-report-box',
    'ffmpeg-skill-report', 'ffmpeg-skill-output', 'ffmpeg-skill-player', 'ffmpeg-skill-open',
    'ffmpeg-skill-download', 'ffmpeg-skill-output-path', 'video-ffmpeg-skill', 'promo-ffmpeg-skill',
    'film-ffmpeg-skill',
  ];
  const map = new Map(ids.map(id => [id, new StubElement('div', id)]));
  const $ = id => map.get(id);
  const element = (tag, text, attrs = {}) => {
    const node = new StubElement(tag);
    if (text !== undefined) node.textContent = text;
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };

  let state = {
    projectId: 'proj-1',
    busy: false,
    video: {running: false, result: {file: 'a'.repeat(64) + '.mp4', filename: '動画-サンプル.mp4'}},
    promo: {running: false, result: null},
    cinema: {running: false, result: null},
  };
  const calls = [];
  let installed = false;
  const api = async (route, data) => {
    calls.push({route, data});
    if (route === 'ffmpeg-skill/status') return {installed, version: '5.6.7', supported: true, available: true, busy: false};
    if (route === 'ffmpeg-skill/install') {
      installed = true;
      return {installed: true, version: '5.6.7', supported: true, available: true, busy: false};
    }
    if (route === 'ffmpeg-skill/run') {
      if (data.action === 'check') return {target: data.target, action: 'check', summary: '検査OK', report: {ok: true}};
      return {
        target: data.target,
        action: data.action,
        summary: data.action + ' 完了',
        output: {
          id: '11111111-1111-4111-8111-111111111111',
          url: '/api/ffmpeg-skill-output?id=11111111-1111-4111-8111-111111111111',
          downloadUrl: '/api/ffmpeg-skill-output?id=11111111-1111-4111-8111-111111111111&download=1',
          filename: '動画-サンプル-' + data.action + '.mp4',
          path: 'C:\\Temp\\output.mp4',
        },
      };
    }
    throw new Error('UNEXPECTED_ROUTE');
  };
  const errors = {};
  const guarded = fn => async () => { await fn(); };
  const ctrl = initFfmpegSkill({$, element, api, guarded, readState: () => state, errors});

  ctrl.sync(state);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(calls.map(c => c.route), ['ffmpeg-skill/status']);
  assert.equal($('ffmpeg-skill-badge').textContent, '未導入');
  assert.equal($('ffmpeg-skill-install').hidden, false);
  assert.equal($('ffmpeg-skill-check').disabled, true);

  // Explicit install click.
  await $('ffmpeg-skill-install').emit('click');
  assert.equal(calls.at(-1).route, 'ffmpeg-skill/install');
  assert.deepEqual(calls.at(-1).data, {projectId: 'proj-1', consent: true});
  assert.equal($('ffmpeg-skill-badge').textContent, '導入済み v5.6.7');
  assert.equal($('ffmpeg-skill-install').hidden, true);
  assert.equal($('ffmpeg-skill-check').disabled, false);

  // Quick-jump button from video result opens panel and targets video.
  await $('video-ffmpeg-skill').emit('click');
  assert.equal($('ffmpeg-skill-panel').open, true);
  assert.equal($('ffmpeg-skill-target').value, 'video');

  // Check action.
  await $('ffmpeg-skill-check').emit('click');
  assert.equal($('ffmpeg-skill-result').hidden, false);
  assert.equal($('ffmpeg-skill-summary').textContent, '検査OK');
  assert.equal($('ffmpeg-skill-report-box').hidden, false);
  assert.equal($('ffmpeg-skill-output').hidden, true);

  // Normalize action -> output player, open link, download link populated.
  await $('ffmpeg-skill-normalize').emit('click');
  assert.equal($('ffmpeg-skill-output').hidden, false);
  assert.match($('ffmpeg-skill-player').src, /^\/api\/ffmpeg-skill-output\?id=/);
  assert.equal($('ffmpeg-skill-open').href, $('ffmpeg-skill-player').src);
  assert.match($('ffmpeg-skill-download').href, /&download=1$/);
  assert.match($('ffmpeg-skill-output-path').textContent, /output\.mp4/);

  // Project switch clears previous output UI.
  state = {...state, projectId: 'proj-2', video: {running: false, result: null}};
  ctrl.sync(state);
  assert.equal($('ffmpeg-skill-result').hidden, true);
  assert.equal($('ffmpeg-skill-player').src, '');
});

test('version 2.1.3, docs, skill, notices and preflight allowlist stay aligned', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const [pkg, lock, readme, notes, notices, skill] = await Promise.all([
    readFile(path.join(root, 'package.json'), 'utf8').then(JSON.parse),
    readFile(path.join(root, 'package-lock.json'), 'utf8').then(JSON.parse),
    readFile(path.join(root, 'README.md'), 'utf8'),
    readFile(path.join(root, 'docs/releases/v2.1.3.md'), 'utf8'),
    readFile(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8'),
    readFile(path.join(root, 'mcp/skills/narrated-video-production/SKILL.md'), 'utf8'),
  ]);
  assert.equal(pkg.version, '2.1.3');
  assert.equal(lock.version, '2.1.3');
  assert.equal(lock.packages[''].version, '2.1.3');
  assert.match(readme, /ナレーション動画メーカー v2\.1\.3/);
  assert.match(readme, /docs\/releases\/v2\.1\.3\.md/);
  assert.match(readme, /kajisho5\/ffmpeg-skill/);
  assert.match(notes, /2\.1\.3/);
  assert.match(notes, /[A-Za-z]/);
  assert.match(notes, /[\u3040-\u30ff\u4e00-\u9fff]/);
  assert.match(notices, /## ffmpeg-skill/);
  assert.match(notices, /kajisho5\/ffmpeg-skill/);
  assert.match(skill, /kajisho5\/ffmpeg-skill/);
  for (const rel of [
    'runtime/ffmpeg-skill.mjs',
    'runtime/ffmpeg-skill-host.mjs',
    'runtime/ui/ffmpeg-skill.mjs',
    'runtime/tests/ffmpeg-skill.test.mjs',
    'docs/releases/v2.1.3.md',
  ]) {
    assert.equal(allowedFile(rel), true, rel);
  }
});
