#!/usr/bin/env python3
"""Esegue un modello LLM di Hugging Face su Kaggle e risponde a una o più richieste.

Sceglie da solo come caricarlo: a piena precisione se entra nelle GPU, altrimenti compresso a 8 o 4 bit; se ci sono due GPU
il modello si distribuisce su entrambe (device_map="auto"). Se non entra neanche compresso, lo dice con i numeri.

Risultati in --out:  RISPOSTA.txt (testo da mostrare), answers.jsonl (id, richiesta, risposta), summary.json.
Uso:  python llm_runner.py --model Qwen/Qwen2.5-7B-Instruct --prompts richieste.json --out risultati/
"""
import argparse
import json
import os
import re
import sys
import time


def log(msg):
    print("[llm] " + msg, flush=True)


def param_billions(model_id):
    """Stima i miliardi di parametri dal nome (es. 'Qwen2.5-14B-Instruct' -> 14), se non si conoscono le dimensioni dei file."""
    m = re.findall(r"(\d+(?:\.\d+)?)\s*[bB](?![a-zA-Z])", model_id)
    return float(m[-1]) if m else None


def model_size_gb(model_id):
    """Dimensione dei pesi in GB dal catalogo di Hugging Face (somma dei .safetensors, altrimenti dei .bin)."""
    try:
        from huggingface_hub import HfApi
        info = HfApi().model_info(model_id, files_metadata=True)
        files = [(s.rfilename, s.size or 0) for s in info.siblings]
        st = sum(sz for n, sz in files if n.endswith(".safetensors"))
        if not st:
            st = sum(sz for n, sz in files if n.endswith(".bin"))
        if st:
            return st / 1e9
    except Exception as e:
        log("dimensione del modello non letta dal catalogo (%s): la stimo dal nome" % type(e).__name__)
    b = param_billions(model_id)
    return b * 2.0 if b else None


def choose_mode(size_gb, free_gb, quant="auto"):
    """-> (modalità, GB stimati). Margine del 15% per le attivazioni; 8 bit = metà dei pesi, 4 bit = un quarto + 10%."""
    need = {"none": size_gb * 1.15, "8bit": size_gb * 0.5 * 1.15, "4bit": size_gb * 0.25 * 1.25}
    if quant != "auto":
        return quant, need[quant]
    for mode in ("none", "8bit", "4bit"):
        if need[mode] <= free_gb:
            return mode, need[mode]
    return None, need["4bit"]


