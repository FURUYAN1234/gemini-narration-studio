"""Independent worker. No Studio paths, project media or prompts are accepted."""
import json,sys,math
VARIANT=int(sys.argv[2])
def domino():
    import genesis as gs
    gs.init(backend=gs.cpu,logging_level="warning",seed=32)
    scene=gs.Scene(show_viewer=False,sim_options=gs.options.SimOptions(dt=1/120))
    scene.add_entity(gs.morphs.Plane())
    tiles=[scene.add_entity(gs.morphs.Box(pos=((i-6)*(.4-.01*VARIANT),.035*VARIANT*math.sin(i*.48),.51),size=(.15,.44,1),euler=(0,21 if i==0 else 0,0))) for i in range(13)]
    scene.build()
    frames=[]
    for _ in range(144):
        for _ in range(5): scene.step()
        row=[]
        for body in tiles:
            x,y,z=body.get_pos().reshape(-1).tolist()
            w,a,b,c=body.get_quat().reshape(-1).tolist()
            row.extend(round(float(v),5) for v in (x,z,-5-y,a,c,-b,w))
        frames.append(row)
    if max(abs(r[-2]) for r in frames)<.2:raise RuntimeError("last domino did not move")
    return dict(kind="genesis",frames=frames)
def trees():
    import bpy
    import random
    import numpy as np
    import infinigen.core.init as init
    # This preset needs no Blender add-ons. Do not let optional imports install any.
    def offline(addon, fail="fatal", **kwargs):
        if fail=="warn": return False
        raise RuntimeError("External Blender addon disabled")
    init.require_blender_addon=offline
    from infinigen.assets.objects.trees import tree,treeconfigs
    random.seed(132+VARIANT);np.random.seed(132+VARIANT)
    params=treeconfigs.pine_tree()[0]
    skeleton=tree.tree_skeleton(params.skeleton,None,None,(0,0,0),1.)
    pts=np.array([v.co[:] for v in skeleton.data.vertices])
    pts=pts[:,[0,2,1]]/pts[:,2].max()
    pts[:,2]*=-1
    positions=[];indices=[]
    for e in skeleton.data.edges:
        a,b=pts[list(e.vertices)]
        y=b-a
        if np.linalg.norm(y)<1e-6:continue
        y/=np.linalg.norm(y)
        x=np.cross(y,[1,0,0] if abs(y[0])<.95 else [0,0,1])
        x/=np.linalg.norm(x);z=np.cross(y,x)
        trunk=abs(y[1])>.78
        r=.022 if trunk else .053
        base=len(positions)//3
        for j in range(5):
            d=math.tau*j/5
            positions.extend(a+r*(x*math.cos(d)+z*math.sin(d)))
            indices.extend([base+j,base+(j+1)%5,base+5])
        positions.extend(b+y*.025)
    if not 10<len(indices)<60000:raise ValueError("tree bounds")
    return dict(positions=[round(float(v),5) for v in positions],indices=indices)

if __name__=="__main__":
    result=domino() if sys.argv[1]=="genesis" else trees()
    print("FX_RESULT="+json.dumps(result,allow_nan=False,separators=(",",":")),flush=True)