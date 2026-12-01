"""Agente: porta a termine un compito descritto a parole, lavorando a passi (ragiona -> usa uno strumento -> guarda il risultato).

Sicurezza: il codice scritto dall'IA NON gira mai su questo computer. Gli strumenti locali sono pochi e limitati
(leggere una pagina pubblica, fare un calcolo, scrivere/leggere file in una cartella di lavoro); il codice Python
viene eseguito solo su Kaggle (senza GPU), in un computer remoto usa-e-getta.

Ogni passo è un evento (dizionario) che l'interfaccia mostra man mano:
  start / step / result / final / error
"""
import ast
import base64
import html
import ipaddress
import json
import math
import operator
import os
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MAX_STEPS = 8
MAX_RESULT_CHARS = 6000
MAX_FILE_BYTES = 200_000
MAX_INPUT_FILES = 5

SYSTEM_PROMPT = """Sei un agente che porta a termine compiti per un utente non tecnico. Lavori a passi.
A OGNI passo rispondi con UN SOLO oggetto JSON, senza altro testo:
{"pensiero": "cosa farò e perché, in una frase", "strumento": "<nome>", "argomenti": {...}}

Strumenti:
- scarica: {"url": "https://..."} legge una pagina web pubblica e ne restituisce il testo.
- leggi_file: {"nome": "file.txt"} legge un file dell'area di lavoro (anche gli allegati dell'utente).
- scrivi_file: {"nome": "relazione.md", "testo": "..."} salva un file di testo: l'utente potrà scaricarlo.
- calcola: {"espressione": "2*(3+4)"} fa un calcolo esatto (operazioni + - * / ** % //, sqrt, log, sin, cos, pi).
- python: {"codice": "..."} esegue codice Python su un computer remoto (con pandas, numpy, matplotlib). Gli allegati sono nella cartella data/.
  Mostra i risultati con print(). I file da consegnare vanno salvati dentro os.environ['OUT_DIR']. Ogni esecuzione richiede circa un minuto:
  scrivi codice completo e corretto, non pezzi di prova.
- fine: {"risposta": "risposta finale per l'utente, chiara e in italiano"}

Regole: al massimo {MAX} passi; un solo strumento per passo; se uno strumento dà errore correggi e riprova; non inventare dati:
usa gli strumenti; appena hai il risultato usa «fine». Scrivi in italiano.""".replace("{MAX}", str(MAX_STEPS))


# ----------------------------------------------------------------------------- lettura della risposta del modello
def parse_action(text):
    """Estrae l'oggetto JSON dell'azione dalla risposta del modello (anche se è circondato da testo o da ```)."""
    if not isinstance(text, str):
        raise ValueError("risposta vuota")
    t = re.sub(r"```(?:json)?", "", text)
    dec = json.JSONDecoder()
    for m in re.finditer(r"\{", t):
        try:
            obj, _ = dec.raw_decode(t[m.start():])
        except ValueError:
            continue
        if isinstance(obj, dict) and (obj.get("strumento") or obj.get("tool")):
            tool = str(obj.get("strumento") or obj.get("tool")).strip().lower()
            args = obj.get("argomenti") if isinstance(obj.get("argomenti"), dict) else (obj.get("args") if isinstance(obj.get("args"), dict) else {})
            if not args and "risposta" in obj:
                args = {"risposta": obj["risposta"]}
            return {"pensiero": str(obj.get("pensiero") or obj.get("thought") or "").strip(), "strumento": tool, "argomenti": args}
    raise ValueError("non trovo un oggetto JSON con «strumento»")


# ----------------------------------------------------------------------------- strumenti locali (limitati)
_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv, ast.Pow: operator.pow,
        ast.Mod: operator.mod, ast.FloorDiv: operator.floordiv, ast.USub: operator.neg, ast.UAdd: operator.pos}
_FUNCS = {"sqrt": math.sqrt, "log": math.log, "log10": math.log10, "sin": math.sin, "cos": math.cos, "tan": math.tan,
          "abs": abs, "round": round, "min": min, "max": max, "exp": math.exp}
