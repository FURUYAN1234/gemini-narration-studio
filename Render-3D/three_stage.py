"""Use the production camera and geometry for interactive staging. No external paths."""
import sys, json, uuid, subprocess
from pathlib import Path
from scene_geometry import stage_glb,camera_frames
p=json.load(sys.stdin)
root=Path('data')
if 'encode' in p:
    out=root/str(uuid.UUID(p['encode']))
    args=['ffmpeg','-nostdin','-v','error','-framerate','24','-i',str(out/'%05d.jpg')]
    if p.get('audioId'):
        audio=root/'mv-assets'/(str(uuid.UUID(p['audioId']))+'.audio')
        args+=['-protocol_whitelist','file','-f','wav','-i',str(audio),'-c:a','aac','-b:a','256k','-af','apad','-shortest']
    subprocess.run(args+['-c:v','libx264','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',str(out/'anime.mp4')],check=True)
    from three_audit import inspect_movie
    print(json.dumps(inspect_movie(out/'anime.mp4',p['frames'])))
else:
    name=p['stage']
    path=root/'cache'/('three-'+name+'.glb')
    if not path.is_file():
        temp=path.with_suffix('.'+uuid.uuid4().hex)
        stage_glb(temp,name)
        temp.replace(path)
    vertical=p.get('vertical',False)
    c=p.get('camera')
    keys=[]
    if c:
        rows=camera_frames(p['frames'],c['move'],c['travelM'],c['verticalFovDeg'],vertical=vertical,track=c.get('track'),ratio=9/16 if vertical else 16/9)
        keys=[dict(frame=row['frame'],eye=row['eye'],target=row['target'],fov=row['verticalFovDeg'],linear=True) for row in rows]
    print(json.dumps(dict(keys=keys)))