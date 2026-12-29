"""Isolated local ACE Music v1 Flash. ACE Music https://acemusic.ai"""
import hashlib,os,sys,re,json,subprocess,tempfile,fcntl,tarfile,time,signal,shutil,selectors,socket
from contextlib import contextmanager
from pathlib import Path
import requests
ROOT=Path.home()/'.local/share/furu-animation-studio/flash'
VERSION='v0.1.2'
ARCHIVE='6e7826040cf6b85bb810f7f261d9a38a6b4dfa59ba76ff07538d1d09a931f714'
EXE='bb8f8675f323b4db3c228ab2a94b1fc03eec65391e416e9fcc067c514c2af2ec'
NAME='acemusic-linux-x86_64.tar.gz'
REPO='ACE-Music/ACE-Music-V1-Flash'
TERMS='https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE'
PORT=23847
def version(v):
    if not isinstance(v,str) or not re.fullmatch(r'v[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}',v):raise ValueError('Flashの版を確認してください')
    return tuple(map(int,v[1:].split('.')))
def digest(f):
    h=hashlib.sha256()
    with f.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1048576),b''):h.update(chunk)
    return h.hexdigest()
def status():
    try:
        info=json.loads((ROOT/'active.json').read_text())
        v=info['version'];version(v);base=ROOT/v
        if base.is_symlink() or (base/'acemusic').is_symlink() or digest(base/'acemusic')!=(EXE if v==VERSION else info['sha']):raise ValueError()
        if not info['files'] or not all(re.fullmatch('[a-z0-9/_.-]+',k) and '..' not in k and not k.startswith('/') and (base/'models'/k).stat().st_size==n and n>0 for k,n in info['files'].items()):raise ValueError()
        return dict(ready=True,version=v,folder=str(base))
    except (ValueError,TypeError,OSError,KeyError,AttributeError):
        return dict(ready=False,version=VERSION,folder=str(ROOT))
def cli_env(base):
    env={k:v for k,v in os.environ.items() if k in ['PATH','LANG','HOME','LD_LIBRARY_PATH','CUDA_VISIBLE_DEVICES','USER','TMPDIR']}
    env.update(XDG_CACHE_HOME=str(base/'.cache'),XDG_CONFIG_HOME=str(base/'.config'),XDG_DATA_HOME=str(base/'.local/share'),UV_CACHE_DIR=str(base/'.cache/uv'),HF_HOME=str(base/'.cache/huggingface'),ACEMUSIC_HOST=f'http://127.0.0.1:{PORT}',HF_HUB_DISABLE_IMPLICIT_TOKEN='1')
    uv=Path(os.environ.get('COMFY_HOME',str(Path.home()/'ComfyUI')))/'.venv/bin/uv'
    if not shutil.which('uv') and uv.exists():env['PATH']+=os.pathsep+str(uv.parent)
    return env

