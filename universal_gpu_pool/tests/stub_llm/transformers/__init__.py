"""«transformers» finto: stesso uso di llm_runner (tokenizer, modello, generate)."""
import json
import os

_LOG = os.environ.get("STUB_LLM_LOG")


def _log(**kw):
    if _LOG:
        open(_LOG, "a").write(json.dumps(kw) + "\n")


class BitsAndBytesConfig(object):
    def __init__(self, **kw):
        self.kw = kw


class _Ids(list):
    shape = (1, 4)


class _Enc(dict):
    def to(self, dev):
        return self


class AutoTokenizer(object):
    eos_token_id = 0
    chat_template = "x"

    @classmethod
    def from_pretrained(cls, name):
        if os.environ.get("STUB_GATED"):
            raise OSError("401 Client Error: gated repo")
        return cls()

    def apply_chat_template(self, msgs, tokenize=False, add_generation_prompt=True):
        return "|".join(m["content"] for m in msgs)

    def __call__(self, prompt, return_tensors=None):
        e = _Enc(input_ids=_Ids([[1, 2, 3, 4]]))
        e["_prompt"] = prompt
        return e

    def decode(self, ids, skip_special_tokens=True):
        return "RISPOSTA(%s)" % ",".join(str(i) for i in ids)


class _Gen(list):
    pass


class AutoModelForCausalLM(object):
    device = "cpu"

    @classmethod
    def from_pretrained(cls, name, **kw):
        _log(load=name, device_map=kw.get("device_map"), quant=bool(kw.get("quantization_config")),
             dtype=str(kw.get("torch_dtype")), max_memory=kw.get("max_memory"))
        return cls()

    def generate(self, **kw):
        n = kw["max_new_tokens"]
        if n > int(os.environ.get("STUB_MAX_NEW", "100000")):
            raise RuntimeError("CUDA out of memory")
        _log(generate=n, temp=kw["temperature"], sample=kw["do_sample"])
        return [[1, 2, 3, 4] + [7, 8, 9][:min(3, n)]]
