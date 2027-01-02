"""Install the official, versioned Google MediaPipe Face Landmarker bundle."""
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
import os
from hashlib import sha256
import zipfile

MODEL = Path(__file__).parent / "models" / "face_landmarker.task"
URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
MAX_BYTES = 20 * 1024 * 1024
DIGEST = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff"


def valid(path):
    try:
        if path.stat().st_size > MAX_BYTES or sha256(path.read_bytes()).hexdigest() != DIGEST:
            return False
        with zipfile.ZipFile(path) as archive:
            return bool(archive.namelist()) and archive.testzip() is None
    except (OSError, zipfile.BadZipFile):
        return False


def prepare():
    if valid(MODEL):
        return
    MODEL.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with urlopen(URL, timeout=60) as source, NamedTemporaryFile(
            dir=MODEL.parent, delete=False
        ) as target:
            temporary = Path(target.name)
            data = source.read(MAX_BYTES + 1)
            if not data or len(data) > MAX_BYTES:
                raise RuntimeError("Taille inattendue du modèle MediaPipe.")
            target.write(data)
        if not valid(temporary):
            raise RuntimeError("Bundle MediaPipe invalide.")
        os.replace(temporary, MODEL)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


if __name__ == "__main__":
    prepare()
    print("MediaPipe Face Landmarker prêt :", MODEL)
