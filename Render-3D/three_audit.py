"""Look for likely lens obstructions. These are review cues, not defects by fiat."""
import subprocess

def inspect_luma(samples):
    scores=[]
    for data in samples:
        avg=sum(data)/len(data)
        texture=sum(abs(int(x)-int(y)) for x,y in zip(data,data[1:]))/(len(data)-1)
        scores.append((avg,texture))
    flags=[]
    for i,(avg,detail) in enumerate(scores):
        local=scores[max(0,i-12):i]+scores[i+1:i+13]
        normal=max((x[0] for x in local),default=avg)
        edges=max((x[1] for x in local),default=detail)
        if avg<10 or (avg<50 and avg<normal*.34) or (detail<2.5 and detail<edges*.21):
            flags.append(i)
    return flags

def inspect_movie(path,frames):
    raw=subprocess.check_output(['ffmpeg','-v','error','-nostdin','-i',str(path),'-an',
                                 '-vf','scale=48:27:flags=area,format=gray','-f','rawvideo','-'])
    size=48*27
    if len(raw)!=frames*size:
        raise ValueError('フレーム数の照合に失敗しました')
    flags=inspect_luma([raw[i:i+size] for i in range(0,len(raw),size)])
    return dict(checked=frames,reviewFrames=flags)
