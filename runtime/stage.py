"""Narrated Video Maker • EEVEE motion stage, Blender 4.5 LTS.
The only external input is a validated scene description. No dynamic code.
"""
import bpy as b, sys, json, math, random, os
from mathutils import Vector, Euler, Matrix
from math import sin,cos,pi,exp,sqrt
from pathlib import Path
D=b.data
S=b.context.scene
R=S.render
R.engine='BLENDER_EEVEE_NEXT'
R.resolution_percentage=100
R.fps=30
S.eevee.taa_render_samples=6
if sys.argv[-1]=='check':
 R.resolution_x=R.resolution_y=128
 R.filepath=str(Path.cwd()/'check.png')
 b.ops.render.render(write_still=True)
 sys.exit(0)
p=json.loads(Path(sys.argv[-1]).read_text(encoding='utf8'))
base=Path.cwd()
for ob in list(S.objects):D.objects.remove(ob,do_unlink=True)
rng=random.Random(p['seed'])
n=p['frames']; scene=p['scene'];tier=p['tier'];power=p['intensity']/100
tau=2*pi
S.frame_start=1;S.frame_end=n
R.resolution_x=p['width'];R.resolution_y=p['height']
R.use_motion_blur=tier>1;R.motion_blur_shutter=.34
S.eevee.taa_render_samples={'draft':3,'hd':5,'full':8,'fine':25}[p['quality']]
R.image_settings.file_format='JPEG';R.image_settings.quality=97
R.filepath=str(base/'frame#####')
S.view_settings.view_transform='AgX';S.view_settings.look='AgX - Medium High Contrast'
S.world.use_nodes=True
bg=next(q for q in S.world.node_tree.nodes if q.type=='BACKGROUND')
colors={'nova':((.045,.42,1),(.93,.071,.25)), 'ice':((.035,.78,1),(.21,.12,1)), 'ember':((1,.21,.017),(1,.022,.085)), 'jade':((.014,.94,.53),(.04,.22,1)),'noir':((.93,.74,.52),(.43,.61,.86))}
a,c=colors.get(p['style'],colors['nova'])
density={'wave':.035,'prism':.08,'city':.11,'vortex':.16}.get(scene,1)
bg.inputs[0].default_value=(.004,.008,.026,1)
def obj(name,data=None,parent=None,pos=(0,0,0)):
 o=D.objects.new(name,data);S.collection.objects.link(o);o.parent=parent;o.location=pos;return o
def mat(name,color,metal,r,emission=0):
 m=D.materials.new(name);m.use_nodes=True
 shader=next(t for t in m.node_tree.nodes if t.type=='BSDF_PRINCIPLED')
 for key,val in [('Base Color',(*color,1)),('Metallic',metal),('Roughness',r),('Emission Color',(*color,1)),('Emission Strength',emission),('Coat Weight',.4)]:
  shader.inputs[key].default_value=val
 return m
dark=mat('Black titanium',(.047,.077,.14),.88,.26)
chrome=mat('Silver',(.5,.64,.78),1,.17)
light=mat('Ion',a,.45,.21,4.3)
fire=mat('Laser',c,.3,.23,5.1)
white=mat('Pearl',(.78,.95,1),.18,.2,6.5)
def mesh(name,v,f,m,parent=None,bevel=0):
 d=D.meshes.new(name);d.from_pydata(v,[],f);d.update();d.materials.append(m)
 o=obj(name,d,parent)
 if bevel:
  mod=o.modifiers.new('Cut edge','BEVEL');mod.width=bevel;mod.segments=2;mod.harden_normals=True
  o.modifiers.new('Normals','WEIGHTED_NORMAL')
 return o
def tube(name,pts,width,m,parent,loop=False):
 d=D.curves.new(name,'CURVE');d.dimensions='3D';d.bevel_depth=width;d.bevel_resolution=2
 q=d.splines.new('POLY');q.points.add(len(pts)-1);q.use_cyclic_u=loop
 for j,x in enumerate(pts):q.points[j].co=(*x,1)
 d.materials.append(m);return obj(name,d,parent)
def ring(r,width,m,parent,z=0,portion=1):
 return tube('Orbit',[(r*cos(tau*j/160),r*sin(tau*j/160),z) for j in range(int(160*portion))],width,m,parent,portion==1)
