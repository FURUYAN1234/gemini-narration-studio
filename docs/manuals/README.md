# PDF source / PDF原稿

`api_guide_content.json` is the editable source; `build_api_guide.py` renders A4 Japanese PDFs (`narration-api-guide.pdf` and `narration-openai-guide.pdf`), page PNGs and bounds/link checks. / JSON原稿からAPI設定ガイドとOpenAI制作マニュアルの日本語A4 PDF、全ページPNG、境界・リンク検査記録を生成します。

Use the existing cached Python environment with reportlab, Pillow, pypdf, pypdfium2 and pdfplumber; Japanese fonts are BIZ-UDGothicR/B on Windows. Set `APP_MANUAL_OUTPUT` to a private WSL work directory before running. / 既存のPython環境とWindowsのBIZ UDゴシックを使用。`APP_MANUAL_OUTPUT`にはWSLの作業領域を指定してください。

After inspecting every rendered page, copy only the final PDFs into `docs/`. Keep PNGs and QA receipts in the private work directory. / 全ページを確認後、完成したPDFのみを`docs/`へ配置し、PNGと検査記録は非公開の作業領域へ残します。

`update_operation_guide.py` builds the complete current `narration-guide.pdf` from `api_guide_content.json` and `docs/screenshots/explanation-scenes.png`, rendering all pages for visual verification and writing `operation-guide-qa.json` into `APP_MANUAL_OUTPUT`. / `update_operation_guide.py`は`api_guide_content.json`と`docs/screenshots/explanation-scenes.png`から現行版の`narration-guide.pdf`全体を生成し、全ページPNGと検査記録を`APP_MANUAL_OUTPUT`へ出力します。全ページの目視確認後に`narration-guide.pdf`を`docs/`へ戻します。
