"""Create the built-in 3D stages and sample their common Y-up camera track."""
import argparse
import json
import math
import struct
from pathlib import Path

FPS = 24
COLORS = {
    "floor": (0.13, 0.20, 0.27, 1),
    "stripe": (0.91, 0.56, 0.13, 1),
    "pillar": (0.11, 0.29, 0.38, 1),
    "wall": (0.09, 0.15, 0.24, 1),
    "lights": (0.55, 0.78, 0.92, 1),
    "sign": (0.66, 0.15, 0.24, 1),
    "wet": (.072,.11,.18,1),
    "rail": (.34,.43,.56,1),
    "deep": (.032,.061,.13,1),
    "warm": (.94,.62,.28,1),
    "red": (.83,.08,.14,1),
    "neutral": (.25,.28,.35,1),
    "glass": (.14,.39,.5,1),
}
FACES = (
    ((0, 3, 2, 1), (0, 0, -1)), ((4, 5, 6, 7), (0, 0, 1)),
    ((0, 1, 5, 4), (0, -1, 0)), ((3, 7, 6, 2), (0, 1, 0)),
    ((0, 4, 7, 3), (-1, 0, 0)), ((1, 2, 6, 5), (1, 0, 0)),
)


def stage_boxes(name):
    if name == "nightPlatform":
        yield from night_platform()
        return
    if name not in ("platform", "stage", "tunnel"):
        raise ValueError("Unknown built-in stage")
    yield "floor", (0, -0.35, -7), (10, .7, 29), False
    yield "wall", (0, 3, -21), (10, 6, .5), False
    for z in (3, -2, -7, -12, -17):
        yield "pillar", (-3.2, 2, z), (.42, 4, .55), z == 3
        yield "pillar", (3.4, 2, z - 1.2), (.45, 4, .55), False
        yield "lights", (.65, 3.85, z), (3.5, .16, .23), False
    yield "sign", (-2.5, 2.8, -4.2), (1.75, .58, .16), False
    yield "lights", (-2.2, 2.8, -4.11), (.7, .08, .025), False
    if name == "platform":
        yield "stripe", (-1.8, .01, -7), (.13, .025, 27), False
        yield "stripe", (2.5, .01, -11), (.08, .025, 17), False
        yield "wall", (6.1, -.55, -7), (2.9, .55, 27), False
    elif name == "stage":
        yield "stripe", (0, .08, -11), (6.8, .16, 4), False
        yield "sign", (2.1, 1.2, -17), (.45, 2.4, 2.2), False
    else:
        yield "wall", (-5.2, 2, -7), (.4, 4, 29), False
        yield "wall", (5.2, 2, -7), (.4, 4, 29), False


def night_platform():
    yield "deep",(0,-.38,-8),(34,.4,72),False
    yield "wet",(0,-.21,-7),(9.4,.42,58),False
    yield "deep",(-2.2,4.42,-9),(15,.3,60),False
    yield "wall",(-6,1.95,-11),(.35,4,64),False
    for x in (-4.1,4.15):
        yield "stripe",(x,.01,-6),(.17,.035,55),False
        yield "neutral",(x+.23,.01,-6),(.04,.025,55),False
    for z in range(-32,31,4):
        for x in (-4.8,4.43):
            yield "wall",(x,2.05,z),(.55,4.1,.68),False
            yield "glass",(x+(.3 if x<0 else -.3),2.8,z),(.05,1.0,.44),False
            yield "deep",(x,.15,z),(.84,.3,.9),False
        yield "neutral",(0,4.08,z),(13,.26,.34),False
        yield "rail",(0,3.87,z),(13,.04,.14),False
        yield "lights",(1.9,3.84,z+.45),(2.5,.11,.16),False
        yield "warm",(-2.85,3.71,z-1.11),(1.55,.13,.23),False
        yield "sign",(-4.13,2.44,z+.93),(.09,.39,1.45),False
        yield "warm",(-4.075,2.44,z+.93),(.018,.043,.85),False
        yield "glass",(2.12,.014,z+.54),(.23,.008,1.25),False
        yield "deep",(0,.009,z+.95),(8.2,.008,.026),False
    for x in (5.3,6.75,8.2,9.65):
        yield "rail",(x,-.01,-6),(.10,.12,70),False
    for z in range(-36,30,2):
        yield "neutral",(7.5,-.084,z),(5.0,.16,.33),False
    for z in (-30,-19,-9,1,11,21,31):
        yield "wall",(11.5,2.65,z),(.19,5.3,.19),False
        yield "wall",(8.1,5.22,z),(7,.14,.18),False
        yield "red",(11.4,4.4,z),(.14,.22,.2),False
        yield "wall",(16,1.25,z),(4.2,2.5,6.0),False
        for offset in (-1.6,0,1.6):
            yield "warm",(13.85,1.65,z+offset),(.035,.20,.73),False


