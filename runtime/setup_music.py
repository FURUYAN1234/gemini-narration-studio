"""Independent music setup for Narration Video Maker. ACE Music https://acemusic.ai"""
import sys,hashlib,urllib.request,tempfile,os
from pathlib import Path
import narration_yue as yue
import narration_flash as standard
def emit(stage,**data):
    print(stage, data.get('bytes',''),flush=True)
def check():pass
def digest(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda:f.read(4194304),b''):h.update(chunk)
    return h.hexdigest()
def download(spec,tick):
    target=yue.ROOT/spec['path']
    if target.is_symlink():raise ValueError('Unexpected link')
    if target.exists():
        if target.stat().st_size==spec['size'] and digest(target)==spec['sha256']:return
        raise ValueError('Existing file failed integrity check: '+target.name)
    with tempfile.TemporaryDirectory(dir=yue.ROOT) as tmp:
        f=Path(tmp)/'model'
        with urllib.request.urlopen(spec['url'],timeout=120) as src,f.open('xb') as dest:
            if not src.geturl().startswith('https://'):raise ValueError('HTTPS required')
            for data in iter(lambda:src.read(4194304),b''):
                dest.write(data)
                if dest.tell()>spec['size']:raise ValueError('Invalid size')
                if dest.tell()%268435456==0:tick('download',dest.tell(),0)
        if f.stat().st_size!=spec['size'] or digest(f)!=spec['sha256']:raise ValueError('Invalid SHA-256')
        f.replace(target)
def main():
    print('ACE Music https://acemusic.ai')
    args=sys.argv[1:]
    if args==['--check']:
        print('ACE Music v1 Flash -> YuE2:',yue.status()['ready'],'/ Standard:',standard.status()['ready'])
        return 0 if yue.status()['ready'] else 1
    if args not in ([],['--standard']):raise SystemExit('Usage: Setup-Music.cmd [--check | --standard]')
    print('ACE Music v1 Flash Community License Agreement: LICENSE-ACE-Music.txt')
    if not args:
        print('YuE2 (high quality only) / 高音質のみ: CC BY-NC 4.0 (表示・非営利)')
        print('Model / モデル: https://huggingface.co/Comfy-Org/YuE2/blob/8be617d5d24ce2fc5bcc6e8951363d89fe3566f4/README.md')
        print('License / 利用条件: https://creativecommons.org/licenses/by-nc/4.0/')
        print('For commercial projects, check model permissions and audio rights separately.')
        print('商用案件ではモデルの利用条件と生成音源の権利を個別に確認してください。')
        print('Without YuE2 / 標準モード: Setup-Music.cmd --standard')
    print('Setup downloads model files and runtime dependencies. High quality needs about 19 GB, standard up to 40 GB.')
    if input('Accept terms and continue? [y/N] ').strip().lower()!='y':return 2
    if args:standard.install(emit,check,accepted=True)
    else:yue.install(emit,check,download,True)
    return 0
if __name__=='__main__':sys.exit(main())