_CONSTS = {"pi": math.pi, "e": math.e}


def calcola(expr):
    """Calcolo sicuro: solo numeri, operazioni aritmetiche e poche funzioni matematiche (niente eval)."""
    expr = str(expr or "").strip().replace("^", "**")
    if "," in expr and "(" not in expr:                 # «3,5*2» all'italiana
        expr = expr.replace(",", ".")
    if not expr or len(expr) > 300:
        raise ValueError("espressione vuota o troppo lunga")

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)) and not isinstance(n.value, bool):
            return n.value
        if isinstance(n, ast.Name) and n.id in _CONSTS:
            return _CONSTS[n.id]
        if isinstance(n, ast.BinOp) and type(n.op) in _OPS:
            a, b = ev(n.left), ev(n.right)
            if isinstance(n.op, ast.Pow) and abs(b) > 1000:
                raise ValueError("esponente troppo grande")
            return _OPS[type(n.op)](a, b)
        if isinstance(n, ast.UnaryOp) and type(n.op) in _OPS:
            return _OPS[type(n.op)](ev(n.operand))
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in _FUNCS and not n.keywords:
            return _FUNCS[n.func.id](*[ev(a) for a in n.args])
        raise ValueError("operazione non consentita")
    r = ev(ast.parse(expr, mode="eval"))
    return str(int(r)) if isinstance(r, float) and r.is_integer() and abs(r) < 1e15 else str(r)


def safe_name(name):
    """Nome di file sicuro: solo il nome (niente cartelle), caratteri semplici."""
    base = os.path.basename(str(name or "").replace("\\", "/")).strip()
    base = re.sub(r"[^\w.\- ]+", "_", base).strip(". ")
    if not base:
        raise ValueError("nome del file non valido")
    return base[:100]


def _host_is_public(host):
    if os.environ.get("GPOOL_AGENT_ALLOW_LOCAL"):          # solo per i test
        return True
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        raise ValueError("indirizzo non raggiungibile: " + host)
    return all(ipaddress.ip_address(i[4][0]).is_global for i in infos)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def html_to_text(raw):
    raw = re.sub(r"(?is)<(script|style|noscript|svg|head)\b.*?</\1>", " ", raw)
    raw = re.sub(r"(?i)<br\s*/?>|</(p|div|li|h[1-6]|tr)>", "\n", raw)
    raw = re.sub(r"(?s)<[^>]+>", " ", raw)
    raw = html.unescape(raw)
    raw = re.sub(r"[ \t\r\f\v]+", " ", raw)
    return re.sub(r"\n\s*\n+", "\n\n", raw).strip()


def scarica(url, max_bytes=400_000):
    """Legge una pagina web PUBBLICA (mai indirizzi locali o della rete di casa) e ne ritorna il testo."""
    for _ in range(4):
        u = urllib.parse.urlparse(str(url).strip())
        if u.scheme not in ("http", "https") or not u.hostname:
            raise ValueError("serve un indirizzo che inizi con http:// o https://")
        if not _host_is_public(u.hostname):
            raise ValueError("per sicurezza non leggo indirizzi locali o della rete di casa")
        op = urllib.request.build_opener(_NoRedirect)
        try:
            with op.open(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 gpu-pool-agent"}), timeout=20) as r:
                ctype = r.headers.get("Content-Type", "")
                data = r.read(max_bytes)
            if not re.search(r"text|html|json|xml", ctype, re.I):
                raise ValueError("formato non supportato (%s): leggo solo pagine di testo" % (ctype or "sconosciuto"))
            raw = data.decode("utf-8", errors="replace")
            return html_to_text(raw) if "html" in ctype.lower() or raw.lstrip().startswith("<") else raw.strip()
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308) and e.headers.get("Location"):
                url = urllib.parse.urljoin(url, e.headers["Location"])
                continue
            raise ValueError("la pagina ha risposto con errore %d" % e.code)
        except urllib.error.URLError as e:
            raise ValueError("pagina non raggiungibile: %s" % e.reason)
    raise ValueError("troppi reindirizzamenti")


