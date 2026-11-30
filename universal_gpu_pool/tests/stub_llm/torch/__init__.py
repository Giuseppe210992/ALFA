"""«torch» finto per provare llm_runner: due GPU da 15 GB ciascuna."""
import contextlib
import os
import types

float16 = "float16"


def _n():
    return int(os.environ.get("STUB_GPUS", "2"))


cuda = types.SimpleNamespace(is_available=lambda: _n() > 0, device_count=lambda: _n(),
                             mem_get_info=lambda i: (float(os.environ.get("STUB_FREE_GB", "15")) * 2 ** 30, 16 * 2 ** 30),
                             empty_cache=lambda: None)


@contextlib.contextmanager
def no_grad():
    yield


class _Tensor(list):
    shape = (1, 3)

    def to(self, dev):
        return self