F=[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
def boxes(name,items,m,parent,bevel=0):
 v=[];f=[]
 for pos,sz,rot in items:
  k=len(v);t=Euler(rot).to_matrix()
  v.extend(Vector(pos)+t@Vector((x*sz[0]/2,y*sz[1]/2,z*sz[2]/2)) for x in [-1,1] for y in [-1,1] for z in [-1,1])
  f.extend(tuple(i+k for i in face) for face in F)
 return mesh(name,v,f,m,parent,bevel)
def label(name,text,pos,size,material,parent=None):
 font=D.curves.new(name,'FONT');font.body=text;font.size=size;font.extrude=.005
 font.materials.append(material)
 return obj(name,font,parent if parent is not None else hero,pos)
def spin(o,v,start=(0,0,0)):
 for fr,t in [(1,0),(n,1)]:
  o.rotation_euler=tuple(start[j]+t*v[j] for j in range(3));o.keyframe_insert(data_path='rotation_euler',frame=fr)
def at(o,key,fr):o.keyframe_insert(data_path=key,frame=max(1,round(fr)))
hero=obj('Kinetic sculpture')
rig=obj('Particle rig')
# The stage looks along negative Z. Keep lower fifth free for dialogue.
for i,(pos,col,strength) in enumerate([((-4,3,4),a,910),((3,1,-1),c,1240),((0,5,3),(.67,.86,1),710),((2,-3,3),a,440)]):
 l=D.lights.new('Strip','AREA');l.energy=strength;l.color=col;l.use_shadow=False;l.shape='RECTANGLE';l.size=5;l.size_y=.65
 o=obj('Softbox',l,None,pos);o.rotation_euler=(-o.location).to_track_quat('-Z','Y').to_euler()
cam=obj('Camera',D.cameras.new('Prime'));S.camera=cam;cam.data.lens=p['optics']
cam.data.dof.use_dof=tier>1;cam.data.dof.aperture_fstop=2.6
cam.data.dof.aperture_blades=8
angle={'orbit':.69,'sweep':.34,'dive':.12,'auto':.42,'roll':.84}[p['camera']]
camera_paths={
 'wave': lambda t,q,d: ((-3.45+6.9*q,1.15-.8*q,d),(.35*(q-.5),.1,0),0),
 'prism': lambda t,q,d: ((-2.4+3.4*q,2.8-4.75*q,d+3*(1-q)),(.12,.52,0),.028*sin(t*tau)),
 'city': lambda t,q,d: ((-3.4+6.8*q,5.7-3*q,d-1.6*q),(.7,.2,-1),.09*(1-q)),
 'vortex': lambda t,q,d: ((.5*sin(t*tau),.35*cos(t*tau),d-6*q),(0,.15,-8),.13*q),
 'code': lambda t,q,d: ((.45-1.3*q,1.35-.6*q,d+1.3-1.1*q),(0,.35,-.32),.03*(1-q)),
 'process': lambda t,q,d: ((-1.25+2.5*q,1.4-1.8*q,d+2-1.1*q),(0,.26,-.21),.028*cos(t*pi)),
 'grid': lambda t,q,d: ((-1.5+2.4*q,3.6-3*q,d),(.12,.52,0),.04*cos(t*pi)),
}
path_name=scene
if scene=='code' or (scene=='city' and 'illustrate code' in p['note']):path_name='code'
if scene=='process' or (scene=='vortex' and 'show iterations' in p['note']):path_name='process'
density={'code':.11,'process':.045}.get(path_name,density)
for j in range(25):
 t=j/24;fr=1+t*(n-1);q=.5-.5*cos(pi*t)
 impact=.085*sin(57*t)*exp(-9*t) if p['impact'] else 0
 dist=(9.55+2.8*(1-q)+1.8*(t**9)+impact)*p['optics']/43
 if p['camera']=='dive':dist+=5*(1-t)**5
 phi=angle*(q*2-1)*(1 if p['seed']%2 else -1)
 cam.location=(dist*sin(phi),.97*cos(t*pi),dist*cos(phi))
 aim=Vector((-.94+.21*q,-.32,0))
 roll=.13*sin(t*tau)*power+impact
 if path_name in camera_paths:
  new_pos,new_aim,new_roll=camera_paths[path_name](t,q,dist)
  amount={'sweep':.78,'orbit':1,'dive':1,'auto':1,'roll':.95}[p['camera']]
  cam.location=cam.location.lerp(Vector(new_pos),amount)
  aim=aim.lerp(Vector(new_aim),amount)
  roll=new_roll*power+impact
 if p['camera']=='roll':
  # A quick bank at the cut, a readable hold, then a different turn into the next shot.
  direction=1 if scene in ('orbit','prism','process') else -1
  bank=1.62*exp(-17*t)-.74*exp(-22*(1-t))
  swing=(.86*exp(-11*t)-.48*exp(-16*(1-t)))*direction
  offset=cam.location-aim
  ox,oz=offset.x,offset.z
  offset.x=ox*cos(swing)+oz*sin(swing)
  offset.z=oz*cos(swing)-ox*sin(swing)
  offset.y+=dist*(.17*sin(tau*t+1.4)*exp(-4*t)+.09*sin(t*pi))
  cam.location=aim+offset
  roll+=direction*bank*power
  cam.data.lens=p['optics']*(1-.24*exp(-12*t)-.11*exp(-10*(1-t)))
  at(cam.data,'lens',fr)
 if path_name in ('wave','code','process') or p['camera']=='roll':
  # Keep the writing and the timeline upright while the camera translates.
  back=(cam.location-aim).normalized()
  right=Vector((0,1,0)).cross(back).normalized()
  up=back.cross(right)
  cam.rotation_euler=Matrix((right,up,back)).transposed().to_euler('XYZ',cam.rotation_euler)
 else:
  cam.rotation_euler=(aim-cam.location).to_track_quat('-Z','Y').to_euler('XYZ',cam.rotation_euler)
 cam.rotation_euler.rotate_axis('Z',roll)
 cam.data.dof.focus_distance=(aim-cam.location).length
 at(cam,'location',fr);at(cam,'rotation_euler',fr);at(cam.data.dof,'focus_distance',fr)
hero.location=(.63,.21,0)
# A halo of radar marks, layered in depth.
for i in range(4 if scene in ('orbit','burst') else 0):
 r=3.2+i*.42
 g=obj('Dial',None,rig,(0,0,-2-i))
 items=[]
 for j in range(96):
  t=tau*j/96
  items.append(((r*cos(t),r*sin(t),0),(.14 if not j%4 else .035,.016,.018),(0,0,t)))
 boxes('Calibration',items,light if i%2 else chrome,g)
 spin(g,(0,0,(-1)**i*.91))
if scene in ('orbit','burst'):
 for i in range(5):
  u=obj('Gimbal',None,hero)
  r=1.24+i*.165
  ring(r,.062 if i%2 else .041,chrome if i%2 else dark,u)
  ring(r+.056,.013,light if i%2 else fire,u,0,.72)
  ring(r-.054,.008,white,u,0,.28)
  spin(u,(1.35+i*.32,.62,(-1)**i*2.46),(.65*i,.84*i,1.33*i))
 b.ops.mesh.primitive_ico_sphere_add(subdivisions=2,radius=1.04)
 core=b.context.object;core.name='Faceted heart';core.parent=hero;core.data.materials.append(chrome)
 wire=core.copy();wire.data=core.data.copy();S.collection.objects.link(wire);wire.data.materials[0]=light
 wire.modifiers.new('Lattice','WIREFRAME').thickness=.018
 spin(core,(1.5,2.4,.6));spin(wire,(1.5,2.4,.6))
if scene=='prism':
 # A stack of optical plates splits light into three trajectories.
 cards=mat('Optical blue glass',(.024,.16,.35),.32,.15,.42)
 bands=mat('Violet filters',(.17,.04,.58),.42,.26,.8)
 for i in range(8):
  filter=obj('Optical plate',None,hero,(.34*(i-4),.12*i,-i*.57))
  boxes('Plate', [((0,0,0),(1.44,3.55,.16),(0,0,0))], cards if i%2 else bands,filter,.085)
  for j in [-1,1]:
   tube('Bright edge',[(j*.7,-1.5,0),(j*.7,1.5,0)],.018,white if i==4 else light,filter)
  for t in [0,.42,1]:
   filter.location.y=.33*(i-4)*(1-t)+.09*i
   filter.rotation_euler=(.13*i,.21*(i-3)*(1-t),.24*(i-3)+.8*t)
   at(filter,'location',t*n);at(filter,'rotation_euler',t*n)
 for i in range(15):
  d=i*.13-.86
  beam=[(-8,d+.8,-.9),(-.45,d*.68,-1.5),(.52,d*.64,-2.7),(8,d*2.4-1.2,-4.2)]
  tube('Split light',beam,.012,light if i<6 else white if i<9 else fire,hero)
if scene=='wave':
 # Flat broadcast graphics in 3D, with a moving playhead and depth layers.
 frame=mat('Signal monitor',(.018,.025,.099),.42,.33,.24)
 boxes('Monitor', [((0,.25,-.28),(10.8,4.15,.25),(0,0,0))],frame,hero,.15)
 for i in range(23):
  x=(i-11)*.47
  tube('Time division',[(x,-1.7,-.11),(x,2.2,-.11)],.007,chrome,hero)
 for i in range(7):
  y=-1.71+i*.65
  tube('Grid line',[(-5.25,y,-.11),(5.25,y,-.11)],.009,white if i==3 else chrome,hero)
 for band in range(3):
  items=[]
  for k in range(111):
   x=(k-55)*.091
   env=.28+.48*(1+sin(x*2.3+1.3*band))*.5+.21*cos(3.63*x)**2
   h=.07+env*(.18+.72*abs(sin(x*6+band*.34)))
   items.append(((x,.48-band*.34,-.04+band*.081),(.039,h,.074),(0,0,0)))
  signal=boxes('Signal amplitude',items,[fire,light,white][band],hero,.01)
  for j in range(19):
   signal.scale.y=.70+.31*sin(band+j*.85);at(signal,'scale',n*j/18)
 playhead=tube('Playhead',[(0,-1.64,.265),(0,2.15,.265)],.024,white,hero)
 playhead.location.x=-5;at(playhead,'location',1)
 playhead.location.x=5;at(playhead,'location',n)
 label('Upper track','VIDEO  /  CUT',(-4.84,1.62,.095),.25,white)
 label('Lower track','AUDIO  /  WAVEFORM',(-4.84,-1.36,.095),.25,white)
 for i,x in enumerate([-2.8,.44,3.04]):
  event=boxes('Frame marker',[((x,1.24,.082),(.46,.40,.09),(0,0,0))],light if i%2 else fire,hero,.045)
  t=(x+5)/10
  for f,z in [(t-.075,.25),(t-.005,1.36),(t+.085,.25)]:
   event.scale.z=z;at(event,'scale',n*f)
if path_name=='code':
 # A short editing sequence on the left, with the corresponding build on the right.
 panel=mat('Editor panel',(.023,.012,.003),.20,.42,.40)
 boxes('Editor', [((-3,.70,-.31),(4.35,3.42,.25),(0,0,0))],panel,hero,.09)
 tube('Editor top',[(-5.05,1.9,-.17),(-.98,1.9,-.17)],.014,fire,hero)
 label('Editor heading','BLENDER  /  MOTION',(-4.99,2.06,-.14),.21,white)
 rows=[('01','camera.track(target)'),('02','light.fade_in()'),('03','scene.render()')]
 for i,(number,line) in enumerate(rows):
  y=1.32-.74*i
  label('Line number',number,(-4.95,y,-.13),.22,light)
  label('Motion command',line,(-4.38,y,-.13),.25,white)
 cursor=boxes('Active line',[((-4.98,0,-.08),(.042,.36,.078),(0,0,0))],fire,hero)
 for i in range(3):
  cursor.location.y=1.39-.74*i;at(cursor,'location',1+i*n/3)
 for i in range(9):
  y=.7+.21*i
  panelpart=boxes('Mechanical filter',[((0,0,0),(1.64,.16,1.54),(0,0,0))],chrome,hero,.046)
  for t in [0,.25,.67,1]:
   panelpart.location=(2.7+.24*i*(1-t),y-1.4,1.6*(1-t)-.13*i)
   panelpart.rotation_euler=(.26+.32*t,.41,.54*t+i*.26);at(panelpart,'location',n*t);at(panelpart,'rotation_euler',n*t)
  tube('Build markers',[(.65,y-1.4,-.8),(4.67,y-1.4,-.8)],.014,fire if i%2 else light,hero)
if (scene=='city' and path_name!='code') or scene=='grid':
 for i in range(12):
  g=obj('Rack',None,hero,(0,-1.5,-i*.65))
  bars=[];lights=[]
  for j in range(25):
   h=rng.uniform(.15,2.6)
   x=(j-12)*.43
   bars.append(((x,h/2,0),(.35,h,.42),(0,0,0)))
   lights.append(((x,h,0),(.33,.035,.42),(0,0,0)))
  boxes('Compute',bars,dark,g,.025);boxes('Signal',lights,fire if i%3==0 else light,g)
  tube('City plan', [(-6,.01,0),(6,.01,0)],.012,light,g)
  for j in range(9):
   g.scale.y=.82+.47*cos(j*.79-.8*i);at(g,'scale',n*j/8)
if path_name=='process':
 board=mat('Graphite display',(.012,.032,.045),.33,.42,.27)
 boxes('Progress board',[((0,.41,-.32),(10.95,4.1,.17),(0,0,0))],board,hero,.17)
 for y in [-1,.15,1.35,2.35]:
  tube('Row rule',[(-5.28,y,-.21),(5.28,y,-.21)],.012,chrome,hero)
 label('Panel title','CODEX  /  LONG RUNNING TASK',(-4.97,1.72,-.12),.32,white)
 line=[(-4.15,.59,-.08),(-.31,.59,-.08),(3.61,.59,-.08)]
 tube('Path',[(x,.06,-.08) for x,_,_ in line],.016,light,hero)
 for i,name in enumerate(['TRY','CHECK','REFINE']):
  x=line[i][0]
  plate=boxes('Milestone',[((x,.58,-.18),(1.39,.77,.11),(0,0,0))],board,hero,.13)
  label('Milestone label',name,(x-.51,.49,-.045),.22,white)
  marker=obj('Milestone light',parent=hero,pos=(x,1.11,.04))
  tile=boxes('Milestone edge',[((0,0,0),(1.42,.075,.13),(0,0,0))],light,marker,.02)
  for t,size in [(0,.02),(i/3+.03,.07),(i/3+.12,1),(1,1)]:
   tile.scale.x=size;at(tile,'scale',n*t)
 primary=((-4.55,-.47,.04),(4.82,-.47,.04))
 tube('Timeline base',primary,.022,chrome,hero)
 progress=boxes('Progress bar',[((0,-.47,.10),(1,.055,.10),(0,0,0))],fire,hero)
 for t in [0,.35,.73,1]:
  progress.scale.x=.08+t*9.4;progress.location.x=-4.55+progress.scale.x/2
  at(progress,'scale',n*t);at(progress,'location',n*t)
if scene=='vortex' and path_name!='process':
 for i in range(14):
  u=obj('Gate',None,hero)
  r=2.36+.32*sin(i*.9)
  def portal(radius):
   return [(radius*sin(j*pi/3),radius*cos(j*pi/3),0) for j in range(6)]
  tube('Portal structure',portal(r),.068,chrome,u,True)
  tube('Portal light',portal(r-.087),.019,fire if i%3==0 else light,u,True)
  spin(u,(.035,.04,.25),(-.025,-.04,i*.07))
  for t in [0,1]:
   u.location=(0,0,3-i*1.48+8*t);at(u,'location',n*t)
 for i in range(6):
  t=i*tau/6
  tube('Flight path',[(2.87*cos(t),2.87*sin(t),-19),(2.87*cos(t),2.87*sin(t),8)],.012,light if i%4 else white,hero)
if scene in ('burst','prism') or (p['physics'] and scene=='orbit'):
 # Ballistic shards under gravity with a single damped bounce.
 for i in range((12 if scene=='prism' else 38) if p['physics'] else 8):
  t=i*2.399963;rad=rng.uniform(.07,.235)
  shard=boxes('Shard',[((0,0,0),(rad,rad*.75,rad*rng.uniform(1.2,3.6)),(0,0,0))],rng.choice([chrome,dark,chrome,light,fire]),hero,.013)
  spin(shard,(t%3,2,t%5),(t,.4*i,.3*i))
  v=rng.uniform(2.2,5.1);gravity=3.8 if p['physics'] else 0
  for j in range(17):
   f=j/16;age=f+.11;d=1.42+v*age
   y=d*sin(t)-.5*gravity*age*age
   if y< -2.7:y=-2.7+(-2.7-y)*.54
   shard.location=(cos(t)*d,y,sin(i*1.74)*age*3);at(shard,'location',f*n)
if p['particles']:
 for group in range(4):
  v=[];f=[]
  for i in range(group,round(p['particles']*density),4):
   t=rng.random()*tau;r=1.85+7*rng.random()**2
   x=r*cos(t);y=r*sin(t);z=rng.uniform(-9,4)
   s=rng.uniform(.002,.013)*(1.65 if group==0 else 1);j=len(v)
   v.extend([(x-s,y,z),(x,y+s,z),(x+s,y,z),(x,y-s,z)])
   f.append((j,j+1,j+2,j+3))
  if v:
   o=mesh('Stardust',v,f,[fire,light,white,light][group],rig)
   spin(o,(.07,.09,(.1+.1*group)*power))
   for t in [0,.25,1]:
    s=.68+(.32+.27*t)*power if t else .68
    o.scale=(s,s,s);at(o,'scale',t*n)
if p['impact'] and scene in ('orbit','burst'):
 for i in range(3):
  pulse=ring(1,.012,white if i==0 else light,hero)
  for fr,s in [(1,.02),(2+i*2,.16),(n*.32+i*3,7.6),(n,10)]:
   pulse.scale=(s,s,1);at(pulse,'scale',fr)
if scene in ('orbit','burst'):spin(hero,(.3,.25,1.05*power),(.11,-.1,-.19))
if scene in ('city','grid') and path_name!='code':spin(hero,(.06,.12*power,.02),(-.1,.19,-.08))
if p['camera']=='roll' and p['impact'] and tier==4:
 # Separate arcs and light streaks move past the lens during each bank.
 streaks=obj('Transition streaks',parent=rig,pos=(0,0,1.8))
 for i in range(22):
  angle=i*2.39996
  radius=rng.uniform(3.35,7.5)
  z=rng.uniform(-.8,4.3)
  length=rng.uniform(.09,.6)
  trace=[((radius+.39*j/8)*cos(angle+length*j/8),
          (radius+.39*j/8)*sin(angle+length*j/8),z+1.25*j/8) for j in range(9)]
  tube('Light streak',trace,rng.uniform(.009,.024),[light,fire,white][i%3],streaks)
 for t,size,z in [(0,.8,4.6),(.17,1.5,-1),(.71,2,-3),(.93,1.3,-1),(1,.7,3.9)]:
  streaks.location.z=z
  streaks.scale=(size,size,1)
  streaks.rotation_euler.z=t*.93+1.1*sin(pi*t)
  at(streaks,'location',t*n);at(streaks,'scale',t*n);at(streaks,'rotation_euler',t*n)
S.use_nodes=True
nt=S.node_tree;nt.nodes.clear()
src=nt.nodes.new('CompositorNodeRLayers');glow=nt.nodes.new('CompositorNodeGlare')
glow.glare_type='FOG_GLOW';glow.quality='HIGH';glow.size=7
out=nt.nodes.new('CompositorNodeComposite');nt.links.new(src.outputs[0],glow.inputs[0]);nt.links.new(glow.outputs[0],out.inputs[0])
for area in b.context.screen.areas:
 if area.type=='VIEW_3D':area.spaces.active.region_3d.view_perspective='CAMERA';area.spaces.active.overlay.show_overlays=False
# Ease the final camera move and animated geometry to a stop before the fade.
# Sample only the tail; earlier keys and intermediate cuts keep their timing.
if p.get('outro'):
 end=n-5
 start=max(1,end-72)
 for action in D.actions:
  for curve in action.fcurves:
   if len(curve.keyframe_points)<2:continue
   values=[]
   for frame in range(start,n+1):
    u=min(1,(frame-start)/(end-start))
    values.append(curve.evaluate(start+(n-start)*u*(1+u-u*u)))
   for k in reversed(range(len(curve.keyframe_points))):
    point=curve.keyframe_points[k]
    if point.co.x>=start:curve.keyframe_points.remove(point,fast=True)
   curve.update()
   for frame,value in enumerate(values,start):
    curve.keyframe_points.insert(frame,value,options={'FAST'}).interpolation='LINEAR'
   curve.update()
S.frame_set(1)
if p['saveBlend']:
 b.context.preferences.filepaths.save_version=0
 b.ops.wm.save_as_mainfile(filepath=str(base/'scene.blend'))
# Render the fixed frame range; frames are resumable.
R.use_overwrite=False
b.ops.render.render(animation=True)
