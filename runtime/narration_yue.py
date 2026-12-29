"""Optional 48 kHz soundtrack renderer. Does not start or modify the user's ComfyUI."""
import hashlib, json, os, subprocess, sys, tempfile, fcntl, time, wave
from pathlib import Path

HOME=Path(os.environ.get('COMFY_HOME',Path.home()/'ComfyUI')).resolve()
PYTHON=HOME/'.venv/bin/python'
ROOT=Path.home()/'.local/share/furu-narration-studio/yue2-050'
CORE=ROOT/'ComfyUI-0.50.0'
SPECS=[
 ('ace_music_v1_flash_bf16.safetensors',10645170211,'c21fb050ffee7371daf8f5aeca49dac00e5c8570ff4f49a8772546c61e40741a',
  'https://huggingface.co/Hippotes/ACE-Music-V1-Flash-ComfyUI/resolve/89a1f1d11eb72baa0c8d75721f1b2fabed6f5cfa/ace_music_v1_flash_bf16.safetensors'),
 ('yue2_3b_bf16.safetensors',7799983228,'33765adbf9813c9a50318218760b2fd819a319862460a04884607581961c6fee',
  'https://huggingface.co/Comfy-Org/YuE2/resolve/8be617d5d24ce2fc5bcc6e8951363d89fe3566f4/checkpoints/yue2_3b_bf16.safetensors'),
 ('comfy-0.50.0.tar.gz',13270364,'c191c43fdf60f40005f546c9a7c4e140a576fc6e655269049ab58264eaba80cb',
  'https://codeload.github.com/Comfy-Org/ComfyUI/tar.gz/refs/tags/v0.50.0')]
def status():
    ready=PYTHON.is_file() and (ROOT/'ready').is_file() and (CORE/'comfy_extras/nodes_yue2.py').is_file()
    for name,size,*_ in SPECS[:2]:
        path=ROOT/name
        ready=ready and path.is_file() and path.stat().st_size==size
    return dict(ready=ready,folder=str(ROOT),size=sum(row[1] for row in SPECS))

def environment():
    return dict(os.environ,PYTHONPATH=os.pathsep.join(map(str,[ROOT/'deps',CORE])),HF_HUB_OFFLINE='1',PYTHONNOUSERSITE='1',PYTHONDONTWRITEBYTECODE='1')

