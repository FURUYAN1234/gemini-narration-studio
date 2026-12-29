"""Optional, isolated Linux workers. Renderers use only bounded numeric caches."""
import fcntl, hashlib, json, os, platform, re, shutil, subprocess, sys, tempfile, urllib.request, zipfile
from pathlib import Path

BASE=Path(__file__).resolve().parent
ROOT=Path.home()/'.local/share/furu-narration-studio/fx-lab'
VERSIONS={'genesis':'3.12','infinigen':'3.11'}
URL='https://files.pythonhosted.org/packages/82/2e/71128f4d8235d7d82560f0c9ab305f26880a2122e4402f464dff7aae14f1/uv-0.14.0-py3-none-manylinux2014_x86_64.manylinux_2_17_x86_64.whl'
SHA='db600d1278ae358b79cad74f956e1e147a9d234303dbf67c2749bb9f0446bb66'
def digest(b):return hashlib.sha256(b).hexdigest()
def folder(name):
    key=digest((BASE/(name+'.lock')).read_bytes()+(BASE/'fx_bake.py').read_bytes())[:20]
    return ROOT/(name+'-'+key)
def read(name,variant=0):
    path=folder(name)/str(variant)/'sample.json'
    if not (folder(name)/'env/bin/python').is_file():return None
    if not path.is_file() or path.is_symlink() or path.stat().st_size>4_000_000:return None
    raw=path.read_bytes()
    if not (path.parent/'sha256').is_file() or digest(raw)!=(path.parent/'sha256').read_text():return None
    value=json.loads(raw)
    if name=='genesis':
        if value.get('kind')!='genesis' or len(value['frames'])!=144 or any(len(row)!=91 for row in value['frames']):return None
    elif len(value['positions'])%3 or len(value['indices'])%3 or not value['indices']:return None
    return value
def get_uv(tmp):
    class Direct(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*a):raise ValueError('配布元の変更を検出しました')
    with urllib.request.build_opener(Direct).open(URL,timeout=90) as r:
        data=r.read(17846711)
    if digest(data)!=SHA:raise ValueError('uv の配布ハッシュが一致しません')
    file=tmp/'uv.whl';file.write_bytes(data)
    with zipfile.ZipFile(file) as z:
        entry,=[n for n in z.namelist() if n.endswith('/scripts/uv')]
        exe=tmp/'uv';exe.write_bytes(z.read(entry));exe.chmod(0o700)
    return str(exe)
def install(name,variant=0,allow_download=True):
    if sys.platform!='linux' or platform.machine()!='x86_64':raise ValueError('Ubuntu x86-64 が必要です')
    ROOT.mkdir(parents=True,exist_ok=True,mode=0o700)
    with (ROOT/'setup.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        if read(name,variant):return dict(ready=True,changed=False)
        if not allow_download and not read(name):raise ValueError(name+' の「追加・修復」を実行してください')
        if allow_download and shutil.disk_usage(ROOT).free<6*1024**3:raise ValueError('Ubuntuに6 GB以上の空き容量が必要です')
        dest=folder(name)/str(variant);dest.mkdir(exist_ok=True,parents=True,mode=0o700)
        venv=dest.parent/'env'
        with tempfile.TemporaryDirectory(dir=ROOT) as work:
            tmp=Path(work)
            env=dict(PATH='/usr/bin:/bin',LANG='C.UTF-8',HOME=str(tmp),UV_NO_PROGRESS='1',UV_HTTP_TIMEOUT='180',
                     UV_CACHE_DIR=str(ROOT/'cache'),UV_PYTHON_INSTALL_DIR=str(ROOT/'python'),UV_NO_CONFIG='1',
                     XDG_CONFIG_HOME=str(tmp/'.config'),HF_HUB_OFFLINE='1',PYTHONNOUSERSITE='1')
            py=str(venv/'bin/python')
            def run(cmd,stage,timeout):
                r=subprocess.run(cmd,cwd=tmp,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
                if r.returncode:
                    detail=re.findall(rb'(?:ModuleNotFoundError|ImportError|OSError|RuntimeError|ValueError|error): [^\n]{1,180}',r.stderr)
                    if detail:print(detail[-1].decode(errors='replace'),file=sys.stderr)
                    raise ValueError(name+' の'+stage+'に失敗しました。空き容量と通信、Ubuntuの実行環境を確認してください')
                return r.stdout
            if allow_download:
                exe=get_uv(tmp)
                if not Path(py).is_file():
                    run([exe,'venv','--python',VERSIONS[name],str(venv)],'Python準備',600)
                extra=['--torch-backend','cpu'] if name=='genesis' else []
                run([exe,'pip','sync','--python',py,'--no-build','--require-hashes',*extra,str(BASE/(name+'.lock'))],'依存取得',2700)
            env['XDG_CACHE_HOME']=str(dest.parent/'runtime-cache')
            guard = ("import sys,runpy;sys.modules['PIL.ImageMath']=None;sys.modules['PIL._imagingmath']=None;"
                     "sys.argv=sys.argv[1:];runpy.run_path(sys.argv[0],run_name='__main__')")
            if name=='infinigen':
                run([py,'-I','-c',"import sys,bpy;sys.exit(0 if sys.version_info[:2]==(3,11) and bpy.app.version==(4,2,0) else 1)"],'Blender Python確認',120)
            out=run([py,'-I','-c',guard,str(BASE/'fx_bake.py'),name,str(variant)],'演出生成',1200)
            line,=[s for s in out.splitlines() if s.startswith(b'FX_RESULT=')]
            raw=line[len(b'FX_RESULT='):]
            json.loads(raw)
            for file,b in [('sample.json',raw),('sha256',digest(raw).encode())]:
                p=tmp/file;p.write_bytes(b);p.replace(dest/file)
            if not read(name,variant):raise ValueError('生成物を確認できません')
    return dict(ready=True,changed=True)
def main():
    action=sys.argv[1]
    if action=='status':return {name:bool(read(name)) for name in VERSIONS}
    name=sys.argv[2]
    if name not in VERSIONS:raise ValueError('未登録のエンジンです')
    if action=='install':return install(name)
    if action!='sample':raise ValueError('操作が無効です')
    variant=json.load(sys.stdin).get('variant',0)
    if type(variant)!=int or not 0<=variant<=7:raise ValueError('パターン番号は0〜7です')
    if variant and not read(name,variant):install(name,variant,False)
    result=read(name,variant)
    if not result:raise ValueError(name+' の「追加・修復」を実行してください')
    return result
if __name__=='__main__':
    try:print(json.dumps(main(),separators=(',',':'),allow_nan=False))
    except Exception as e:
        print(json.dumps({'error':str(e) if isinstance(e,ValueError) else '外部演出の準備に失敗しました。通信・容量・環境を確認してください。'}));sys.exit(1)
