"""Active head-turn challenge. Only the first capture is identified with SFace."""
from dataclasses import dataclass
from functools import lru_cache
from math import atan2, degrees, hypot
from pathlib import Path
import hashlib
import secrets
from threading import Lock
from time import monotonic

import cv2
import numpy as np

from utils import decode_base64_image, describe_face, verify_face_match, ensure_ascii_safe_model_path
from prepare_mediapipe import prepare

MODEL_PATH = Path(__file__).parent / "models" / "face_landmarker.task"
MODEL_NAME = "MediaPipeFaceLandmarker"
TTL_SECONDS = 25
MAX_CHALLENGES = 256
FRONTAL_LIMIT = 12
TURN_DEGREES = 22
MIN_FRAMES = 8
MAX_FRAMES = 12

@dataclass(frozen=True)
class Pose:
    yaw: float
    x: float
    y: float
    width: float
    height: float

@dataclass(frozen=True)
class Challenge:
    pose: Pose
    direction: str
    result: dict
    expires: float

_challenges = {}
_challenges_lock = Lock()
_landmarker_lock = Lock()


@lru_cache(maxsize=1)
def landmarker():
    # Lazy import: enrollment and the existing passive lab still work independently.
    import mediapipe as mp
    # Native Render installs requirements without invoking the Docker build.
    # Validate or download the pinned bundle during startup, never during a scan.
    prepare()
    path = ensure_ascii_safe_model_path(str(MODEL_PATH), MODEL_PATH.name)
    return mp.tasks.vision.FaceLandmarker.create_from_options(
        mp.tasks.vision.FaceLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=path),
            running_mode=mp.tasks.vision.RunningMode.IMAGE,
            num_faces=2,
            min_face_detection_confidence=0.5,
            min_face_presence_confidence=0.5,
            output_facial_transformation_matrixes=True,
        )
    )


def pose_from_result(result):
    if len(result.face_landmarks) != 1:
        raise ValueError("Gardez un seul visage visible dans le cadre pendant la vérification.")
    if len(result.facial_transformation_matrixes) != 1:
        raise ValueError("Orientation du visage non exploitable.")
    matrix = np.asarray(result.facial_transformation_matrixes[0], dtype=float)
    if matrix.shape != (4, 4) or not np.isfinite(matrix).all():
        raise ValueError("Orientation du visage non exploitable.")
    # Canonical face forward axis (+Z). Raw camera image is NOT mirrored:
    # positive yaw points towards the image's right = the person's left.
    yaw = degrees(atan2(matrix[0, 2], matrix[2, 2]))
    xy = np.asarray([(p.x, p.y) for p in result.face_landmarks[0]], dtype=float)
    if not len(xy) or not np.isfinite(xy).all():
        raise ValueError("Visage non exploitable.")
    lo, hi = xy.min(axis=0), xy.max(axis=0)
    width, height = hi - lo
    if min(width, height) < 0.10 or np.any(lo < -0.04) or np.any(hi > 1.04):
        raise ValueError("Gardez le visage entier dans le cadre.")
    return Pose(yaw, *(lo + hi) / 2, width, height)


def detect_pose(image):
    import mediapipe as mp
    rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    with _landmarker_lock:
        result = landmarker().detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
    return pose_from_result(result)


def close_track(previous, current):
    # Spatial continuity only; this is NOT a second identity comparison.
    scale = max(previous.width, previous.height)
    return (hypot(current.x - previous.x, current.y - previous.y) <= scale * 0.50
            and 0.55 <= current.width / previous.width <= 1.65
            and 0.65 <= current.height / previous.height <= 1.55)


def validate_rotation(baseline, direction, samples):
    sign = 1 if direction == "left" else -1
    previous = baseline
    previous_digest = None
    consecutive = 0
    count = 0
    for pose, digest in samples:
        count += 1
        if not close_track(previous, pose) or not close_track(baseline, pose):
            raise ValueError("Gardez votre visage dans le cadre et tournez seulement la tête.")
        if count == 1 and abs(pose.yaw - baseline.yaw) > FRONTAL_LIMIT:
            raise ValueError("Regardez de face jusqu’à l’apparition de la consigne.")
        delta = sign * (pose.yaw - baseline.yaw)
        turned = delta >= TURN_DEGREES and sign * pose.yaw >= 16
        if delta <= -TURN_DEGREES:
            raise ValueError("Mauvaise direction. Suivez la consigne affichée.")
        if digest != previous_digest:
            consecutive = consecutive + 1 if turned else 0
        elif not turned:
            consecutive = 0
        previous = pose
        previous_digest = digest
    # The user is asked to hold the turned head until capture ends.
    if count < MIN_FRAMES or consecutive < 2:
        raise ValueError("Mouvement non validé. Tournez légèrement la tête dans le sens indiqué et maintenez.")


def start_challenge(image, known_faces, threshold):
    img = decode_base64_image(image)
    initial_pose = detect_pose(img)
    if abs(initial_pose.yaw) > FRONTAL_LIMIT:
        raise ValueError("Regardez la caméra de face avant de commencer.")
    # YuNet + SFace are invoked ONCE per attempt, on the original frontal image.
    embedding, _ = describe_face(img, require_single=True)
    result = verify_face_match(embedding, known_faces, threshold)
    if not result["match"]:
        return {**result, "challenge_required": False, "liveness_verified": False}
    direction = secrets.choice(("left", "right"))
    challenge_id = secrets.token_urlsafe(32)
    now = monotonic()
    with _challenges_lock:
        expired = [key for key, value in _challenges.items() if value.expires <= now]
        for key in expired:
            del _challenges[key]
        if len(_challenges) >= MAX_CHALLENGES:
            raise RuntimeError("Service de vivacité occupé. Réessayez.")
        _challenges[challenge_id] = Challenge(initial_pose, direction, result, now + TTL_SECONDS)
    return {**result, "challenge_required": True, "challenge_id": challenge_id,
            "direction": direction, "expires_in": TTL_SECONDS}


def finish_challenge(challenge_id, frames):
    # Consume before inference, including failures and concurrent requests.
    with _challenges_lock:
        challenge = _challenges.pop(challenge_id, None)
    if challenge is None or monotonic() >= challenge.expires:
        raise ValueError("Challenge expiré ou déjà utilisé. Recommencez le pointage.")
    if not MIN_FRAMES <= len(frames) <= MAX_FRAMES:
        raise ValueError("Séquence de rotation incomplète.")

    def samples():
        for value in frames:
            image = decode_base64_image(value)
            yield detect_pose(image), hashlib.sha256(image.tobytes()).digest()

    validate_rotation(challenge.pose, challenge.direction, samples())
    return {**challenge.result, "liveness_verified": True}
