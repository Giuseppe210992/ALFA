"""Modelli LLM su Kaggle (anche da un computer senza GPU): scelta della memoria, programma di esecuzione e giro completo."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "adapters"))

from adapters.base_adapter import StepContext  # noqa: E402
from adapters.github_repo_adapter import GitHubRepoAdapter  # noqa: E402
from adapters.universal_model_adapter import UniversalModelAdapter  # noqa: E402
from core.recipes import llm_cfg  # noqa: E402
from tests.test_github_runner import EnvCase  # noqa: E402

STUB = str(ROOT / "tests" / "stub_llm")
MODEL = "Qwen/Qwen2.5-14B-Instruct"


class ChooseModeTest(unittest.TestCase):
    def test_choose_mode(self):
        import llm_runner as r
        free = 30 * 0.92                                   # due T4
        self.assertEqual(r.choose_mode(14, free)[0], "none")          # 7B a 16 bit
        self.assertEqual(r.choose_mode(28, free)[0], "8bit")          # 14B
        self.assertEqual(r.choose_mode(65, free)[0], "4bit")          # 32B
        self.assertIsNone(r.choose_mode(140, free)[0])                # 70B: non entra neanche a 4 bit
        self.assertEqual(r.choose_mode(65, free, "none")[0], "none")  # scelta esplicita dell'utente
        self.assertEqual(r.param_billions("Qwen/Qwen2.5-14B-Instruct"), 14.0)
        self.assertEqual(r.param_billions("org/Model-0.5B"), 0.5)
        self.assertIsNone(r.param_billions("org/modello"))


class LlmRecipeTest(unittest.TestCase):
    def test_recipe(self):
        c = llm_cfg(["ciao", {"id": "x", "prompt": "due"}], {"model": MODEL})
        self.assertIn("--model " + MODEL + " --prompts _gpool_prompts.json --out {OUT} --quant auto", c["run"])
        self.assertEqual([p["id"] for p in json.loads(c["files"]["_gpool_prompts.json"])], [1, "x"])
        self.assertIn("accelerate", c["setup"][0]); self.assertIn("bitsandbytes", c["setup"][0])
        for bad in ({"model": ""}, {"model": "senza-slash"}, {"model": "a b/c"}, {"model": MODEL, "quant": "boh"}):
            with self.assertRaises(ValueError, msg=bad):
                llm_cfg(["x"], bad)
        with self.assertRaises(ValueError):
            llm_cfg([" "], {"model": MODEL})

    def test_adapter_plans_kaggle_without_repository(self):
        st = UniversalModelAdapter().plan(["ciao"], {"runtime": "kaggle", "model_ref": MODEL, "options": {"quant": "4bit"}}, {})
        cfg = st[0]["payload"]["cfg"]
        self.assertEqual(cfg["clone_url"], ""); self.assertIn("--quant 4bit", cfg["run"]); self.assertTrue(cfg["gpu"])
        from core.aggregator_api import Router
        self.assertTrue(Router.is_api_job({"manifest": {"adapter": "universal_model", "params": {"runtime": "kaggle"}}}),
                        "gira dal worker locale (senza GPU): la GPU è quella di Kaggle")


class LlmRunnerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="llm_"))
        self.out = self.tmp / "out"; self.log = self.tmp / "log.jsonl"
        (self.tmp / "p.json").write_text(json.dumps([{"id": 1, "prompt": "ciao"}]))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_runner(self, *extra, **env):
        e = dict(os.environ, PYTHONPATH=STUB, STUB_LLM_LOG=str(self.log), **{k: str(v) for k, v in env.items()})
        return subprocess.run([sys.executable, str(ROOT / "adapters" / "llm_runner.py"), "--model", MODEL, "--prompts", str(self.tmp / "p.json"),
                               "--out", str(self.out), *extra], capture_output=True, text=True, env=e, timeout=120)

    def events(self):
        return [json.loads(l) for l in self.log.read_text().splitlines()]

    def test_small_model_full_precision_on_two_gpus(self):
        r = self.run_runner(STUB_MODEL_GB=14)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual((self.out / "RISPOSTA.txt").read_text(), "RISPOSTA(7,8,9)")
        ld = self.events()[0]
        self.assertEqual((ld["device_map"], ld["quant"]), ("auto", False)); self.assertEqual(ld["dtype"], "float16")
        self.assertEqual(sorted(k for k in ld["max_memory"] if k != "cpu"), ["0", "1"])        # distribuito su entrambe le GPU
        summ = json.loads((self.out / "summary.json").read_text())
        self.assertEqual((summ["mode"], summ["gpus"]), ("none", 2))

    def test_big_model_is_compressed_automatically(self):
        r = self.run_runner(STUB_MODEL_GB=65)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue(self.events()[0]["quant"]); self.assertEqual(json.loads((self.out / "summary.json").read_text())["mode"], "4bit")

    def test_too_big_model_says_numbers(self):
        r = self.run_runner(STUB_MODEL_GB=140)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("pesa circa 140 GB", r.stdout + r.stderr); self.assertIn("Scegli un modello più piccolo", r.stdout + r.stderr)

    def test_size_unknown_falls_back_to_name(self):
        r = self.run_runner(STUB_MODEL_GB=-1)              # catalogo non raggiungibile: 14B -> ~28 GB -> 8 bit
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(json.loads((self.out / "summary.json").read_text())["mode"], "8bit")

    def test_gated_model_message(self):
        r = self.run_runner(STUB_MODEL_GB=14, STUB_GATED=1)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("richiede di accettare la licenza", r.stdout + r.stderr)

    def test_out_of_memory_while_generating_halves_tokens(self):
        r = self.run_runner("--max-new-tokens", "512", STUB_MODEL_GB=14, STUB_MAX_NEW=300)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("riprovo con 256 token", r.stdout)

    def test_many_prompts(self):
        (self.tmp / "p.json").write_text(json.dumps([{"id": "a", "prompt": "uno"}, {"id": "b", "prompt": "due"}, "tre"]))
        r = self.run_runner(STUB_MODEL_GB=14)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(len((self.out / "answers.jsonl").read_text().splitlines()), 3)
        self.assertIn("a) uno", (self.out / "RISPOSTA.txt").read_text())


class LlmThroughKaggleTest(EnvCase):
    """Giro completo con il finto Kaggle: il testo della risposta arriva nei risultati, senza GPU locale e senza repository."""

    def test_answer_shows_up_as_result_text(self):
        os.environ["KAGGLE_API_TOKEN"] = "good-token"
        os.environ["PYTHONPATH"] = STUB; os.environ["STUB_MODEL_GB"] = "28"
        out = Path(tempfile.mkdtemp(prefix="llm_e2e_"))
        try:
            params = {"runtime": "kaggle", "model_ref": MODEL, "title": "LLM", "options": {"setup": [], "quant": "auto", "poll_s": 0.2}}
            ad = UniversalModelAdapter()
            step = ad.plan(["Che ore sono?"], params, {})[0]
            ctx = StepContext(None, "j", step, params, out, lambda p: None, "t", out / "c")
            ad.run_step(ctx)
            rec = json.loads((out / "results.jsonl").read_text().splitlines()[0])
            self.assertTrue(rec["ok"], rec)
            self.assertEqual(rec["text"], "RISPOSTA(7,8,9)")
            self.assertTrue((out / "outputs" / "answers.jsonl").is_file())
        finally:
            shutil.rmtree(out, ignore_errors=True)
            os.environ.pop("KAGGLE_API_TOKEN", None); os.environ.pop("PYTHONPATH", None); os.environ.pop("STUB_MODEL_GB", None)


if __name__ == "__main__":
    unittest.main()
