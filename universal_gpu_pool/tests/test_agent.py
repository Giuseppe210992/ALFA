"""Agente: lettura delle risposte del modello, strumenti sicuri, ciclo a passi, codice eseguito su (finto) Kaggle."""
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from core import agent as ag  # noqa: E402
from tests.test_github_runner import EnvCase  # noqa: E402


class Scripted:
    """Finto modello: risponde con le azioni indicate, una per chiamata."""

    def __init__(self, *replies):
        self.replies, self.calls = list(replies), []

    def generate(self, messages, use_cache=True, **params):
        self.calls.append([m["content"] for m in messages])
        r = self.replies.pop(0) if self.replies else '{"strumento": "fine", "argomenti": {"risposta": "basta"}}'
        return {"text": r}


def act(tool, **args):
    return json.dumps({"pensiero": "passo", "strumento": tool, "argomenti": args})


class ParseTest(unittest.TestCase):
    def test_parse_variants(self):
        self.assertEqual(ag.parse_action(act("calcola", espressione="1+1"))["strumento"], "calcola")
        self.assertEqual(ag.parse_action('Certo!\n```json\n' + act("fine", risposta="ok") + '\n```\nSpero basti.')["argomenti"]["risposta"], "ok")
        self.assertEqual(ag.parse_action('{"tool": "scarica", "args": {"url": "https://x.it"}}')["argomenti"]["url"], "https://x.it")
        self.assertEqual(ag.parse_action('{"strumento": "fine", "risposta": "fatto"}')["argomenti"], {"risposta": "fatto"})
        self.assertEqual(ag.parse_action('prima {non json} poi ' + act("calcola", espressione="2"))["strumento"], "calcola")
        for bad in ("", "solo testo", '{"nome": "x"}', None):
            with self.assertRaises(ValueError, msg=bad):
                ag.parse_action(bad)


class ToolsTest(unittest.TestCase):
    def test_calcola(self):
        self.assertEqual(ag.calcola("2*(3+4)"), "14")
        self.assertEqual(ag.calcola("3,5*2"), "7")                    # virgola all'italiana
        self.assertEqual(ag.calcola("sqrt(16)+2^3"), "12")
        self.assertEqual(ag.calcola("10/4"), "2.5")
        for bad in ("__import__('os').system('ls')", "open('x')", "2**100000", "'a'*9", "1+", "", "x+1", "(lambda: 1)()", "a.b", "[1]*3"):
            with self.assertRaises(Exception, msg=bad):
                ag.calcola(bad)

    def test_safe_name(self):
        self.assertEqual(ag.safe_name("../../etc/passwd"), "passwd")
        self.assertEqual(ag.safe_name("C:\\Users\\x\\file.txt"), "file.txt")
        self.assertEqual(ag.safe_name("rel azione!.md"), "rel azione_.md")
        for bad in ("", "..", "   ", None):
            with self.assertRaises(ValueError, msg=bad):
                ag.safe_name(bad)

    def test_local_addresses_are_blocked(self):
        for url in ("http://127.0.0.1:8765/status", "http://localhost/x", "http://192.168.1.1/", "http://10.0.0.5/", "http://169.254.169.254/latest",
                    "http://[::1]/", "file:///etc/passwd", "ftp://x.it/f", "esempio.it"):
            with self.assertRaises(ValueError, msg=url):
                ag.scarica(url)

    def test_html_to_text(self):
        t = ag.html_to_text("<html><head><title>T</title><style>x{}</style></head><body><h1>Titolo</h1><script>alert(1)</script>"
                            "<p>Uno &amp; due</p><p>Tre</p></body></html>")
        self.assertIn("Titolo", t); self.assertIn("Uno & due", t)
        self.assertNotIn("alert", t); self.assertNotIn("<", t)