def stage_glb(path, name, *, foreground="together"):
    payload = bytearray()
    views, accessors, meshes, nodes = [], [], [], []
    materials = [
        {"name": color, "pbrMetallicRoughness": {"baseColorFactor": value,
          "roughnessFactor": .85, "metallicFactor": 0},
         **({"emissiveFactor": list(value[:3])} if color in ("lights","warm","red") else {})}
        for color, value in COLORS.items()
    ]

    def accessor(values, component_type, shape, target, *, bounds=False):
        index = len(views)
        flat = [item for value in values for item in value]
        data = struct.pack("<" + ("f" if component_type == 5126 else "H") * len(flat), *flat)
        views.append({"buffer": 0, "byteOffset": len(payload), "byteLength": len(data), "target": target})
        payload.extend(data)
        payload.extend(b"\x00" * (-len(payload) % 4))
        measure = ({"min": [min(axis) for axis in zip(*values)],
                    "max": [max(axis) for axis in zip(*values)]} if bounds else {})
        accessors.append({"bufferView": index, "componentType": component_type,
                          "count": len(values), "type": shape, **measure})
        return index

    for color, center, size, front in stage_boxes(name):
        if foreground == "only" and not front or foreground == "separate" and front:
            continue
        signs = ((-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),
                 (-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1))
        corners = [tuple(o+d*s/2 for o, d, s in zip(center, sign, size)) for sign in signs]
        points, normals, indices = [], [], []
        for face, normal in FACES:
            base = len(points)
            points.extend(corners[index] for index in face)
            normals.extend([normal] * 4)
            indices.extend((base+i,) for i in (0, 1, 2, 0, 2, 3))
        attributes = {"POSITION": accessor(points, 5126, "VEC3", 34962, bounds=True),
                      "NORMAL": accessor(normals, 5126, "VEC3", 34962)}
        mesh = {"primitives": [{"attributes": attributes,
                "indices": accessor(indices, 5123, "SCALAR", 34963),
                "material": list(COLORS).index(color)}]}
        nodes.append({"name": color, "mesh": len(meshes)})
        meshes.append(mesh)
    doc = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}],
           "nodes": nodes, "meshes": meshes, "materials": materials, "buffers": [{"byteLength": len(payload)}],
           "bufferViews": views, "accessors": accessors}
    body = json.dumps(doc, ensure_ascii=True, separators=(",", ":")).encode()
    body += b" " * (-len(body) % 4)
    header = struct.pack("<4sII", b"glTF", 2, 28 + len(body) + len(payload))
    path.write_bytes(header + struct.pack("<I4s", len(body), b"JSON") + body +
                     struct.pack("<I4s", len(payload), b"BIN\x00") + payload)


def matched_camera(frames, points, ratio, anchor=None):
    """Interpolate source-video measurements as one camera in the stage's Y-up space."""
    segment=0
    base=(0,1.55,0)
    if anchor is not None:
        from city_camera import y_up
        base=tuple(a+b for a,b in zip(base,y_up(anchor)))
    result=[]
    for frame in range(frames):
        while segment+1<len(points)-1 and frame>points[segment+1]["frame"]:
            segment+=1
        left,right=points[segment:segment+2]
        phase=(frame-left["frame"])/(right["frame"]-left["frame"])
        def numeric(key):
            return left[key]+phase*(right[key]-left[key])
        pivot=base
        if "offset" in left or "offset" in right:
            from city_camera import y_up
            vector=tuple(a+phase*(b-a) for a,b in zip(left.get("offset",(0,0,0)),right.get("offset",(0,0,0))))
            pivot=tuple(a+b for a,b in zip(base,y_up(vector)))
        yaw,pitch=math.radians(numeric("yaw")),math.radians(numeric("pitch"))
        radius,fov=numeric("radius"),numeric("fov")
        cy,sy,cp,sp=math.cos(yaw),math.sin(yaw),math.cos(pitch),math.sin(pitch)
        eye=tuple(a+radius*b for a,b in zip(pivot,(sy*cp,sp,cy*cp)))
        right_vector=(cy,0,-sy)
        up_vector=(-sy*sp,cp,-cy*sp)
        half=radius*math.tan(math.radians(fov/2))
        sx,sy=-2*half*ratio*numeric("shiftX"),2*half*numeric("shiftY")
        aim=tuple(a+sx*b+sy*c for a,b,c in zip(pivot,right_vector,up_vector))
        result.append({"frame":frame,"eye":eye,"target":aim,"up":(0,1,0),"verticalFovDeg":fov})
    return result


