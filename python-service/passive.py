"""Passive presentation check on the same YuNet box used for SFace."""
from functools import lru_cache
from threading import Lock

import cv2
import numpy as np

from prepare_v1se import checked_weights
from utils import (cosine_similarity, decode_base64_image, get_opencv_models,
                   select_pointage_face, _models_lock)

# Experimental threshold, to calibrate with the actual kiosk camera.
MIN_LIVE = 0.80
MAX_SUSPECTED_MEDIA = 0.20
_net_lock = Lock()


@lru_cache(maxsize=1)
def network():
    return cv2.dnn.readNetFromONNX(np.frombuffer(checked_weights(), np.uint8))


def live_score(image, face):
    h, w = image.shape[:2]
    x, y, width, height = map(float, face[:4])
    if min(width, height) < 90:
        raise ValueError("Rapprochez-vous de la caméra.")
    factor = min(4.0, w / width, h / height)
    cw, ch = round(width * factor), round(height * factor)
    left = max(0, min(w - cw, round(x + (width - cw) / 2)))
    top = max(0, min(h - ch, round(y + (height - ch) / 2)))
    crop = image[top:top + ch, left:left + cw]
    # V1SE expects raw BGR values, not normalized RGB. Class 1 is live.
    blob = cv2.dnn.blobFromImage(crop, size=(80, 80), swapRB=False)
    with _net_lock:
        net = network()
        net.setInput(blob)
        logits = net.forward().flatten().copy()
    if logits.size != 3 or not np.isfinite(logits).all():
        raise RuntimeError("Sortie MiniFASNet invalide.")
    weights = np.exp(logits - logits.max())
    return float(weights[1] / weights.sum())


def inspect_frame(image):
    with _models_lock:
        detector, recognizer = get_opencv_models()
        detector.setInputSize((image.shape[1], image.shape[0]))
        _, faces = detector.detect(image)
        if faces is None or not len(faces):
            raise ValueError("Aucun visage détecté. Regardez la caméra.")
        face = select_pointage_face(faces).copy()
        feature = recognizer.feature(recognizer.alignCrop(image, face)).flatten().copy()
    norm = np.linalg.norm(feature)
    if not np.isfinite(norm) or norm <= 0:
        raise ValueError("Visage inexploitable. Recommencez.")
    return (feature / norm).tolist(), live_score(image, face)


def verify_passive(frames):
    if len(frames) != 3:
        raise ValueError("Trois captures sont nécessaires.")
    thumbnails = []
    scores = []
    baseline = None
    for frame in frames:
        image = decode_base64_image(frame)
        # Compare low-resolution luminance so JPEG noise alone does not
        # count as a new capture. This is not a guarantee of camera origin.
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        thumb = cv2.resize(gray, (48, 48), interpolation=cv2.INTER_AREA)
        if any(np.array_equal(thumb, previous) for previous in thumbnails):
            raise ValueError("Image figée. Relancez la caméra et réessayez.")
        thumbnails.append(thumb)
        embedding, score = inspect_frame(image)
        if not 0 <= score <= 1:
            raise ValueError("Analyse impossible. Relancez le pointage.")
        scores.append(score)
        if baseline is None:
            baseline = embedding
        elif not cosine_similarity(baseline, embedding) >= 0.55:
            raise ValueError("Le visage a changé pendant la capture. Réessayez seul devant la caméra.")
    if max(cv2.absdiff(thumbnails[0], t).mean() for t in thumbnails[1:]) < 0.25:
        raise ValueError("Image figée. Relancez la caméra et réessayez.")
    # Only flag possible media when all three frames agree.
    if max(scores) <= MAX_SUSPECTED_MEDIA:
        raise ValueError("Photo ou vidéo suspectée. Présentez votre visage directement à la caméra.")
    if min(scores) < MIN_LIVE:
        raise ValueError("Vivacité incertaine. Placez-vous face à la caméra dans un endroit bien éclairé.")
    return baseline
