# Third-party components

- Remotion 4.0.534: [official license](https://github.com/remotion-dev/remotion/blob/v4.0.534/LICENSE.md). Installed through npm; its original license stays in node_modules. Its license conditions apply independently to the user and organization.
- React / React DOM 19.2.3: MIT. Original licenses accompany the installed packages.
- reveal.js 5.2.1 themes: MIT; bundled `runtime/vendor/reveal-LICENSE.txt` and upstream provenance in `sources.json`.
- Noto Sans JP: SIL Open Font License; bundled `runtime/vendor/NotoSansJP-OFL.txt`.
- 180 Gemini TTS preset samples: previously generated generic Japanese preview narration, model/voice/pitch metadata retained. No personal production narration is bundled. Google API terms apply to future API use.
- Chrome Headless Shell and Remotion FFmpeg are installed by the renderer setup; their original package notices apply.
- Playwright Core 1.65.1 is installed from npm under Apache-2.0, with its original license and notices. Playwright installs the pinned Chromium release under its original third-party notices. The application ZIP contains the dependency manifests.
- Model Context Protocol TypeScript server SDK 2.4.0: Apache-2.0. The installed npm package retains its original license and notices.
- HyperFrames 0.9.83 and GSAP 3.14.2 are optional, installed using the pinned npm lockfile. [HyperFrames license](https://github.com/heygen-com/hyperframes/blob/main/LICENSE) and [GSAP license](https://gsap.com/standard-license/). They retain their installed package notices.
- The optional HyperFrames setup downloads [Gyan's FFmpeg 8.1.2 Windows essentials ZIP](https://github.com/GyanD/codexffmpeg/releases/tag/8.1.2), checks its pinned SHA-256 and retains its original files and license. The existing Remotion renderer has its own FFmpeg.

Browser setup uses the official [Remotion ensureBrowser API](https://www.remotion.dev/docs/renderer/ensure-browser). No other Antigravity application is required to render.

- Node.js 22.23.3 Windows x64 portable distribution: automatically downloaded only when supported Node.js/npm is missing, from https://nodejs.org/dist/v22.23.3/. The official archive SHA-256 is pinned in scripts/bootstrap.ps1 and checked before extraction. Node.js license and notices remain in the installed runtime folder.

## Application code and independent terms

[autoRecording](https://github.com/OrrrGE/autoRecording) supplied the recording workflow idea. This distribution implements local capture and editing with Playwright and Remotion.

The explanatory-scene implementation in runtime/explain-scenes.mjs and runtime/explain-presentation.tsx is original application code under the MIT license in LICENSE. OpenMontage supplied conceptual inspiration only; its source, templates, assets and packages are not copied, imported or bundled in this distribution. The separately installed OpenMontage project carries its own [AGPL-3.0 license](https://github.com/calesthio/OpenMontage/blob/main/LICENSE) and is not required to use this app.

The MIT license for FURU's code does not replace any third-party terms. Remotion 4.0.534 grants free eligibility to individuals, for-profit organizations with up to three employees, nonprofits, and evaluation before commercial use; other entities need a Company License. The exact versioned license above controls; do not infer permission to relicense or resell Remotion from FURU's MIT license. Check the current official license/FAQ for your situation.

図解機能はMITライセンスによるFURUの独自実装です。OpenMontageは演出の考え方の参考であり、コード・テンプレート・素材・パッケージを取り込んでいません。別途導入したOpenMontageのAGPL-3.0と、FURU本体のMITライセンスを混同しないでください。Remotion、React、フォント等の条件と著作権表示はそれぞれ保持します。

## ACE Music v1 Flash

[ACE Music](https://acemusic.ai) is installed separately. Copyright © 2026 TimeDomain, Inc. See [ACE Music v1 Flash Community License Agreement](LICENSE-ACE-Music.txt). The narration adapter uses FURU Animation Studio’s local model location and lock. No model weights or runtime binaries are bundled.

## YuE2

高音質で使うYuE2のモデルには、ACE Musicとは別に[CC BY-NC 4.0（表示・非営利）](https://creativecommons.org/licenses/by-nc/4.0/deed.ja)が適用されます。商用案件では、モデルの利用条件と生成音源を使える範囲をそれぞれ確認してください。

The [YuE2 weights](https://huggingface.co/Comfy-Org/YuE2/blob/8be617d5d24ce2fc5bcc6e8951363d89fe3566f4/README.md) used in high quality mode are licensed under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), separately from ACE Music. For commercial projects, check permission to use the model and rights to the resulting audio separately.

- [m-a-p/YuE2-3B](https://huggingface.co/m-a-p/YuE2-3B) → [Comfy-Org/YuE2](https://huggingface.co/Comfy-Org/YuE2/blob/8be617d5d24ce2fc5bcc6e8951363d89fe3566f4/README.md) · `yue2_3b_bf16.safetensors`
- 高音質のセットアップ時に別途取得します。`Setup-Music.cmd --standard` ではYuE2を取得しません。標準モードにも上記のACE Musicの条件が適用されます。
- High quality setup downloads the checkpoint separately. Standard Flash skips YuE2 and remains subject to the ACE Music terms above.

## 3D renderer / 3D描画

[Components and limitations / 構成と制限](Render-3D/FX-NOTICE.md) · [License texts / 許諾文](Render-3D/assets/LICENSE-fx.txt)

## ffmpeg-skill

- `kajisho5/ffmpeg-skill` 5.6.7: MIT License, Copyright © 2026 kajisho5. Video-editing/takes presets, grading thresholds, and editing conventions adapted from `browser-use/video-use` (MIT License, Copyright © 2026 Browser Use).
- Optional tool. Not downloaded automatically at startup; installed only on explicit user action from the app UI or the launch batch (`start_narration_studio.bat --install-ffmpeg-skill` / `-InstallFfmpegSkill` / `node runtime/ffmpeg-skill.mjs install`). If a compatible FFmpeg/ffprobe is not found on Windows x64, explicit installation also downloads Gyan's FFmpeg 9.1 Windows essentials build (SHA-256 verified) into the per-user folder; bundled studio FFmpeg is passed as fallback when running.
- 任意の書き出し後MP4検査・変換ツールです。通常起動では自動ダウンロードしません。アプリ画面または起動バッチからの明示操作で導入した場合にのみ利用します。
