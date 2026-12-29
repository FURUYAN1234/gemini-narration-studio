"""Optional 3D resources for the two independent video skills. Python 3.10+."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import urllib.request
import zipfile

ROOT = Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local/share") / "FURU" / "3D"
CATALOG = json.loads(Path(__file__).with_name("tools.json").read_text(encoding="utf8"))


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            h.update(block)
    return h.hexdigest()


def target(key):
    return ROOT / "tools" / key / CATALOG[key]["version"]


def verify(key):
    folder = target(key)
    if not folder.exists():
        return "missing"
    try:
        files = json.loads((folder / ".inventory.json").read_text(encoding="utf8"))
        if not files or not (folder / CATALOG[key]["entry"]).is_file():
            return "damaged"
        for rel, expected in files.items():
            f = folder / rel
            if not f.resolve().is_relative_to(folder.resolve()) or not f.is_file() or digest(f) != expected:
                return "damaged"
        return "verified"
    except (OSError, ValueError, AttributeError, TypeError):
        return "damaged"


def fetch(item, dest, cache):
    size = item["bytes"]
    source = (cache / item["name"]).open("rb") if cache else urllib.request.urlopen(item["url"], timeout=90)
    with source, dest.open("xb") as out:
        if not cache and not source.geturl().startswith("https://"):
            raise ValueError("HTTPS required")
        for block in iter(lambda: source.read(1048576), b""):
            if out.tell() + len(block) > size:
                raise ValueError("Unexpected size")
            out.write(block)
    if dest.stat().st_size != size or digest(dest) != item["sha256"]:
        raise ValueError("Size or SHA-256 mismatch: " + item["name"])


def unpack(archive, folder, strip):
    with zipfile.ZipFile(archive) as z:
        for info in z.infolist():
            name = info.filename
            parts = name.rstrip("/").split("/")
            if (":" in name or "\\" in name or any(p in ("", ".", "..") for p in parts)
                    or stat.S_ISLNK(info.external_attr >> 16)):
                raise ValueError("Unsafe ZIP entry")
            if info.is_dir():
                continue
            path = folder.joinpath(*parts[strip:])
            if not path.resolve().is_relative_to(folder.resolve()):
                raise ValueError("Outside installation directory")
            path.parent.mkdir(parents=True, exist_ok=True)
            with z.open(info) as src, path.open("xb") as out:
                shutil.copyfileobj(src, out)


def install(key, cache):
    status = verify(key)
    dest = target(key)
    if status == "verified":
        print("Reused", dest)
        return
    if status != "missing":
        raise ValueError(f"Check or move the damaged folder first: {dest}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    spec = CATALOG[key]
    size = sum(i["bytes"] for i in spec["files"])
    print(key, size, "bytes", flush=True)
    if shutil.disk_usage(dest.parent).free < 2 * size + 100_000_000:
        raise ValueError("Insufficient free disk space")
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        stage = Path(temp) / "payload"
        stage.mkdir()
        for item in spec["files"]:
            if "strip" in spec:
                archive = Path(temp) / "source.zip"
                fetch(item, archive, cache)
                unpack(archive, stage, spec["strip"])
            else:
                f = stage / item["name"]
                f.parent.mkdir(parents=True, exist_ok=True)
                fetch(item, f, cache)
        if not (stage / spec["entry"]).is_file():
            raise ValueError("Incomplete package")
        files = {p.relative_to(stage).as_posix(): digest(p) for p in stage.rglob("*") if p.is_file()}
        (stage / ".inventory.json").write_text(json.dumps(files, sort_keys=True), encoding="utf8")
        stage.rename(dest)
    print("Prepared", dest)


def sample():
    if (os.name != "nt" or verify("sculta") != "verified" or
            digest(target("sculta") / "sculta.exe") != CATALOG["sculta"]["executable"]):
        raise ValueError("Install sculta on Windows x64 first")
    out = ROOT / "media"
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as temp:
        work = Path(temp)
        model = work / "flange.sculta"
        model.write_text('units("mm")\nflange = cyl(32,8,segs=96) | cut(cyl(11,14,segs=64))'
                         + ''.join(f' | cut(cyl(3,14),at=({x},{y},0))' for x,y in [(22,0),(-22,0),(0,22),(0,-22)])
                         + ' | mat("steel",color=(0.25,0.45,0.65),metallic=0.65,roughness=0.32)\n', encoding="ascii")
        subprocess.run([target("sculta") / "sculta.exe", "eval", "--strict", "--no-fs",
                        "--out", "flange.glb", "--render", "flange.png", "--size", "1024",
                        "--view", "iso", model], cwd=work, timeout=90, check=True)
        for ext, magic in [("glb", b"glTF"), ("png", b"\x89PNG")]:
            path = work / ("flange." + ext)
            if path.stat().st_size < 256 or path.read_bytes()[:4] != magic:
                raise ValueError("Invalid output")
        result = out / ("flange-" + work.name)
        work.rename(result)
    print(result)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("action", choices=["status", "install", "sample"], nargs="?", default="status")
    p.add_argument("tool", nargs="?", choices=sorted(CATALOG))
    p.add_argument("--cache", type=Path, help="Use pre-downloaded official files, with the same checks")
    args = p.parse_args()
    if args.action == "install":
        if not args.tool:
            p.error("Select one tool")
        install(args.tool, args.cache)
    elif args.action == "sample":
        sample()
    else:
        for key in ([args.tool] if args.tool else CATALOG):
            print(key, verify(key), sum(i["bytes"] for i in CATALOG[key]["files"]), "bytes", target(key))


if __name__ == "__main__":
    main()
