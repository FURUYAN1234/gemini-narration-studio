# ナレーション動画メーカー用　3D素材作成

Render-3D.cmd を開き、場面・秒数・背景・パターンを入力します。自動選択のまま進むか、一覧から効果の英語名をカンマ区切りで選びます。表示された data 内の試写フォルダーで3枚の構図を確認し、Y で確定します。output 内にできる無音のフルHD 24fps MP4 をナレーション動画メーカーの素材として追加し、映像スタジオのカットに指定します。

アニメーションスタジオの起動・インストールは不要です。専用コードと描画パックを同梱。Windows Node.js 22 以降、Edge または Chrome、WSL Ubuntu の Python 3・FFmpeg を使用。基本演出は同梱ファイルから復元します。Genesis と Infinigen は専用の ~/.local/share/furu-narration-studio/fx-lab を使用します。

- 雨・発光・水面の例は「夜の駅、雨に濡れた水面を照らす魔法の光。ゆっくり旋回」
- 森とドミノの例は「木立、ドミノが次々と倒れる、朝の光芒」
- 演出IDは rain, sparks, fire, smoke, magic, glow, shards, water, ease, genesis, infinigen です。
- 導入状態は Render-3D.cmd status で確認できます。必要なときだけ Render-3D.cmd install genesis または Render-3D.cmd install infinigen を実行します。初回は数GBの通信と各6GiB以上の空きが必要です。

Codexでもこのフォルダーから node render.mjs preview "雨、発光、波、魔法" 5 nightPlatform 0 で試写し、0.jpg〜2.jpgを確認して node render.mjs render 試写ID で書き出せます。

ライセンスと配布審査の注意は FX-NOTICE.md を参照してください。そこに記載したStudio側の画面・バッチの操作は、ここでは上記コマンドに置き換わります。