# ----------------------------------------------------------------------------- codice Python su Kaggle
RUN_WRAPPER = """import base64, json, os, sys, traceback
os.makedirs('data', exist_ok=True)
for name, b in json.load(open('_gpool_inputs.json')).items():
    open(os.path.join('data', name), 'wb').write(base64.b64decode(b))
os.makedirs(os.environ['OUT_DIR'], exist_ok=True)
try:
    exec(compile(open('_gpool_code.py', encoding='utf-8').read(), 'codice.py', 'exec'), {'__name__': '__main__'})
except SystemExit:
    pass
except BaseException:
    traceback.print_exc()
"""


def kaggle_python(code, inputs, workdir, poll_s=5):
    """Esegue codice Python su Kaggle (CPU, usa-e-getta). -> (testo_stampato, {nome_file: percorso_locale})."""
    from adapters.base_adapter import StepContext
    from adapters.github_repo_adapter import GitHubRepoAdapter
    from core.kaggle_client import KaggleClient
    if not KaggleClient.configured():
        raise ValueError("per eseguire codice serve l'account Kaggle collegato (scheda Strumenti → Account)")
    work = Path(workdir)
    work.mkdir(parents=True, exist_ok=True)
    payload = {n: base64.b64encode(Path(p).read_bytes()).decode() for n, p in list(inputs.items())[:MAX_INPUT_FILES]}
    cfg = {"repo_url": "https://www.kaggle.com/", "clone_url": "", "ref": "", "setup": [],
           "run": "OUT_DIR={OUT} python _gpool_run.py > {OUT}/RISPOSTA.txt 2>&1 || true", "values": {}, "downloads": {}, "outputs": [],
           "timeout_s": 900, "setup_timeout_s": 300, "gpu": False, "title": "Agente: codice",
           "files": {"_gpool_run.py": RUN_WRAPPER, "_gpool_code.py": code, "_gpool_inputs.json": json.dumps(payload)}, "uploads": {}}
    params = {"options": {"poll_s": poll_s}}
    step = {"id": "step_001", "payload": {"cfg": cfg}}
    out = work / "run"
    out.mkdir(exist_ok=True)
    ctx = StepContext(None, "agent", step, params, out, lambda p: None, "agent", work / "cache")
    GitHubRepoAdapter().run_step(ctx)
    rec = json.loads((out / "results.jsonl").read_text(encoding="utf-8").splitlines()[0])
    if not rec.get("ok"):
        raise ValueError(str(rec.get("error") or "esecuzione su Kaggle non riuscita")[:1500])
    text = rec.get("text") or ""
    produced = {}
    for p in sorted((out / "outputs").glob("*")) if (out / "outputs").is_dir() else []:
        if p.is_file() and p.name not in ("RISPOSTA.txt",) and p.stat().st_size <= 5_000_000:
            produced[safe_name(p.name)] = p
    return text, produced


# ----------------------------------------------------------------------------- il ciclo dell'agente
def _clip(text, n=MAX_RESULT_CHARS):
    text = str(text)
    return text if len(text) <= n else text[:n] + "\n…[testo tagliato: erano %d caratteri]" % len(text)


