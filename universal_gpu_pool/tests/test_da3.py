"""Depth Anything 3: ricetta, scelta del motore e programma di esecuzione (con un DA3 finto, senza GPU)."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

try:
    import numpy  # noqa: F401
    HAVE_NUMPY = True
except ImportError:
    HAVE_NUMPY = False

from core.recipes import DA3_CHUNK, DA3_FRAMES, DA3_REPO, da3_cfg, lingbot_cfg  # noqa: E402


class Da3RecipeTest(unittest.TestCase):
    def test_recipe_shape(self):
        cfg = da3_cfg({"video": "u"}, {})
        run = cfg["run"]
        self.assertIn("_gpool_prep_images.py {video} /tmp/gpool_frames --fps 5", run)
        self.assertIn("_gpool_da3_runner.py --repo . --images /tmp/gpool_frames --out {OUT} --model large --max-frames 240 --chunk 48 --overlap 8", run)
        self.assertEqual(cfg["input_key"], "video")
        self.assertIn("_gpool_da3_runner.py", cfg["files"]); self.assertIn("_gpool_prep_images.py", cfg["files"])
        self.assertNotIn("-e .", " ".join(cfg["setup"]), "il pacchetto non si installa: richiede la cronologia git")
        self.assertIn("einops", cfg["setup"][0])
        img = da3_cfg({"images": "u"}, {"da3_model": "small", "max_frames": 33})
        self.assertIn("--model small --max-frames 33 --chunk 100", img["run"]); self.assertEqual(img["input_key"], "images")
        self.assertNotIn("--fps", img["run"])
        with self.assertRaises(ValueError):
            da3_cfg({"video": "u"}, {"da3_model": "enorme"})
        self.assertEqual(sorted(DA3_FRAMES), ["base", "large", "small"])

    def test_adapter_picks_engine(self):
        from adapters.lingbot_map_adapter import LingBotMapAdapter
        ad = LingBotMapAdapter()
        items = [{"video": "https://example.com/a.mp4"}]
        da3 = ad.plan(items, {"runtime": "kaggle", "options": {"engine": "da3"}}, {})[0]["payload"]["cfg"]
        self.assertIn("Depth-Anything-3", da3["repo_url"]); self.assertIn("_gpool_da3_runner.py", da3["run"])
        lb = ad.plan(items, {"runtime": "kaggle", "options": {}}, {})[0]["payload"]["cfg"]
        self.assertIn("lingbot-map", lb["repo_url"].lower()); self.assertIn("_gpool_lingbot_runner.py", lb["run"])
        with self.assertRaises(ValueError):
            ad.plan(items, {"runtime": "kaggle", "options": {"engine": "boh"}}, {})
        self.assertEqual(DA3_REPO, "https://github.com/ByteDance-Seed/Depth-Anything-3")


@unittest.skipUnless(HAVE_NUMPY, "numpy non installato")
class Da3RunnerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="da3_"))
        self.frames = self.tmp / "frames"; self.frames.mkdir()
        for i in range(40):
            (self.frames / ("%06d.jpg" % (i + 1))).write_bytes(b"x")
        self.out = self.tmp / "out"; self.calls = self.tmp / "calls.jsonl"

    def run_runner(self, *extra, **env):
        e = dict(os.environ, PYTHONPATH=str(ROOT / "tests" / "stub_da3_torch"), GPOOL_STUB_CALLS=str(self.calls),
                 **{k: str(v) for k, v in env.items()})
        return subprocess.run([sys.executable, str(ROOT / "adapters" / "da3_runner.py"), "--repo", str(ROOT / "tests" / "stub_da3"),
                               "--images", str(self.frames), "--out", str(self.out), *extra],
                              capture_output=True, text=True, env=e, timeout=120)

    def calls_list(self):
        return [json.loads(l) for l in self.calls.read_text().splitlines()]

    def test_saves_everything(self):
        r = self.run_runner("--model", "base", "--max-frames", "12")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        for f in ("scene.glb", "camera_poses.json", "predictions.npz", "summary.json"):
            self.assertTrue((self.out / f).is_file(), f)
        summ = json.loads((self.out / "summary.json").read_text())
        self.assertEqual((summ["frames_used"], summ["frames_available"], summ["attempts"], summ["glb"]), (12, 40, 1, True))
        poses = json.loads((self.out / "camera_poses.json").read_text())["frames"]
        self.assertEqual(len(poses), 12)
        self.assertEqual(self.calls_list()[0]["model"], "depth-anything/DA3-BASE")
        self.assertEqual(self.calls_list()[0]["ref"], "middle")        # video: si parte dal fotogramma centrale
        self.assertIn("librerie facoltative assenti", r.stdout)       # open3d/moviepy/evo mancanti non fermano l'import

    def test_halves_frames_on_out_of_memory(self):
        r = self.run_runner("--model", "large", "--max-frames", "40", GPOOL_STUB_MAX=15)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        sizes = [c["n"] for c in self.calls_list()]
        self.assertEqual(sizes, [40, 20, 10][:len(sizes)])
        self.assertEqual(sizes[-1], 10)
        self.assertIn("riprovo con la metà", r.stdout)
        self.assertEqual(json.loads((self.out / "summary.json").read_text())["attempts"], 3)
        self.assertEqual(self.calls_list()[0]["model"], "depth-anything/DA3-LARGE-1.1")


    # ---- video lungo: pezzi in parallelo sulle GPU + unione in un'unica scena ----
    def test_chunked_merge_recovers_one_scene(self):
        import struct
        import numpy as np
        for i in range(40, 60):                              # 60 fotogrammi in tutto
            (self.frames / ("%06d.jpg" % (i + 1))).write_bytes(b"x")
        r = self.run_runner("--max-frames", "60", "--chunk", "20", "--overlap", "6", GPOOL_GPUS=2)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        summ = json.loads((self.out / "summary.json").read_text())
        self.assertEqual((summ["frames_used"], summ["gpus"]), (60, 2)); self.assertGreaterEqual(summ["chunks"], 4)
        self.assertEqual({c["gpu"] for c in self.calls_list()}, {"0", "1"})             # i pezzi si dividono tra le due GPU
        poses = json.loads((self.out / "camera_poses.json").read_text())["frames"]
        self.assertEqual([p["frame"] for p in poses], list(range(60)))
        cen = np.array([p["position"] for p in poses])
        steps = np.linalg.norm(np.diff(cen, axis=0), axis=1)
        self.assertLess(steps.std() / steps.mean(), 1e-4, "le camere devono restare equidistanti dopo l'unione")
        c0 = cen - cen.mean(0)
        self.assertLess(np.linalg.svd(c0, compute_uv=False)[1] / np.linalg.svd(c0, compute_uv=False)[0], 1e-4)   # sulla stessa retta
        raw = (self.out / "scene.glb").read_bytes()
        magic, ver, total = struct.unpack("<III", raw[:12])
        self.assertEqual((magic, ver, total), (0x46546C67, 2, len(raw)))
        doc = json.loads(raw[20:20 + struct.unpack("<I", raw[12:16])[0]])
        n_pts = doc["accessors"][0]["count"]
        self.assertGreater(n_pts, 1000)
        self.assertEqual(n_pts, summ["points"])
        for a in summ["alignment"][1:]:
            self.assertLess(a["align_error"], 1e-4)
        self.assertFalse((self.out / "_chunks").exists(), "i file temporanei dei pezzi vanno tolti")

    def test_chunk_out_of_memory_lowers_resolution(self):
        r = self.run_runner("--max-frames", "40", "--chunk", "20", "--overlap", "6", GPOOL_GPUS=1, GPOOL_STUB_MAXRES=400)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("riprovo il pezzo", r.stdout)
        self.assertTrue((self.out / "scene.glb").is_file())
        self.assertIn(392, {c["res"] for c in self.calls_list()})

    def test_plan_chunks(self):
        sys.path.insert(0, str(ROOT / "adapters"))
        import da3_runner
        self.assertEqual(da3_runner.plan_chunks(100, 48, 8), [(0, 48), (40, 88), (80, 100)])
        self.assertEqual(da3_runner.plan_chunks(89, 48, 8), [(0, 48), (40, 89)])           # coda troppo corta: si fonde col pezzo precedente
        plan = da3_runner.plan_chunks(500, 48, 8)
        self.assertEqual(plan[0][0], 0); self.assertEqual(plan[-1][1], 500)
        for (a0, a1), (b0, b1) in zip(plan, plan[1:]):
            self.assertEqual(a1 - b0, 8)                                                   # sempre 8 fotogrammi in comune

    def test_pose_align_works_on_straight_paths(self):
        import numpy as np
        sys.path.insert(0, str(ROOT / "adapters"))
        import da3_runner
        rng = np.random.RandomState(1)
        Rg = [np.eye(3)] * 6
        Cg = [np.array([0.1 * i, 0.0, 0.0]) for i in range(6)]          # percorso rettilineo: la rotazione attorno alla retta non si vede dalle sole posizioni
        th = 0.7
        Rt = np.array([[np.cos(th), 0, np.sin(th)], [0, 1, 0], [-np.sin(th), 0, np.cos(th)]])
        s_true, t_true = 1.7, np.array([1.0, 2.0, 3.0])
        # sistema del pezzo = inverso della trasformazione s*R*x + t applicata al sistema comune
        cur_rot = np.stack([Rt.T @ r for r in Rg]); cur_cen = np.stack([Rt.T @ (c - t_true) / s_true for c in Cg])
        s, R, t, err = da3_runner.pose_align(list(zip(Rg, Cg)), cur_rot, cur_cen)
        self.assertAlmostEqual(s, s_true, places=6); self.assertLess(err, 1e-9)
        np.testing.assert_allclose(R, Rt, atol=1e-9); np.testing.assert_allclose(t, t_true, atol=1e-9)

    def test_other_errors_are_not_swallowed(self):
        (self.frames / "000001.jpg").unlink()
        for f in list(self.frames.iterdir())[1:]:
            f.unlink()                                     # una sola immagine
        r = self.run_runner()
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("almeno 2 immagini", r.stdout + r.stderr)


if __name__ == "__main__":
    unittest.main()