def gpu_memory():
    """[(indice, GB liberi)] per ogni GPU."""
    import torch
    out = []
    for i in range(torch.cuda.device_count()):
        free, _total = torch.cuda.mem_get_info(i)
        out.append((i, free / 2 ** 30))
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", required=True)
    ap.add_argument("--prompts", required=True, help="file JSON: lista di {id, prompt}")
    ap.add_argument("--out", required=True)
    ap.add_argument("--quant", default="auto", choices=["auto", "none", "8bit", "4bit"])
    ap.add_argument("--max-new-tokens", type=int, default=512)
    ap.add_argument("--temperature", type=float, default=0.3)
    ap.add_argument("--system", default="")
    a = ap.parse_args(argv)

    os.makedirs(a.out, exist_ok=True)
    prompts = json.load(open(a.prompts, encoding="utf-8"))
    if not prompts:
        sys.exit("nessuna richiesta da eseguire")

    import torch
    gpus = gpu_memory() if torch.cuda.is_available() else []
    free = sum(g for _i, g in gpus)
    log("GPU: %s (liberi %.1f GB in tutto)" % (", ".join("#%d %.1f GB" % g for g in gpus) or "nessuna", free))
    size = model_size_gb(a.model)
    summary = {"model": a.model, "gpus": len(gpus), "free_gb": round(free, 1), "weights_gb": round(size, 1) if size else None}
    mode = a.quant if a.quant != "auto" else "4bit"
    if size and gpus:
        mode, need = choose_mode(size, free * 0.92, a.quant)
        if mode is None:
            sys.exit("Il modello %s pesa circa %.0f GB: anche compresso a 4 bit servirebbero circa %.0f GB, ma le GPU gratuite di Kaggle "
                     "ne danno circa %.0f. Scegli un modello più piccolo (per esempio con «7B» o «14B» nel nome)." % (a.model, size, need, free))
        log("pesi ~%.1f GB, memoria GPU %.1f GB -> carico in modalità %s (servono ~%.1f GB)" % (size, free, mode, need))
    summary["mode"] = mode

    from transformers import AutoModelForCausalLM, AutoTokenizer
    kw = {"device_map": "auto", "low_cpu_mem_usage": True}
    if gpus:
        kw["max_memory"] = {i: "%dGiB" % max(1, int(g * 0.92)) for i, g in gpus}
        kw["max_memory"]["cpu"] = "24GiB"
    if mode in ("4bit", "8bit"):
        try:
            from transformers import BitsAndBytesConfig
            kw["quantization_config"] = (BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.float16)
                                         if mode == "4bit" else BitsAndBytesConfig(load_in_8bit=True))
        except Exception as e:
            log("compressione non disponibile (%s): carico a 16 bit" % type(e).__name__)
            summary["mode"] = mode = "none"
    if mode == "none":
        kw["torch_dtype"] = torch.float16           # le T4 non hanno bfloat16
    t0 = time.time()
    try:
        tok = AutoTokenizer.from_pretrained(a.model)
        model = AutoModelForCausalLM.from_pretrained(a.model, **kw)
    except Exception as e:
        msg = str(e)
        if "401" in msg or "gated" in msg.lower() or "restricted" in msg.lower():
            sys.exit("Il modello %s richiede di accettare la licenza su Hugging Face (e un token): scegline uno libero, per esempio "
                     "Qwen/Qwen2.5-7B-Instruct." % a.model)
        raise
    summary["load_s"] = round(time.time() - t0)
    log("modello pronto in %d s" % summary["load_s"])

    answers, tokens, t1 = [], 0, time.time()
    for n, p in enumerate(prompts, 1):
        text = p["prompt"] if isinstance(p, dict) else str(p)
        pid = p.get("id", n) if isinstance(p, dict) else n
        msgs = ([{"role": "system", "content": a.system}] if a.system else []) + [{"role": "user", "content": text}]
        try:
            prompt = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True) if getattr(tok, "chat_template", None) else text
        except Exception:
            prompt = text
        enc = tok(prompt, return_tensors="pt").to(model.device)
        new = a.max_new_tokens
        while True:
            try:
                with torch.no_grad():
                    gen = model.generate(**enc, max_new_tokens=new, do_sample=a.temperature > 0,
                                         temperature=max(a.temperature, 1e-3), top_p=0.9, pad_token_id=tok.eos_token_id)
                break
            except Exception as e:
                if "out of memory" in str(e).lower() and new > 64:
                    new //= 2
                    log("memoria GPU esaurita: riprovo con %d token" % new)
                    torch.cuda.empty_cache()
                    continue
                raise
        out_ids = gen[0][enc["input_ids"].shape[1]:]
        tokens += len(out_ids)
        answers.append({"id": pid, "prompt": text, "answer": tok.decode(out_ids, skip_special_tokens=True).strip()})
        log("%d/%d fatto" % (n, len(prompts)))
    summary["seconds"] = round(time.time() - t1, 1)
    summary["tokens_per_s"] = round(tokens / max(summary["seconds"], 0.1), 1)

    with open(os.path.join(a.out, "answers.jsonl"), "w", encoding="utf-8") as f:
        for r in answers:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with open(os.path.join(a.out, "RISPOSTA.txt"), "w", encoding="utf-8") as f:
        f.write(answers[0]["answer"] if len(answers) == 1 else
                "\n\n".join("%s) %s\n%s" % (r["id"], r["prompt"][:120], r["answer"]) for r in answers))
    with open(os.path.join(a.out, "summary.json"), "w") as f:
        json.dump(summary, f, indent=1)
    log("fatto: %d risposte, %.1f token/s, modalità %s" % (len(answers), summary["tokens_per_s"], summary["mode"]))


if __name__ == "__main__":
    main()
