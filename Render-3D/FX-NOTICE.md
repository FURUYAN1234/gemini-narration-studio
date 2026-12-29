# 3D演出パックの構成と注意点 / 3D FX

基本パックは同梱し、外部エンジンの取得は任意です。

|機能|実装と利用範囲|条件と扱い|
|---|---|---|
|雨、火花、炎、煙、魔法|[three.quarks](https://github.com/Alchemist0823/three.quarks) と quarks.core 0.18.0|MIT。著作権表示・許諾文を保持|
|発光|[postprocessing](https://github.com/pmndrs/postprocessing) 6.39.6|Zlib。原著者と改変の区別、ソースの通知を保持|
|落下・衝突する破片|[Rapier](https://github.com/dimforge/rapier) の @dimforge/rapier3d-compat 0.21.0|Apache-2.0。ライセンスと必要な通知を保持|
|波・屈折|Studio 独自 GLSL で波面の法線と屈折方向を計算|[LYGIA](https://github.com/patriciogonzalezvivo/lygia) は商用継続利用と再配布の条件を考慮し、コード・素材を使用しない|
|カメラの緩急|Studio 独自の5次補間。直線指定とカットを保持|[GSAP](https://github.com/greensock/GSAP) の独自条件で編集ソフトへの組込み・再配布を一律に許可と判断せず、使用しない|
|13枚のドミノ|[Genesis World](https://github.com/Genesis-Embodied-AI/genesis-world) 1.7.0、CPU、毎秒120ステップ|Apache-2.0。任意の外部環境。24 fps・6秒分を計算し、その後は最後の姿勢を保持|
|森林|[Infinigen](https://github.com/princeton-vl/infinigen) 1.27.0 の松の骨格をもとに立体化|BSD-3-Clause。外部の Blender Python (bpy 4.2 系、GPL) 側で計算し、数値を受け渡す|

描画には [Three.js](https://github.com/mrdoob/three.js) 0.187.0 (MIT) を使用。基本パックは圧縮・バンドルした配布物で、ライセンス原文は [assets/LICENSE-fx.txt](assets/LICENSE-fx.txt) に収録。Studio 独自の演出処理はソースに明示。各外部環境とその依存物・実行ファイル・キャッシュは同梱しない。許諾条件は依存物ごとに異なる。外部の実行環境や改変版の再配布、第三者の音楽・画像・3Dモデルの使用はそれぞれ権利を確認すること。

## セキュリティ確認と制限

- 2026-12-29 の検証時に基本パックの固定構成で npm audit は検出0件。インストールスクリプトは無効。Mekiki は three.quarks の OpenSSF Scorecard 3.2、postprocessing と Rapier の評価データ不足等で要レビュー。Rapier は npm が示す現行の上流を使用。別リポジトリ rapier.js の候補は不採用。
- 実行時にブラウザへ渡す前にサイズと SHA-256 を照合。オフライン修復でも照合する。配布元の真正性は別途確認が必要。外部エンジンは明示的な追加時にだけ取得。Ubuntu x86-64、uv 0.14.0、Python 3.12 / 3.11、ハッシュ付きロック、ビルド禁止。Pythonの環境・キャッシュと一時HOMEを分離。権限を遮断するサンドボックスではない。
- Genesis のロックは78件中62件、Infinigen は62件中41件が要確認。失敗判定はともに0件。評価情報不足・脆弱性情報未取得を安全判定に含めない。特に [Pillow ImageMath](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9) を再確認する。計算処理は固定の演出と整数0〜7に限定し、画像や式、任意ファイル、プロジェクトの文章を外部ワーカーに渡さない。Blenderの追加アドオン取得も抑止。
- Infinigen 1.27.0 が要求する bpy 4.2.0 は、PyPI の Linux 用配布名が cp311 で、内部の WHEEL 表記が cp39 のため uv pip check が警告します。Python 3.11 x86-64 と bpy 4.2.0 を起動時に照合し、森林の計算結果を検査します。他の環境での利用は対象外です。
- Pillow 13.0.0 の ImageMath に関する注意は上記リンクを参照してください。専用ワーカー内で ImageMath の読み込みを禁止します。一般の画像処理にはこの環境を使わないでください。

## Build & review

The offline bundle includes Three.js, three.quarks, quarks.core, postprocessing and Rapier. The wave shader and camera interpolation are original. The optional Genesis and Infinigen workers are installed separately and exchange numeric data. External workers run locally on supported Linux installations only. Keep license texts with the bundle.

From the clean source root, use `npm ci --prefix fx-build --ignore-scripts`, `npm audit --prefix fx-build`, then `node build-fx.mjs fx-build/node_modules`. Review changes to the manifest, assets and notices together. Run `node --test test-fx.mjs` and the full regression suite. Do not redistribute local data, caches or external environments.