def install(emit,check,download,accepted):
    if not accepted:raise ValueError('高音質モデルの利用条件を確認してください')
    if not PYTHON.is_file():raise ValueError('先にComfyUIとその .venv を準備してください')
    ROOT.mkdir(parents=True,exist_ok=True)
    with (ROOT/'lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        for name,size,sha,url in SPECS:
            check()
            def tick(stage,n,speed):
                emit(stage='YuE2 • '+stage,name=name,bytes=n,size=size,speed=round(speed))
            download(dict(group='YuE2',path=name,size=size,url=url,sha256=sha),tick)
        check()
        emit(stage='高音質用のComfyUIを展開中')
        with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
            if not CORE.exists():
                subprocess.run(['/usr/bin/python3','-I','-c',
                    'import tarfile,sys;tarfile.open(sys.argv[1]).extractall(sys.argv[2],filter="data")',
                    str(ROOT/SPECS[2][0]),tmp],check=True)
                (Path(tmp)/CORE.name).rename(CORE)
            if not (ROOT/'deps').exists():
                emit(stage='音楽用ライブラリを専用フォルダーに導入中')
                subprocess.run([str(PYTHON),'-m','pip','--isolated','install','--disable-pip-version-check','--only-binary=:all:',
                    '--no-deps','--target',tmp+'/deps','comfy-aimdo==0.6.2','comfy-kitchen==0.2.45'],check=True,stdout=sys.stderr,timeout=900)
                (Path(tmp)/'deps').rename(ROOT/'deps')
        check()
        subprocess.run([str(PYTHON),str(Path(__file__).resolve()),'probe'],cwd=ROOT,env=environment(),check=True,timeout=180,stdout=sys.stderr)
        (ROOT/'ready').write_text('0.50.0')
        emit(stage='ACE Music → YuE2 • 導入と読み込み確認完了')

def stage(mode,folder):
    import torch, numpy as np, soundfile as sf, folder_paths, nodes
    from comfy_extras import nodes_ace as ace,nodes_yue2 as yue,nodes_audio as audio
    if mode=='probe':return
    artist=json.loads((folder/'params.json').read_text())
    caption,lyrics,seconds,seed=artist
    folder_paths.add_model_folder_path('checkpoints',str(ROOT),is_default=True)
    with torch.inference_mode():
        model,clip,vae=nodes.CheckpointLoaderSimple().load_checkpoint(SPECS[0 if mode=='compose' else 1][0])
        if mode=='compose':
            abc,plan=ace.AceMusicFlashGenerateABC.execute(clip,caption,lyrics,seconds,seed,plan_mode={'plan_mode':'generate'}).result
            c,_=ace.TextEncodeAceMusicFlash.execute(clip,caption,lyrics,seconds,seed,False,{'plan_mode':'use supplied plan','plan':plan},abc).result
            np.save(folder/'codes.npy',c[0][1]['audio_codes'].cpu().numpy(),allow_pickle=False)
            return
        codes=torch.from_numpy(np.load(folder/'codes.npy',allow_pickle=False))
        c,secs=yue.YuE2EncodeAceMusicFlashAudioCodes.execute(clip,[[None,{'audio_codes':codes}]],caption,lyrics).result
        latent=yue.EmptyYuE2LatentAudio.execute(secs,1).result[0]
        neg=nodes.ConditioningZeroOut().zero_out(c)[0]
        z=nodes.common_ksampler(model,seed,32,1.0,'dpm_2','sgm_uniform',c,neg,latent)[0]
        a=audio.VAEDecodeAudio.execute(vae,z).result[0]
        data=a['waveform'][0].float().cpu().numpy().T.copy()
        if a['sample_rate']!=48000 or data.shape[1]!=2 or not np.isfinite(data).all() or np.std(data)<1e-5:
            raise ValueError('YuE2の音声出力が不正です')
        data/=max(1.,float(np.max(np.abs(data)))/0.99)
        sf.write(folder/'output.wav',data,48000,subtype='PCM_24')

def score(cache,music,o,scale,emit):
    if not status()['ready']:raise ValueError('環境・API設定で高音質（ACE Music → YuE2）を導入してください')
    seconds=int(o['musicLength'])
    if not 1<=seconds<=600:raise ValueError('高音質の曲の長さが範囲外です')
    lyrics=o.get('lyrics','') if o.get('vocal') else ''
    caption=', '.join(filter(None,[music,str(o['bpm'])+' BPM',scale,'' if lyrics else 'instrumental, no vocals']))
    if lyrics and not lyrics.rstrip().lower().endswith('[end]'):
        lyrics=lyrics.rstrip()+'\n[End]'
    caption+=f', complete {seconds}-second piece, brief intro, final resolving chord with a natural decay before the end'
    if lyrics:caption+=', enter immediately, sing all supplied lines once without repeating'
    params=json.dumps([caption,lyrics,seconds,int(o['musicSeed'])])
    cache.mkdir(parents=True,exist_ok=True)
    out=cache/('yue2-v1-'+hashlib.sha256(params.encode()).hexdigest()+'.wav')
    def good(path):
        try:
            with wave.open(str(path)) as w:
                duration=w.getnframes()/48000
                return w.getnchannels()==2 and w.getframerate()==48000 and w.getsampwidth()==3 and path.stat().st_size>=w.getnframes()*6+44 and min(seconds,8)<=duration<=seconds+1 and (not o.get('useActualTrackLength') or duration<=180)
        except (OSError,EOFError,wave.Error):return False
    with (ROOT/'lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if good(out):return out
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            folder=Path(tmp).resolve()
            (folder/'params.json').write_text(params)
            for mode,title in [('compose','ACE Music • 作曲'),('render','YuE2 • 48 kHz ステレオ生成')]:
                emit(stage=title)
                with tempfile.TemporaryFile() as log:
                    p=subprocess.Popen([str(PYTHON),str(Path(__file__).resolve()),mode,str(folder)],cwd=ROOT,env=environment(),stdout=log,stderr=log)
                    start=time.monotonic()
                    try:
                        while p.poll() is None:
                            try:p.wait(timeout=5)
                            except subprocess.TimeoutExpired:
                                elapsed=int(time.monotonic()-start)
                                if elapsed>3600:raise TimeoutError(title+' タイムアウト')
                                emit(stage=title+' '+str(elapsed)+'秒')
                    finally:
                        if p.poll() is None:p.kill();p.wait()
                    if p.returncode:
                        log.seek(max(0,log.tell()-4096))
                        reason='GPUメモリ不足' if b'out of memory' in log.read().lower() else 'モデルと専用環境を確認してください'
                        raise RuntimeError(title+' 失敗。'+reason)
            if not good(folder/'output.wav'):raise ValueError('YuE2の曲の長さ・形式を確認してください')
            (folder/'output.wav').replace(out)
    return out

# Called by the Windows app through WSL, or locally by the command-line setup.
def narration():
    import signal,threading
    if not status()['ready']:sys.exit('FLASH_HQ_REQUIRED')
    req=json.loads(sys.stdin.buffer.readline(32768))
    def watch():
        if not os.read(0,1):os.kill(os.getpid(),signal.SIGINT)
    threading.Thread(target=watch,daemon=True).start()
    def progress(stage):
        print('FLASH_PROGRESS='+('YuE2' if 'YuE2' in stage else 'ACE'),file=sys.stderr,flush=True)
    with tempfile.TemporaryDirectory(prefix='narration-hq-') as tmp:
        f=score(Path(tmp),req['direction'],dict(musicLength=req['seconds'],musicSeed=req['seed'],bpm=req['bpm']),None,progress)
        print('FLASH_VERSION=v0.50.0',file=sys.stderr,flush=True)
        sys.stdout.buffer.write(f.read_bytes())
        sys.stdout.buffer.flush()
if __name__=='__main__':
    if len(sys.argv)>1:
        stage(sys.argv[1],Path(sys.argv[2]) if len(sys.argv)>2 else None)
    else:
        try:narration()
        except KeyboardInterrupt:sys.exit(130)
        except BlockingIOError:sys.exit('FLASH_BUSY')
        except Exception:sys.exit('FLASH_GENERATION_FAILED')
