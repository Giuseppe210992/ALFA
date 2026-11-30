import os


class _S(object):
    def __init__(self, n, size):
        self.rfilename, self.size = n, size


class HfApi(object):
    def model_info(self, model_id, files_metadata=False):
        gb = float(os.environ.get("STUB_MODEL_GB", "0"))
        if gb < 0:
            raise RuntimeError("offline")
        import types
        return types.SimpleNamespace(siblings=[_S("model.safetensors", int(gb * 1e9)), _S("config.json", 100)])