class Page(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path == "/pdf":
            body, ct = b"%PDF", "application/pdf"
        elif self.path == "/go":
            self.send_response(302); self.send_header("Location", "/ciao"); self.end_headers(); return
        else:
            body, ct = b"<html><body><h1>Ciao dal sito</h1><p>Prezzo: 42 euro</p></body></html>", "text/html; charset=utf-8"
        self.send_response(200); self.send_header("Content-Type", ct); self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)


class FetchTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), Page)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = "http://127.0.0.1:%d" % cls.srv.server_address[1]
        os.environ["GPOOL_AGENT_ALLOW_LOCAL"] = "1"

    @classmethod
    def tearDownClass(cls):
        os.environ.pop("GPOOL_AGENT_ALLOW_LOCAL", None)
        cls.srv.shutdown(); cls.srv.server_close()

    def test_reads_text_and_follows_redirect(self):
        self.assertIn("Prezzo: 42 euro", ag.scarica(self.base + "/ciao"))
        self.assertIn("Ciao dal sito", ag.scarica(self.base + "/go"))

    def test_rejects_binary(self):
        with self.assertRaisesRegex(ValueError, "formato non supportato"):
            ag.scarica(self.base + "/pdf")


class LoopTest(unittest.TestCase):
    def setUp(self):
        self.ws = Path(tempfile.mkdtemp(prefix="agent_")) / "abcdef123456"

    def tearDown(self):
        shutil.rmtree(self.ws.parent, ignore_errors=True)

    def run_it(self, backend, **kw):
        return list(ag.run_agent("Calcola e scrivi una relazione", backend, self.ws, **kw))

    def test_full_run_with_tools_and_final_files(self):
        b = Scripted(act("calcola", espressione="6*7"), act("scrivi_file", nome="../relazione.md", testo="# Esito\n42"),
                     act("leggi_file", nome="relazione.md"), act("fine", risposta="Il risultato è 42."))
        ev = self.run_it(b)
        self.assertEqual([e["type"] for e in ev], ["start", "step", "result", "step", "result", "step", "result", "final"])
        self.assertEqual(ev[2]["text"], "42")
        self.assertTrue(ev[4]["ok"]); self.assertIn("relazione.md", ev[4]["text"])
        self.assertEqual((self.ws / "relazione.md").read_text(), "# Esito\n42")         # il nome «../» è reso innocuo
        self.assertFalse((self.ws.parent / "relazione.md").exists())
        self.assertEqual(ev[5]["tool"], "leggi_file"); self.assertIn("42", ev[6]["text"])
        self.assertEqual(ev[-1]["text"], "Il risultato è 42."); self.assertEqual(ev[-1]["files"], ["relazione.md"])
        self.assertIn("Risultato dello strumento «calcola»:\n42", b.calls[1][-1])         # il modello vede l'esito del passo

    def test_tool_error_is_shown_to_the_model_and_recovered(self):
        b = Scripted(act("leggi_file", nome="non_esiste.txt"), act("calcola", espressione="1+1"), act("fine", risposta="ok"))
        ev = self.run_it(b)
        self.assertFalse(ev[2]["ok"]); self.assertIn("ERRORE", ev[2]["text"]); self.assertIn("non c'è", ev[2]["text"])
        self.assertEqual(ev[-1]["type"], "final")
        self.assertIn("ERRORE", b.calls[1][-1])

    def test_unknown_tool_and_bad_arguments(self):
        b = Scripted(act("formatta_disco"), act("scarica", url="http://127.0.0.1/"), act("fine", risposta="ok"))
        ev = self.run_it(b)
        self.assertIn("strumento sconosciuto", ev[2]["text"]); self.assertIn("indirizzi locali", ev[4]["text"])

    def test_invalid_format_is_retried_then_gives_up(self):
        ev = self.run_it(Scripted("non è json", act("fine", risposta="ok")))
        self.assertEqual(ev[-1]["type"], "final")
        ev = self.run_it(Scripted("no", "no", "no"))
        self.assertEqual(ev[-1]["type"], "error"); self.assertIn("formato giusto", ev[-1]["text"])

    def test_step_limit_asks_for_a_summary(self):
        b = Scripted(*[act("calcola", espressione="1+1")] * 8 + ["Ecco cosa ho ottenuto: 2."])
        ev = self.run_it(b)
        self.assertEqual(len([e for e in ev if e["type"] == "step"]), ag.MAX_STEPS)
        self.assertEqual(ev[-1]["type"], "final"); self.assertIn("2", ev[-1]["text"])

    def test_attachments_are_available_and_sanitized(self):
        b = Scripted(act("leggi_file", nome="dati.csv"), act("fine", risposta="ok"))
        ev = self.run_it(b, attachments={"../dati.csv": "a,b\n1,2\n"})
        self.assertIn("a,b", ev[2]["text"])
        self.assertIn("dati.csv", b.calls[0][1])
        self.assertEqual(ev[-1]["files"], [], "gli allegati non sono «file prodotti»")

    def test_backend_failure_is_reported(self):
        class Boom:
            def generate(self, *a, **k):
                raise RuntimeError("tutti i servizi sono al limite")
        ev = self.run_it(Boom())
        self.assertEqual(ev[-1], {"type": "error", "text": "tutti i servizi sono al limite"})

    def test_python_tool_with_injected_runner(self):
        calls = []

        def runner(code, inputs, workdir):
            calls.append((code, sorted(inputs)))
            f = Path(workdir) / "grafico.txt"
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text("dati")
            return "media = 1.5", {"grafico.txt": f}
        b = Scripted(act("python", codice="print('media = 1.5')"), act("fine", risposta="ok"))
        ev = self.run_it(b, attachments={"dati.csv": "x"}, python_runner=runner)
        self.assertEqual(calls, [("print('media = 1.5')", ["dati.csv"])])
        self.assertIn("media = 1.5", ev[2]["text"]); self.assertIn("grafico.txt", ev[2]["text"])
        self.assertEqual(ev[-1]["files"], ["grafico.txt"]); self.assertEqual((self.ws / "grafico.txt").read_text(), "dati")


