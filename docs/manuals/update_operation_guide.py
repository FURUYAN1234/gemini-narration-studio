"""Build the full current operation guide PDF from editable source data."""
import json
import os
from pathlib import Path
import runpy

out = Path(os.environ['APP_MANUAL_OUTPUT'])
builder = runpy.run_path(str(Path(__file__).with_name('build_api_guide.py')))
data = builder['DATA']
data['manual'] = [
    *data['guide_intro'],
    *data['guide_supplements_before_openai'],
    *data['openai_manual'],
    *data['guide_supplements_after_openai'],
]
target, layout = builder['build']('manual')
report = builder['verify'](target, layout)
(out / 'operation-guide-qa.json').write_text(json.dumps({
    'version': data['version'],
    'pages': report['pages'],
    'builtFromSource': True,
    'report': report,
}, ensure_ascii=False, indent=2), encoding='utf-8')
print(f"OPERATION_GUIDE_READY pages={report['pages']} sha256={report['sha256']}")
