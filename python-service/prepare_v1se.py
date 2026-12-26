"""Download the pinned ONNX export at build time, never during a scan."""
from hashlib import sha384
from pathlib import Path
from urllib.request import urlopen

NAME = "4_0_0_80x80_MiniFASNetV1SE.onnx"
MODEL = Path(__file__).resolve().parent / "models" / NAME
URL = ("https://raw.githubusercontent.com/QingHeYang/Silent-Face-Anti-Spoofing-onnx/"
       "584d4421d7ac42c59e640796f46e886b0095367a/onnx/" + NAME)
DIGEST = "937b39b30112fa42e31b4a4eef2a4ba7888f76cbafc2478d686bda2b45e51f33becdf015db5a851b20b4d2a67a7344f6"


def checked_weights():
    data = MODEL.read_bytes()
    if sha384(data).hexdigest() != DIGEST:
        raise RuntimeError("Empreinte MiniFASNetV1SE invalide.")
    return data


if __name__ == "__main__":
    if not MODEL.exists():
        local = MODEL.parents[2] / "frontend" / "public" / "models" / NAME
        if local.exists():
            data = local.read_bytes()
        else:
            with urlopen(URL, timeout=60) as response:
                data = response.read()
        if sha384(data).hexdigest() != DIGEST:
            raise RuntimeError("Modèle MiniFASNetV1SE invalide.")
        MODEL.write_bytes(data)
    checked_weights()