def camera_frames(frames, move, travel, fov, *, vertical=False, track=None, ratio=16/9, anchor=None):
    if move=="match":
        return matched_camera(frames,track,ratio,anchor)
    base_eye = (0, 1.9, 7.1 if vertical else 6.3)
    base_aim = (0, 1.3, -6)
    track = []
    for frame in range(frames):
        phase = frame / max(1, frames-1)
        offset = travel * (phase * phase * (3 - 2 * phase))
        eye, aim = base_eye, base_aim
        if move == "truck":
            eye = (base_eye[0] + offset, *base_eye[1:])
            aim = (base_aim[0] + offset, *base_aim[1:])
        elif move == "dolly":
            eye = (*base_eye[:2], base_eye[2] - offset)
        elif move == "orbit":
            radius = base_eye[2] - base_aim[2]
            angle = offset / radius
            eye = (radius*math.sin(angle), base_eye[1], base_aim[2]+radius*math.cos(angle))
        track.append({"frame": frame, "eye": eye, "target": aim, "up": (0, 1, 0), "verticalFovDeg": fov})
    return track


def write_scene(directory, *, stage, frames, width, height, move, travel, fov, foreground, renderer,
                track=None, solved=None, city=None, environment=None, physika=None, preview=False, anchor=None):
    directory.mkdir(parents=True, exist_ok=True)
    modern = stage in {"ruinedCity","customGlb"}
    if not modern:
        stage_glb(directory/"stage.glb", stage, foreground=foreground)
    if solved is not None:
        camera=solved
    elif stage=="ruinedCity" and move!="match":
        from city_camera import city_camera
        camera=city_camera(frames,move,travel,fov)
    else:
        camera=camera_frames(frames,move,travel,fov,vertical=height>width,track=track,ratio=width/height,anchor=anchor)
    request = {"stage":stage if modern else "stage.glb", "camera": camera, "fps": FPS, "frames": frames,
               "width": width, "height": height, "transparent": foreground == "only"}
    if modern:
        request.update(city=city, environment=environment, foreground=foreground, physika=physika,
                       preview=preview, solved=solved is not None)
    (directory/"blender.json").write_text(json.dumps(request,allow_nan=False), encoding="utf-8")
    if modern:
        return
    keys = [{"frame": row["frame"], "pos": row["eye"], "target": row["target"],
             "fov_deg": row["verticalFovDeg"]} for row in camera]
    formframe = {"op": "shot", "model": "stage.glb", "format": "png_seq", "output": "formframe",
                 "fps": FPS, "width": width, "height": height, "start_frame": 0, "end_frame": frames-1,
                 "camera": {**{k: v for k, v in keys[0].items() if k != "frame"}, "up": [0, 1, 0]},
                 "camera_keys": keys, "renderer": renderer}
    (directory/"formframe.json").write_text(json.dumps(formframe), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("--stage", choices=("platform", "stage", "tunnel", "nightPlatform"), default="platform")
    parser.add_argument("--frames", type=int, default=12)
    parser.add_argument("--width", type=int, default=320)
    parser.add_argument("--height", type=int, default=180)
    parser.add_argument("--move", choices=("hold", "truck", "dolly", "orbit"), default="truck")
    parser.add_argument("--travel", type=float, default=.6)
    parser.add_argument("--fov", type=float, default=40)
    parser.add_argument("--foreground", choices=("together", "only", "separate"), default="together")
    parser.add_argument("--renderer", choices=("cpu", "gpu", "auto"), default="cpu")
    settings = vars(parser.parse_args())
    directory = settings.pop("directory")
    if not (1 <= settings["frames"] <= 7200 and 64 <= settings["width"] <= 1920 and 64 <= settings["height"] <= 1920):
        parser.error("Frame count or resolution is out of range")
    if not (18 <= settings["fov"] <= 75 and 0 <= settings["travel"] <= 12):
        parser.error("Camera settings are out of range")
    write_scene(directory, **settings)


if __name__ == "__main__":
    main()