def run_agent(goal, backend, workspace, attachments=None, max_steps=MAX_STEPS, python_runner=kaggle_python, fetcher=scarica):
    """Generatore di eventi. `attachments`: {nome: testo}. Un errore di uno strumento non ferma l'agente: lo vede e corregge."""
    ws = Path(workspace)
    ws.mkdir(parents=True, exist_ok=True)
    made = {}                                           # file prodotti dall'agente (non gli allegati)
    files_in = {}
    for name, text in (attachments or {}).items():
        n = safe_name(name)
        (ws / n).write_text(str(text)[:MAX_FILE_BYTES], encoding="utf-8")
        files_in[n] = ws / n
    intro = "Compito: " + str(goal).strip()
    if files_in:
        intro += "\nFile allegati (nell'area di lavoro): " + ", ".join(files_in)
    msgs = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": intro}]
    yield {"type": "start", "id": ws.name}
    bad_format = 0
    for n in range(1, max_steps + 1):
        try:
            reply = backend.generate(msgs, use_cache=False, temperature=0.2, max_tokens=2200)["text"]
        except Exception as e:
            yield {"type": "error", "text": str(e)}
            return
        try:
            act = parse_action(reply)
        except ValueError as e:
            bad_format += 1
            if bad_format >= 3:
                yield {"type": "error", "text": "Il modello non risponde nel formato giusto: riprova o scegli un altro servizio."}
                return
            msgs += [{"role": "assistant", "content": reply},
                     {"role": "user", "content": "Formato non valido (%s). Rispondi SOLO con un oggetto JSON: "
                                                 '{"pensiero": "...", "strumento": "...", "argomenti": {...}}' % e}]
            continue
        tool, args = act["strumento"], act["argomenti"]
        if tool == "fine":
            yield {"type": "final", "text": str(args.get("risposta") or act["pensiero"] or "Fatto."), "files": sorted(made)}
            return
        yield {"type": "step", "n": n, "thought": act["pensiero"], "tool": tool, "args": _show_args(tool, args)}
        try:
            if tool == "scarica":
                result = _clip(fetcher(args.get("url", "")))
            elif tool == "leggi_file":
                p = ws / safe_name(args.get("nome"))
                if not p.is_file():
                    raise ValueError("il file «%s» non c'è. File disponibili: %s" % (args.get("nome"), ", ".join(sorted(os.listdir(ws))) or "nessuno"))
                result = _clip(p.read_text(encoding="utf-8", errors="replace"))
            elif tool == "scrivi_file":
                name = safe_name(args.get("nome"))
                body = str(args.get("testo") or "")
                if len(body.encode("utf-8")) > MAX_FILE_BYTES:
                    raise ValueError("file troppo grande (massimo %d KB)" % (MAX_FILE_BYTES // 1000))
                (ws / name).write_text(body, encoding="utf-8")
                made[name] = ws / name
                result = "File «%s» salvato (%d caratteri)." % (name, len(body))
            elif tool == "calcola":
                result = calcola(args.get("espressione"))
            elif tool == "python":
                code = str(args.get("codice") or "")
                if not code.strip():
                    raise ValueError("manca il codice")
                text, produced = python_runner(code, {k: v for k, v in files_in.items()}, ws / "_kaggle")
                for name, src in produced.items():
                    (ws / name).write_bytes(Path(src).read_bytes())
                    made[name] = ws / name
                result = _clip(text or "(nessun testo stampato)") + ("\nFile creati: " + ", ".join(produced) if produced else "")
            else:
                raise ValueError("strumento sconosciuto: «%s». Usa: scarica, leggi_file, scrivi_file, calcola, python, fine." % tool)
            ok = True
        except Exception as e:
            result, ok = "ERRORE: %s" % e, False
        yield {"type": "result", "n": n, "ok": ok, "text": result}
        msgs += [{"role": "assistant", "content": reply},
                 {"role": "user", "content": "Risultato dello strumento «%s»:\n%s" % (tool, result)}]
    # passi finiti senza «fine»: si chiede un riepilogo di ciò che c'è
    try:
        msgs.append({"role": "user", "content": "Hai finito i passi. Scrivi ora la risposta finale all'utente con quello che hai ottenuto "
                                                "(testo semplice, in italiano)."})
        final = backend.generate(msgs, use_cache=False, temperature=0.2, max_tokens=1200)["text"]
        yield {"type": "final", "text": final.strip(), "files": sorted(made)}
    except Exception as e:
        yield {"type": "error", "text": str(e)}


def _show_args(tool, args):
    """Argomenti da mostrare all'utente (senza testi lunghissimi)."""
    out = {}
    for k, v in (args or {}).items():
        v = v if isinstance(v, (int, float)) else str(v)
        out[k] = v if isinstance(v, (int, float)) or len(v) <= 700 else v[:700] + "…"
    return out
