#!/usr/bin/env python3
"""Esegue Depth Anything 3 (DA3) su una cartella di fotogrammi e salva i risultati su file.

    scene.glb           nuvola di punti colorata + posizioni della fotocamera (Blender, MeshLab, viewer web)
    camera_poses.json   posizione e matrice camera->mondo di ogni fotogramma
    predictions.npz     profondità, confidenza, estrinseci e intrinseci (solo per un pezzo unico)
    summary.json        riepilogo (modello, fotogrammi usati, pezzi, GPU)

Due modi:
  * pochi fotogrammi (<= --chunk): un'unica passata, come sempre;
  * molti fotogrammi: il video si SPEZZA in pezzi sovrapposti, i pezzi si distribuiscono sulle GPU disponibili
    (su Kaggle sono due T4: due processi in parallelo), poi si UNISCONO in un'unica scena allineando le camere dei
    fotogrammi in comune. Così la memoria per pezzo è piccola e la lunghezza del video non è più un limite.

Se la memoria della GPU finisce, si riprova da soli con risoluzione più bassa (pezzi) o con meno fotogrammi (passata unica).

Uso:  python da3_runner.py --repo /percorso/Depth-Anything-3 --images foto/ --out risultati/ --model large
"""
import argparse
import importlib.abc
import importlib.machinery
import json
import math
import os
import struct
import subprocess
import sys
import traceback
import types

MODELS = {"large": "depth-anything/DA3-LARGE-1.1", "base": "depth-anything/DA3-BASE", "small": "depth-anything/DA3-SMALL"}
OPTIONAL = ("open3d", "moviepy", "evo", "e3nn", "pycolmap", "plyfile", "pillow_heif", "gsplat", "fastapi", "uvicorn", "typer")
IMG_EXT = (".jpg", ".jpeg", ".png")


class _Missing(object):
    """Segnaposto per librerie facoltative non installate: importarle non dà errore, usarle sì (con un messaggio chiaro)."""
    _name = "?"

    def __init__(self, *a, **k):
        raise ImportError("la libreria facoltativa «%s» non è installata (non serve per questo lavoro)" % self._name)


class _MissingModule(types.ModuleType):
    __path__ = []

    def __getattr__(self, item):
        if item.startswith("__"):
            raise AttributeError(item)
        return type(item, (_Missing,), {"_name": self.__name__})


class _Finder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def __init__(self, roots):
        self.roots = set(roots)

    def find_spec(self, fullname, path=None, target=None):
        if fullname.split(".")[0] in self.roots:
            return importlib.machinery.ModuleSpec(fullname, self, is_package=True)
        return None

    def create_module(self, spec):
        return _MissingModule(spec.name)

    def exec_module(self, module):
        pass


def install_shims():
    """DA3 importa alcune librerie solo per funzioni che qui non servono (video 3DGS, COLMAP…): se mancano non è un problema."""
    import numpy
    if not hasattr(numpy, "math"):
        numpy.math = math                       # numpy 2: «from numpy import math» non esiste più
        sys.modules.setdefault("numpy.math", math)
    missing = []
    for name in OPTIONAL:
        try:
            __import__(name)
        except Exception:
            missing.append(name)
    try:                                        # xformers non c'è su Kaggle: serve solo ai modelli «giant» (SwiGLU)
        import xformers.ops  # noqa: F401
    except Exception:
        import torch.nn as nn
        fake = types.ModuleType("xformers")
        ops = types.ModuleType("xformers.ops")

        class _Fake(nn.Module):
            def __init__(self, *a, **k):
                super().__init__()

            def forward(self, x):
                return x

        ops.SwiGLU = _Fake
        ops.MemoryEfficientAttention = _Fake
        ops.flash_attention = lambda *a, **k: None
        ops.unbind = lambda *a, **k: None
        fake.ops = ops
        sys.modules["xformers"] = fake
        sys.modules["xformers.ops"] = ops
    if missing:
        sys.meta_path.append(_Finder(missing))
    return missing


