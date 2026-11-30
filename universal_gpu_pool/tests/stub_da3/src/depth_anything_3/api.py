"""Depth Anything 3 finto: stessa interfaccia usata da da3_runner (from_pretrained, to, inference)."""
import json
import os
import types

import numpy as np
import open3d                              # librerie facoltative assenti: il runner deve lasciarle importare
from moviepy.editor import ImageSequenceClip  # noqa: F401
from evo.core import trajectory  # noqa: F401

CALLS = os.environ.get("GPOOL_STUB_CALLS")


class DepthAnything3(object):
    @classmethod
    def from_pretrained(cls, model_id):
        o = cls()
        o.model_id = model_id
        return o

    def to(self, device):
        return self

    def inference(self, image, process_res=504, ref_view_strategy="x", export_dir=None, export_format="mini_npz",
                  conf_thresh_percentile=40.0, num_max_points=1000000, show_cameras=True, **kw):
        n = len(image)
        if CALLS:
            with open(CALLS, "a") as f:
                f.write(json.dumps({"n": n, "model": self.model_id, "res": process_res, "ref": ref_view_strategy,
                                    "conf": conf_thresh_percentile, "max_points": num_max_points,
                                    "gpu": os.environ.get("CUDA_VISIBLE_DEVICES")}) + "\n")
        if export_dir is None:
            return self._synthetic(image, process_res)
        if n > int(os.environ.get("GPOOL_STUB_MAX", "10000")) or False:
            raise RuntimeError("CUDA out of memory. Tried to allocate 2.00 GiB")
        ext = np.zeros((n, 3, 4), dtype=np.float32)
        for i in range(n):
            ext[i, :3, :3] = np.eye(3)
            ext[i, 0, 3] = float(i)
        pred = types.SimpleNamespace(depth=np.ones((n, 4, 4), np.float32), conf=np.ones((n, 4, 4), np.float32),
                                     extrinsics=ext, intrinsics=np.tile(np.eye(3, dtype=np.float32), (n, 1, 1)))
        if export_dir:
            os.makedirs(os.path.join(export_dir, "sub"), exist_ok=True)
            with open(os.path.join(export_dir, "sub", "scene_x.glb"), "wb") as f:
                f.write(b"glTF-stub")
        return pred

    def _synthetic(self, image, process_res):
        """Scena finta con geometria nota: telecamere su una retta davanti a un piano, ma ogni pezzo (chiamata) vede la scena
        in un proprio sistema di coordinate (rotazione, scala e traslazione arbitrarie): l'unione deve ricomporle."""
        if process_res > int(os.environ.get("GPOOL_STUB_MAXRES", "100000")):
            raise RuntimeError("CUDA out of memory. Tried to allocate 1.00 GiB")
        idx = [int(os.path.splitext(os.path.basename(p))[0]) for p in image]
        seed = idx[0]
        ang = 0.3 * (seed % 7)
        c, s_ = np.cos(ang), np.sin(ang)
        Ry = np.array([[c, 0, s_], [0, 1, 0], [-s_, 0, c]])
        a2 = 0.1 * ang
        Rx = np.array([[1, 0, 0], [0, np.cos(a2), -np.sin(a2)], [0, np.sin(a2), np.cos(a2)]])
        R = Ry @ Rx
        scale = 0.7 + 0.15 * (seed % 5)
        t = np.array([seed % 3, 1.0, -2.0])
        H = W = 6
        K = np.array([[6.0, 0, 3.0], [0, 6.0, 3.0], [0, 0, 1.0]])
        ext = np.zeros((len(idx), 3, 4), np.float32)
        for k, g in enumerate(idx):
            Cl = scale * (R @ np.array([0.2 * g, 0.0, 0.0])) + t
            ext[k, :, :3] = R.T
            ext[k, :, 3] = -R.T @ Cl
        imgs = np.zeros((len(idx), H, W, 3), np.uint8)
        for k, g in enumerate(idx):
            imgs[k] = (g * 4 % 256, 100, 200)
        return types.SimpleNamespace(depth=np.full((len(idx), H, W), 5.0 * scale, np.float32), conf=np.ones((len(idx), H, W), np.float32),
                                     extrinsics=ext, intrinsics=np.tile(K.astype(np.float32), (len(idx), 1, 1)), processed_images=imgs)