def stop_child(proc):
    if proc.poll() is not None:
        return
    try:
        os.killpg(proc.pid,signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        proc.wait(8)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid,signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.wait()

def cli(base,args,emit,check,timeout=3600):
    env=cli_env(base)
    begin=time.monotonic();last=0
    proc=subprocess.Popen([base/'acemusic',*args],env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,start_new_session=True)
    try:
        with selectors.DefaultSelector() as sel:
            sel.register(proc.stdout,selectors.EVENT_READ)
            while proc.poll() is None:
                check()
                if time.monotonic()-begin>timeout:raise TimeoutError('Flash処理が時間切れです')
                if not sel.select(1):continue
                data=os.read(proc.stdout.fileno(),8192).decode(errors='ignore')
                if time.monotonic()-last>1:
                    pct=re.findall(r'\b[0-9]{1,3}(?:\.[0-9]+)?%',data)
                    emit(stage='ACE Music v1 Flash • '+args[0]+' '+(pct[-1] if pct else str(int(time.monotonic()-begin))+'秒'))
                    last=time.monotonic()
        if proc.returncode:raise RuntimeError(f'Flash {args[0]} 失敗 ({proc.returncode})。空き容量・GPU・通信・uvを確認してください。')
    finally:
        stop_child(proc)
        proc.stdout.close()
def release(update):
    if not update:return VERSION,ARCHIVE
    r=requests.get('https://api.github.com/repos/'+REPO+'/releases/latest',timeout=30,allow_redirects=False)
    r.raise_for_status();data=r.json();v=data['tag_name']
    if data.get('draft') or data.get('prerelease') or version(v)<version(status()['version']):raise ValueError('Flashの更新版を確認できません')
    sha=next((x.get('digest') for x in data['assets'] if x['name']==NAME),'') or ''
    if not re.fullmatch('sha256:[0-9a-f]{64}',sha) or (v==VERSION and sha[7:]!=ARCHIVE):raise ValueError('Flash公式配布物のSHA-256が不明または不一致です')
    return v,sha[7:]
def install(emit,check,update=False,accepted=False):
    if not accepted:raise ValueError('ACE Musicの利用規約への同意が必要です')
    ROOT.mkdir(parents=True,exist_ok=True)
    with (ROOT/'lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        cur=status()
        if cur['ready'] and not update:return emit(stage='Flash 導入済み '+cur['version'])
        v,sha=release(update)
        base=ROOT/v
        if base.is_symlink():raise ValueError('Flashのリンク先へは配置できません')
        base.mkdir(exist_ok=True)
        exe=base/'acemusic'
        if exe.is_symlink() or (base/'models').is_symlink():raise ValueError('既存のリンクを保持しました')
        emit(stage='公式CLIを照合中 '+v)
        if not (v==VERSION and exe.exists() and digest(exe)==EXE):
            with tempfile.TemporaryDirectory(dir=base) as tmp:
                arc=Path(tmp)/NAME
                with requests.get(f'https://github.com/{REPO}/releases/download/{v}/{NAME}',stream=True,timeout=60) as r,arc.open('xb') as dest:
                    r.raise_for_status()
                    for part in r.iter_content(1048576):
                        check();dest.write(part)
                        if dest.tell()>512*1024**2:raise ValueError('配布サイズが異常です')
                if digest(arc)!=sha:raise ValueError('FlashのSHA-256が一致しません')
                with tarfile.open(arc,'r:gz') as tar:
                    item=tar.getmember('acemusic')
                    if not item.isfile() or item.size>600*1024**2:raise ValueError('CLI形式が不正です')
                    new=Path(tmp)/'acemusic'
                    with new.open('xb') as f:shutil.copyfileobj(tar.extractfile(item),f)
                    if v==VERSION and digest(new)!=EXE:raise ValueError('CLIが一致しません')
                    if exe.exists() and digest(exe)!=digest(new):raise ValueError('既存CLIの変更を検出。保持しました')
                    new.chmod(0o755);new.replace(exe)
        for cmd in ('setup','download'):
            emit(stage='ACE Music v1 Flash '+v+' • '+cmd)
            cli(base,[cmd,'--models',str(base/'models'),'--source','huggingface'],emit,check,10800)
        check()
        files={p.relative_to(base/'models').as_posix():p.stat().st_size for p in (base/'models').rglob('*.safetensors')}
        if not files or not all(any(k.startswith(folder) for k in files) for folder in ('decoder/','dit/','lm-')):raise ValueError('モデル構成を確認できません')
        with tempfile.NamedTemporaryFile('w',dir=ROOT,delete=False) as f:
            json.dump(dict(version=v,sha=digest(exe),files=files),f)
        Path(f.name).replace(ROOT/'active.json')
        emit(stage='Flash 導入・確認完了 '+v)

def wait_for_service(proc,models,emit,timeout):
    begin=time.monotonic()
    last=begin
    with requests.Session() as session:
        session.trust_env=False
        while time.monotonic()-begin < timeout:
            if proc.poll() is not None:
                raise RuntimeError(f'Flashサービスの起動が終了しました ({proc.returncode})')
            info=None
            try:
                response=session.get(f'http://127.0.0.1:{PORT}/api/startup',timeout=(1,2),
                                     allow_redirects=False)
                if response.status_code==200:
                    info=response.json()
            except (requests.RequestException,ValueError):
                pass
            if isinstance(info,dict):
                root=info.get('models_root')
                readiness=info.get('readiness')
                if root and root!=str(models):
                    raise RuntimeError('応答したFlashサービスのモデル配置先が一致しません')
                if readiness=='failed':
                    raise RuntimeError('Flashサービスがモデルの読み込みに失敗しました')
                if root==str(models) and readiness=='ready':
                    if proc.poll() is not None:
                        raise RuntimeError('Flashサービスが準備確認中に終了しました')
                    return
            now=time.monotonic()
            if now-last>=5:
                emit(stage=f'ACE Music v1 Flash • モデル準備中 {int(now-begin)}秒')
                last=now
            time.sleep(.5)
    raise TimeoutError('Flashサービスのモデル準備が時間切れです')

@contextmanager
def flash_service(base,emit,timeout=600):
    with socket.socket() as probe:
        probe.settimeout(1)
        if probe.connect_ex(('127.0.0.1',PORT))==0:
            raise ValueError(f'Flashのポート{PORT}は使用中です。既存サービスは停止しません')
    models=(base/'models').resolve()
    # The official foreground entry point ties shutdown to this launch's process group.
    args=[base/'acemusic','serve','--port',str(PORT),'--models',str(models)]
    with tempfile.TemporaryFile() as service_log:
        proc=subprocess.Popen(args,env=cli_env(base),stdin=subprocess.DEVNULL,
                              stdout=service_log,stderr=subprocess.STDOUT,start_new_session=True)
        try:
            try:
                wait_for_service(proc,models,emit,timeout)
            except (RuntimeError,TimeoutError) as error:
                service_log.seek(0,os.SEEK_END)
                service_log.seek(max(0,service_log.tell()-4096))
                lines=service_log.read().decode(errors='replace').strip().splitlines()
                if lines:
                    detail=' '.join(lines[-1].split())[:160]
                    raise type(error)(f'{error}。{detail}') from None
                raise
            yield
        finally:
            stop_child(proc)

def score(cache,music,o,scale,emit):
    cfg=status()
    if not cfg['ready']:raise ValueError('環境・API設定から ACE Music v1 Flash を導入してください')
    base=Path(cfg['folder'])
    length=int(o['musicLength'])
    if not 1<=length<=600:raise ValueError('Flashの長さが範囲外です')
    prefix='Music track' if o.get('vocal') else 'Instrumental cinematic underscore, no vocals'
    prompt=f"{prefix}, {music}, {o['bpm']} BPM, {scale or ''}"
    lyrics=o.get('lyrics','') if o.get('vocal') else ''
    key_data=['flash-v1',cfg['version'],length,o['musicSeed'],prompt]
    if lyrics:key_data.append(lyrics)
    key=hashlib.sha256(json.dumps(key_data).encode()).hexdigest()
    out=cache/('flash-'+key+'.wav')
    def good(f):
        if not f.is_file() or f.stat().st_size<1024:return False
        info=subprocess.run(['ffprobe','-v','error','-select_streams','a:0','-show_entries','stream=duration','-of','csv=p=0',f],text=True,capture_output=True)
        try:
            actual=float(info.stdout)
            if info.returncode:return False
            if o.get('useActualTrackLength'):
                return 8<=actual<=180
            return abs(actual-length)<2
        except ValueError:return False
    with (ROOT/'lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if good(out):return out
        emit(stage='ACE Music v1 Flash • BGM')
        with flash_service(base,emit):
            with tempfile.TemporaryDirectory(dir=cache) as tmp:
                f=Path(tmp)/'music.wav'
                args=['run','--duration',str(length),'--seed',str(o['musicSeed']),'--format','wav','-o',str(f)]
                if lyrics:args.extend(['--lyrics',lyrics])
                cli(base,[*args,'--',prompt],emit,lambda:None,1800)
                if not good(f):raise ValueError('Flashの音源の長さを確認してください')
                f.replace(out)

    return out

# FURU narration bridge. The parent keeps stdin open until completion or cancellation.
def render_music():
    import threading
    line=sys.stdin.buffer.readline(32768)
    req=json.loads(line)
    def watch():
        if not os.read(0,1):os.kill(os.getpid(),signal.SIGINT)
    threading.Thread(target=watch,daemon=True).start()
    cfg=status()
    if not cfg['ready']:raise ValueError('FLASH_NOT_READY')
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):raise ValueError('FLASH_FFMPEG_REQUIRED')
    def progress(**kwargs):
        print('FLASH_PROGRESS',file=sys.stderr,flush=True)
    with tempfile.TemporaryDirectory(prefix='narration-music-') as tmp:
        wav=score(Path(tmp),req['direction'],dict(musicLength=req['seconds'],musicSeed=req['seed'],bpm=req['bpm']),None,progress)
        encoded=subprocess.run(['ffmpeg','-nostdin','-v','error','-i',wav,'-map','0:a:0','-af','loudnorm=I=-18:TP=-2:LRA=9','-ar','48000','-ac','2','-c:a','libmp3lame','-b:a','192k','-f','mp3','pipe:1'],capture_output=True,timeout=90,check=True)
        print('FLASH_VERSION='+cfg['version'],file=sys.stderr,flush=True)
        sys.stdout.buffer.write(encoded.stdout)
        sys.stdout.buffer.flush()
if __name__=='__main__':
    try:render_music()
    except KeyboardInterrupt:sys.exit(130)
    except BlockingIOError:sys.exit('FLASH_BUSY')
    except Exception as exc:
        if str(exc) in ('FLASH_NOT_READY','FLASH_FFMPEG_REQUIRED'):sys.exit(str(exc))
        if 'ポート' in str(exc):sys.exit('FLASH_BUSY')
        sys.exit('FLASH_GENERATION_FAILED')