def pick_frames(paths, n_max):
    """Al massimo n_max fotogrammi, distribuiti in modo uniforme (si mantiene sempre il primo e l'ultimo)."""
    if n_max <= 0 or len(paths) <= n_max:
        return list(paths)
    if n_max == 1:
        return [paths[len(paths) // 2]]
    step = (len(paths) - 1) / float(n_max - 1)
    return [paths[int(round(i * step))] for i in range(n_max)]


def is_oom(exc):
    return "out of memory" in ("%s %s" % (type(exc).__name__, exc)).lower()


def clear_cuda():
    try:
        import gc
        import torch
        gc.collect()
        torch.cuda.empty_cache()
    except Exception:
        pass


# ---------------------------------------------------------------- pose / file di uscita
def save_poses(out, extrinsics, intrinsics, depth, conf):
    import numpy as np
    ext = np.asarray(extrinsics, dtype=np.float64)
    w2c = np.zeros((ext.shape[0], 4, 4))
    w2c[:, :3, :4] = ext[:, :3, :4]
    w2c[:, 3, 3] = 1.0
    c2w = np.linalg.inv(w2c)
    poses = [{"frame": i, "position": c2w[i, :3, 3].tolist(), "camera_to_world": c2w[i].tolist()} for i in range(len(c2w))]
    with open(os.path.join(out, "camera_poses.json"), "w") as f:
        json.dump({"convention": "camera_to_world", "frames": poses}, f)
    arrays = {"depth": np.asarray(depth), "extrinsic": ext, "intrinsic": np.asarray(intrinsics)}
    if conf is not None:
        arrays["conf"] = np.asarray(conf)
    np.savez_compressed(os.path.join(out, "predictions.npz"), **arrays)
    return {k: list(v.shape) for k, v in arrays.items()}


# ---------------------------------------------------------------- unione dei pezzi
def plan_chunks(n, chunk, overlap):
    """[(inizio, fine)] pezzi di al massimo `chunk` fotogrammi, sovrapposti di `overlap`; l'ultimo non è mai più piccolo di overlap+2."""
    overlap = max(3, min(overlap, chunk - 2))
    out, start = [], 0
    while True:
        end = min(start + chunk, n)
        out.append((start, end))
        if end >= n:
            break
        start = end - overlap
    if len(out) > 1 and out[-1][1] - out[-1][0] < overlap + 2:      # coda troppo corta: si fonde con il pezzo precedente
        out[-2] = (out[-2][0], out[-1][1])
        out.pop()
    return out


def pose_align(prev, cur_rot, cur_cen):
    """Similitudine (s, R, t) che porta le camere di un pezzo nel sistema già costruito, usando i fotogrammi in comune.
    Si usano orientamento E posizione delle camere: funziona anche se la camera si muove in linea retta."""
    import numpy as np
    Rg = np.stack([p[0] for p in prev]); Cg = np.stack([p[1] for p in prev])
    M = sum(Rg[i] @ cur_rot[i].T for i in range(len(Rg)))
    U, _S, Vt = np.linalg.svd(M)
    R = U @ np.diag([1.0, 1.0, np.sign(np.linalg.det(U @ Vt))]) @ Vt
    mg, ml = Cg.mean(0), cur_cen.mean(0)
    sg, sl = np.linalg.norm(Cg - mg, axis=1).mean(), np.linalg.norm(cur_cen - ml, axis=1).mean()
    s = sg / sl if sl > 1e-12 and sg > 1e-12 else 1.0
    t = mg - s * (R @ ml)
    err = np.linalg.norm((s * (R @ cur_cen.T)).T + t - Cg, axis=1)
    return s, R, t, float(err.mean() / max(sg, 1e-12))


def unproject(depth, K, Rc, C):
    """Punti 3D (H*W,3) nel sistema locale del pezzo, da una mappa di profondità e dalla camera (camera->mondo)."""
    import numpy as np
    H, W = depth.shape
    v, u = np.mgrid[0:H, 0:W]
    x = (u - K[0, 2]) / K[0, 0] * depth
    y = (v - K[1, 2]) / K[1, 1] * depth
    cam = np.stack([x, y, depth], -1).reshape(-1, 3)
    return cam @ Rc.T + C


def write_glb(path, points, colors, cam_path=None):
    """File .glb minimo (nuvola di punti colorata + linea con il percorso della camera), senza librerie esterne."""
    import numpy as np
    pts = np.ascontiguousarray(points, dtype="<f4")
    rgba = np.ascontiguousarray(np.concatenate([colors.astype("<u1"), np.full((len(colors), 1), 255, "<u1")], 1))
    blobs = [pts.tobytes(), rgba.tobytes()]
    views = [{"buffer": 0, "byteOffset": 0, "byteLength": len(blobs[0]), "target": 34962},
             {"buffer": 0, "byteOffset": len(blobs[0]), "byteLength": len(blobs[1]), "target": 34962, "byteStride": 4}]
    acc = [{"bufferView": 0, "componentType": 5126, "count": len(pts), "type": "VEC3",
            "min": pts.min(0).tolist(), "max": pts.max(0).tolist()},
           {"bufferView": 1, "componentType": 5121, "normalized": True, "count": len(pts), "type": "VEC4"}]
    prims = [{"attributes": {"POSITION": 0, "COLOR_0": 1}, "mode": 0}]
    if cam_path is not None and len(cam_path) > 1:
        cp = np.ascontiguousarray(cam_path, dtype="<f4")
        off = len(blobs[0]) + len(blobs[1])
        blobs.append(cp.tobytes())
        views.append({"buffer": 0, "byteOffset": off, "byteLength": len(blobs[2]), "target": 34962})
        acc.append({"bufferView": 2, "componentType": 5126, "count": len(cp), "type": "VEC3",
                    "min": cp.min(0).tolist(), "max": cp.max(0).tolist()})
        prims.append({"attributes": {"POSITION": 2}, "mode": 3})
    binary = b"".join(blobs)
    binary += b"\0" * (-len(binary) % 4)
    doc = {"asset": {"version": "2.0", "generator": "GPU Pool"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
           "meshes": [{"primitives": prims}], "accessors": acc, "bufferViews": views, "buffers": [{"byteLength": len(binary)}]}
    js = json.dumps(doc, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    total = 12 + 8 + len(js) + 8 + len(binary)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(binary), 0x004E4942) + binary)


def merge_chunks(workdir, chunks, out, conf_percentile, max_points, log=print):
    """Unisce i risultati dei pezzi in un'unica scena (nel sistema di coordinate del primo pezzo)."""
    import numpy as np
    rng = np.random.RandomState(0)
    known = {}                      # indice globale del fotogramma -> (rotazione camera->mondo, centro) già nel sistema comune
    pts_all, col_all, reports = [], [], []
    budget = max(1000, max_points // max(1, len(chunks)))
    for ch in sorted(chunks, key=lambda c: c["id"]):
        z = np.load(os.path.join(workdir, "chunk_%03d.npz" % ch["id"]))
        ext = z["ext"].astype(np.float64)
        Rc = np.transpose(ext[:, :, :3], (0, 2, 1))                       # camera->mondo del pezzo
        cen = -np.einsum("nij,nj->ni", Rc, ext[:, :, 3])
        idx = [ch["start"] + k for k in range(len(ext))]
        if not known:
            s, R, t, err = 1.0, np.eye(3), np.zeros(3), 0.0
        else:
            shared = [k for k, g in enumerate(idx) if g in known]
            if len(shared) < 2:
                raise RuntimeError("il pezzo %d non ha fotogrammi in comune con i precedenti: impossibile unirlo" % ch["id"])
            s, R, t, err = pose_align([known[idx[k]] for k in shared], Rc[shared], cen[shared])
            if err > 0.25:
                log("[da3] ATTENZIONE: allineamento del pezzo %d incerto (errore %.0f%%)" % (ch["id"], err * 100))
        reports.append({"chunk": ch["id"], "scale": round(float(s), 4), "align_error": round(err, 5)})
        G_rot = np.einsum("ij,njk->nik", R, Rc)
        G_cen = (s * (R @ cen.T)).T + t
        new = [k for k, g in enumerate(idx) if g not in known]
        for k in new:
            known[idx[k]] = (G_rot[k], G_cen[k])
        if not new:
            continue
        depth, conf, K, img = z["depth"][new].astype(np.float32), z["conf"][new].astype(np.float32), z["K"][new], z["img"][new]
        thr = np.percentile(conf, conf_percentile)
        loc_pts, loc_col = [], []
        for j, k in enumerate(new):
            ok = (conf[j] >= thr) & np.isfinite(depth[j]) & (depth[j] > 0)
            if not ok.any():
                continue
            p = unproject(depth[j], K[j], Rc[k], cen[k])[ok.reshape(-1)]
            loc_pts.append((s * (R @ p.T)).T + t)
            loc_col.append(img[j].reshape(-1, 3)[ok.reshape(-1)])
        if loc_pts:
            P, Cc = np.concatenate(loc_pts), np.concatenate(loc_col)
            if len(P) > budget:
                pick = rng.choice(len(P), budget, replace=False)
                P, Cc = P[pick], Cc[pick]
            pts_all.append(P)
            col_all.append(Cc)
    order = sorted(known)
    poses = []
    for g in order:
        Rg, Cg = known[g]
        m = np.eye(4)
        m[:3, :3], m[:3, 3] = Rg, Cg
        poses.append({"frame": g, "position": Cg.tolist(), "camera_to_world": m.tolist()})
    with open(os.path.join(out, "camera_poses.json"), "w") as f:
        json.dump({"convention": "camera_to_world", "frames": poses}, f)
    P = np.concatenate(pts_all) if pts_all else np.zeros((1, 3))
    Cc = np.concatenate(col_all) if col_all else np.zeros((1, 3), np.uint8)
    write_glb(os.path.join(out, "scene.glb"), P, Cc, np.array([known[g][1] for g in order]))
    return {"points": int(len(P)), "frames": len(order), "alignment": reports}


# ---------------------------------------------------------------- lavoratore (un processo per GPU)
def worker_main(a):
    import numpy as np
    install_shims()
    import torch
    from depth_anything_3.api import DepthAnything3
    chunks = json.load(open(a.worker_chunks))
    model = DepthAnything3.from_pretrained(a.model_id).to("cuda" if torch.cuda.is_available() else "cpu")
    gpu = os.environ.get("CUDA_VISIBLE_DEVICES", "-")
    for ch in chunks:
        res = a.process_res
        while True:
            try:
                print("[da3] GPU %s: pezzo %d (%d fotogrammi, risoluzione %d)" % (gpu, ch["id"], len(ch["frames"]), res), flush=True)
                pred = model.inference(ch["frames"], process_res=res, ref_view_strategy="middle")
                break
            except Exception as e:
                if is_oom(e) and res > 280:
                    res = max(280, int(res * 0.78) // 14 * 14)
                    print("[da3] memoria GPU esaurita: riprovo il pezzo %d a risoluzione %d" % (ch["id"], res), flush=True)
                    clear_cuda()
                    continue
                raise
        np.savez_compressed(os.path.join(a.worker_out, "chunk_%03d.npz" % ch["id"]), depth=np.asarray(pred.depth, np.float32),
                            conf=np.asarray(pred.conf, np.float16), ext=np.asarray(pred.extrinsics, np.float32),
                            K=np.asarray(pred.intrinsics, np.float32), img=np.asarray(pred.processed_images, np.uint8), res=res)
        del pred
        clear_cuda()


def count_gpus():
    try:
        return max(1, int(os.environ["GPOOL_GPUS"]))
    except (KeyError, ValueError):
        pass
    try:
        out = subprocess.check_output(["nvidia-smi", "-L"], text=True, timeout=20)
        return max(1, len([l for l in out.splitlines() if l.startswith("GPU ")]))
    except Exception:
        return 1


def run_chunked(a, sel, out, model_id):
    plan = plan_chunks(len(sel), a.chunk, a.overlap)
    chunks = [{"id": i, "start": s, "frames": sel[s:e]} for i, (s, e) in enumerate(plan)]
    work = os.path.join(out, "_chunks")
    os.makedirs(work, exist_ok=True)
    n_work = max(1, min(count_gpus(), len(chunks)))
    print("[da3] %d fotogrammi -> %d pezzi (sovrapposizione %d) su %d GPU in parallelo" % (len(sel), len(chunks), a.overlap, n_work), flush=True)

    def launch(chs, gpu):
        f = os.path.join(work, "chunks_%s_%d.json" % (gpu, len(chs) and chs[0]["id"]))
        json.dump(chs, open(f, "w"))
        env = dict(os.environ)
        if n_work > 1 or gpu != "all":
            env["CUDA_VISIBLE_DEVICES"] = str(gpu) if gpu != "all" else "0"
        cmd = [sys.executable, os.path.abspath(__file__), "--worker", "--repo", a.repo, "--images", a.images, "--out", out,
               "--model-id", model_id, "--model", "custom", "--process-res", str(a.process_res),
               "--worker-chunks", f, "--worker-out", work]
        return subprocess.Popen(cmd, env=env)

    procs = [(g, launch([c for c in chunks if c["id"] % n_work == g], g)) for g in range(n_work)]
    failed = []
    for g, p in procs:
        if p.wait() != 0:
            failed.append(g)
    if failed:                                  # un lavoratore è caduto: i suoi pezzi si rifanno uno alla volta sulla prima GPU
        redo = [c for c in chunks if c["id"] % n_work in failed and not os.path.exists(os.path.join(work, "chunk_%03d.npz" % c["id"]))]
        print("[da3] lavoratore caduto: rifaccio %d pezzi sulla GPU 0" % len(redo), flush=True)
        if redo and launch(redo, 0).wait() != 0:
            sys.exit("elaborazione dei pezzi non riuscita (vedi il registro sopra)")
    info = merge_chunks(work, chunks, out, a.conf_percentile, a.max_points, log=lambda m: print(m, flush=True))
    info.update(chunks=len(chunks), gpus=n_work)
    import shutil
    shutil.rmtree(work, ignore_errors=True)
    return info


# ---------------------------------------------------------------- programma principale
def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", required=True, help="cartella del repository Depth-Anything-3")
    ap.add_argument("--images", required=True, help="cartella con i fotogrammi (jpg/png)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="large", choices=sorted(MODELS) + ["custom"])
    ap.add_argument("--model-id", default="", help="id Hugging Face, con --model custom")
    ap.add_argument("--max-frames", type=int, default=80, help="fotogrammi totali al massimo")
    ap.add_argument("--chunk", type=int, default=48, help="fotogrammi per pezzo: oltre questo numero il video si spezza (0 = mai)")
    ap.add_argument("--overlap", type=int, default=8, help="fotogrammi in comune tra pezzi vicini")
    ap.add_argument("--process-res", type=int, default=504)
    ap.add_argument("--conf-percentile", type=float, default=40.0, help="percentuale di punti meno sicuri scartati nel GLB")
    ap.add_argument("--max-points", type=int, default=1000000)
    ap.add_argument("--worker", action="store_true", help="uso interno: elabora i pezzi indicati")
    ap.add_argument("--worker-chunks", default="")
    ap.add_argument("--worker-out", default="")
    a = ap.parse_args(argv)

    repo = os.path.abspath(a.repo)
    src = os.path.join(repo, "src")
    if not os.path.isdir(os.path.join(src, "depth_anything_3")):
        sys.exit("Depth-Anything-3 non trovato in %s (manca src/depth_anything_3)" % repo)
    sys.path.insert(0, src)
    model_id = a.model_id if a.model == "custom" else MODELS[a.model]
    if a.worker:
        return worker_main(a)

    out = os.path.abspath(a.out)
    os.makedirs(out, exist_ok=True)
    paths = sorted(os.path.join(a.images, f) for f in os.listdir(a.images) if f.lower().endswith(IMG_EXT))
    if len(paths) < 2:
        sys.exit("servono almeno 2 immagini in %s (trovate %d)" % (a.images, len(paths)))
    sel = pick_frames(paths, min(a.max_frames, len(paths)))

    if a.chunk and len(sel) > a.chunk:                      # video lungo: pezzi in parallelo + unione
        info = run_chunked(a, sel, out, model_id)
        summary = {"model": model_id, "frames_used": len(sel), "frames_available": len(paths), "glb": True, **info}
        with open(os.path.join(out, "summary.json"), "w") as f:
            json.dump(summary, f, indent=1)
        print("[da3] fatto: %d fotogrammi in %d pezzi, %d punti" % (len(sel), info["chunks"], info["points"]), flush=True)
        return

    missing = install_shims()
    if missing:
        print("[da3] librerie facoltative assenti (ok): %s" % ", ".join(missing), flush=True)
    import torch
    from depth_anything_3.api import DepthAnything3

    print("[da3] carico il modello %s…" % model_id, flush=True)
    model = DepthAnything3.from_pretrained(model_id)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    model = model.to(dev)
    print("[da3] modello pronto su %s; %d fotogrammi disponibili" % (dev, len(paths)), flush=True)

    glb_dir = os.path.join(out, "_glb")
    pred, used, attempts = None, [], 0
    n_try = len(sel)
    while True:
        used = pick_frames(paths, n_try)
        attempts += 1
        try:
            print("[da3] tentativo %d: %d fotogrammi" % (attempts, len(used)), flush=True)
            pred = model.inference(used, process_res=a.process_res, ref_view_strategy="middle",
                                   export_dir=glb_dir, export_format="glb",
                                   conf_thresh_percentile=a.conf_percentile, num_max_points=a.max_points, show_cameras=True)
            break
        except Exception as e:
            if not is_oom(e) or n_try <= 8 or attempts >= 4:
                raise
            print("[da3] memoria GPU esaurita con %d fotogrammi: riprovo con la metà" % len(used), flush=True)
            pred = None
            clear_cuda()
            n_try = max(8, n_try // 2)

    summary = {"model": model_id, "frames_used": len(used), "frames_available": len(paths), "attempts": attempts, "glb": False}
    try:
        summary["arrays"] = save_poses(out, pred.extrinsics, pred.intrinsics, pred.depth, getattr(pred, "conf", None))
    except Exception as e:
        traceback.print_exc()
        summary["poses_error"] = "%s: %s" % (type(e).__name__, e)
    for root, _d, files in os.walk(glb_dir):
        for fn in files:
            if fn.lower().endswith(".glb"):
                os.replace(os.path.join(root, fn), os.path.join(out, "scene.glb"))
                summary["glb"] = True
    if not summary["glb"]:
        summary["glb_error"] = "il modello non ha prodotto un file .glb"
        print("[da3] GLB non creato", flush=True)
    with open(os.path.join(out, "summary.json"), "w") as f:
        json.dump(summary, f, indent=1)
    if not summary["glb"] and "poses_error" in summary:
        sys.exit("nessun risultato salvato: %s" % summary["poses_error"])
    print("[da3] fatto: %d fotogrammi, glb=%s" % (len(used), summary["glb"]), flush=True)


if __name__ == "__main__":
    main()