class PythonOnKaggleTest(EnvCase):
    """Il codice dell'agente gira davvero su (finto) Kaggle, non qui; allegati e file prodotti viaggiano."""

    def setUp(self):
        os.environ["KAGGLE_API_TOKEN"] = "good-token"
        self.ws = Path(tempfile.mkdtemp(prefix="agent_k_"))

    def tearDown(self):
        shutil.rmtree(self.ws, ignore_errors=True)
        os.environ.pop("KAGGLE_API_TOKEN", None)

    def test_code_output_and_files(self):
        csv = self.ws / "dati.csv"
        csv.write_text("x\n1\n2\n3\n")
        code = ("import os\nrows = open('data/dati.csv').read().split()[1:]\nprint('somma =', sum(map(int, rows)))\n"
                "open(os.path.join(os.environ['OUT_DIR'], 'risultato.txt'), 'w').write('ok')\n")
        os.environ["GPOOL_FETCH_BACKOFF"] = "0.1"
        text, files = ag.kaggle_python(code, {"dati.csv": csv}, self.ws / "k", poll_s=0.2)
        self.assertIn("somma = 6", text)
        self.assertEqual(list(files), ["risultato.txt"]); self.assertEqual(files["risultato.txt"].read_text(), "ok")

    def test_python_error_comes_back_as_text_for_the_model(self):
        text, files = ag.kaggle_python("print(1/0)\n", {}, self.ws / "k", poll_s=0.2)
        self.assertIn("ZeroDivisionError", text); self.assertEqual(files, {})

    def test_needs_kaggle_account(self):
        os.environ.pop("KAGGLE_API_TOKEN", None)
        with self.assertRaisesRegex(ValueError, "Kaggle collegato"):
            ag.kaggle_python("print(1)", {}, self.ws / "k")


if __name__ == "__main__":
    unittest.main()
