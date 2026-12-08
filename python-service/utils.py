import base64
import os
import re
from threading import Lock
from typing import Any, Dict, List, Optional, Tuple
import cv2
import numpy as np

import shutil
import tempfile

MODELS_DIR = os.path.join(os.path.dirname(__file__), "models")
YUNET_PATH = os.path.join(MODELS_DIR, "face_detection_yunet.onnx")
SFACE_PATH = os.path.join(MODELS_DIR, "face_recognition_sface.onnx")

_detector = None
_recognizer = None
_models_lock = Lock()


def ensure_ascii_safe_model_path(source_path: str, filename: str) -> str:
    """
    On Windows, OpenCV DNN C++ ONNX parser cannot open paths containing non-ASCII
    characters (such as 'é'). If the source path contains non-ASCII characters,
    copy the model to an ASCII-safe cache directory in LOCALAPPDATA or TEMP.
    """
    try:
        source_path.encode("ascii")
        return source_path
    except UnicodeEncodeError:
        safe_dir = os.path.join(
            os.environ.get("LOCALAPPDATA") or tempfile.gettempdir(),
            "biometric_face_models",
        )
        os.makedirs(safe_dir, exist_ok=True)
        safe_path = os.path.join(safe_dir, filename)
        if not os.path.exists(safe_path) or os.path.getsize(safe_path) != os.path.getsize(source_path):
            shutil.copyfile(source_path, safe_path)
        return safe_path


def get_opencv_models():
    """Lazily load YuNet detector and SFace recognizer."""
    global _detector, _recognizer
    if _detector is None or _recognizer is None:
        if not os.path.exists(YUNET_PATH) or not os.path.exists(SFACE_PATH):
            raise RuntimeError(
                f"Modèles ONNX introuvables dans {MODELS_DIR}. "
                "Veuillez vérifier le téléchargement de YuNet et SFace."
            )
        
        safe_yunet = ensure_ascii_safe_model_path(YUNET_PATH, "face_detection_yunet.onnx")
        safe_sface = ensure_ascii_safe_model_path(SFACE_PATH, "face_recognition_sface.onnx")

        # Initialize detector with default size (320, 320)
        _detector = cv2.FaceDetectorYN_create(
            safe_yunet,
            "",
            (320, 320),
            score_threshold=0.6,
            nms_threshold=0.3,
            top_k=5000,
        )
        _recognizer = cv2.FaceRecognizerSF_create(safe_sface, "")
    return _detector, _recognizer


def decode_base64_image(image_data: str) -> np.ndarray:
    """
    Décode une image encodée en base64 en mémoire vive vers un tableau NumPy (OpenCV BGR).
    Aucun enregistrement sur disque pour respecter les contraintes de sécurité et de confidentialité.
    """
    if not image_data or not isinstance(image_data, str):
        raise ValueError("Données d'image invalides ou absentes.")

    # Remove data URI header if present (ex: data:image/jpeg;base64,...)
    if "," in image_data:
        image_data = image_data.split(",", 1)[1]

    # Clean whitespace or line breaks
    image_data = re.sub(r"\s+", "", image_data)

    try:
        raw_bytes = base64.b64decode(image_data)
    except Exception as exc:
        raise ValueError("Échec du décodage Base64 de l'image.") from exc

    if len(raw_bytes) == 0:
        raise ValueError("L'image fournie est vide.")

    # Decode directly in RAM buffer
    nparr = np.frombuffer(raw_bytes, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    if img is None:
        raise ValueError("Impossible de décoder le format de l'image.")

    return img


def extract_face_embedding(img: np.ndarray) -> List[float]:
    """
    Détecte le visage et extrait un vecteur biométrique (embedding) de 128 dimensions
    via les modèles de Deep Learning OpenCV YuNet + SFace ONNX.
    """
    embedding, _ = describe_face(img)
    return embedding


def select_pointage_face(faces: np.ndarray) -> np.ndarray:
    """Isole le visage principal et détecte un second visage de taille significative."""
    main = max(faces, key=lambda item: item[2] * item[3])
    if len(faces) == 1:
        return main
    main_area = float(main[2] * main[3])
    for other in faces:
        other_area = float(other[2] * other[3])
        # Les petits visages en arrière-plan ne participent pas au pointage.
        if other_area < main_area * 0.25:
            continue

        top_left = np.maximum(main[:2], other[:2])
        bottom_right = np.minimum(main[:2] + main[2:4], other[:2] + other[2:4])
        overlap = float(np.prod(np.maximum(0, bottom_right - top_left)))
        landmarks_distance = float(np.linalg.norm(main[8:10] - other[8:10]))
        # Deux cadres qui couvrent la même zone et trouvent le même nez sont un doublon.
        if overlap >= other_area * 0.65 and landmarks_distance <= min(main[2], main[3]) * 0.15:
            continue
        raise ValueError("Plusieurs visages sont visibles au premier plan. Placez-vous seul devant la caméra.")
    return main


def describe_face(img: np.ndarray, require_single: bool = False) -> Tuple[List[float], float]:
    """Renvoie le vecteur du visage et la position du nez le long de l'axe des yeux."""
    with _models_lock:
        detector, recognizer = get_opencv_models()
        h, w = img.shape[:2]
        detector.setInputSize((w, h))
        _, faces = detector.detect(img)
        if faces is None or len(faces) == 0:
            raise ValueError("Aucun visage détecté sur l'image.")
        face = select_pointage_face(faces) if require_single else max(faces, key=lambda item: item[2] * item[3])
        feature = recognizer.feature(recognizer.alignCrop(img, face))

    norm = np.linalg.norm(feature)
    if norm > 0:
        feature = feature / norm

    eye_a, eye_b = sorted((face[4:6], face[6:8]), key=lambda eye: eye[0])
    axis = eye_b - eye_a
    squared_eye_distance = float(np.dot(axis, axis))
    if squared_eye_distance < 1:
        raise ValueError("Éloignement ou orientation du visage non exploitable.")
    eye_center = (eye_a + eye_b) / 2
    nose_position = float(np.dot(face[8:10] - eye_center, axis) / squared_eye_distance)
    return feature.flatten().tolist(), nose_position


def verify_head_turn(frames: List[str], direction: str) -> List[float]:
    """Exige un départ de face suivi de deux captures dans la direction demandée."""
    baseline, start_pose = describe_face(decode_base64_image(frames[0]), require_single=True)
    if abs(start_pose) > 0.22:
        raise ValueError("Regardez la caméra de face avant de tourner la tête.")

    # Images non inversées : la gauche de l'agent est à droite dans l'image.
    sign = 1 if direction == "left" else -1
    consecutive = 0
    for frame in frames[1:]:
        embedding, pose = describe_face(decode_base64_image(frame), require_single=True)
        turned = sign * (pose - start_pose) >= 0.25 and sign * pose >= 0.20
        if cosine_similarity(baseline, embedding) < 0.55:
            if turned:
                raise ValueError("Tournez moins la tête et gardez les deux yeux visibles.")
            raise ValueError("Gardez le même visage dans le cadre pendant le mouvement.")
        consecutive = consecutive + 1 if turned else 0
        if consecutive >= 2:
            return baseline

    raise ValueError("Mouvement non validé. Tournez la tête dans la direction indiquée.")



def cosine_similarity(vec_a: List[float], vec_b: List[float]) -> float:
    """Calcule la similarité cosinique entre deux vecteurs."""
    a = np.array(vec_a, dtype=np.float32).flatten()
    b = np.array(vec_b, dtype=np.float32).flatten()
    norm_a = np.linalg.norm(a)
    norm_b = np.linalg.norm(b)
    if norm_a == 0 or norm_b == 0:
        return 0.0
    sim = float(np.dot(a, b) / (norm_a * norm_b))
    return max(-1.0, min(1.0, sim))


def verify_face_match(
    live_embedding: List[float],
    known_faces: List[Dict[str, Any]],
    threshold: float = 0.55,
) -> Dict[str, Any]:
    """
    Compare l'embedding direct avec la liste des visages connus.
    Renvoie le candidat ayant la plus forte similarité si celle-ci dépasse le seuil.
    """
    if not known_faces:
        return {"match": False, "message": "Aucun visage connu fourni pour la comparaison."}

    best_match_user_id = None
    best_confidence = -1.0

    for item in known_faces:
        user_id = item.get("user_id")
        known_emb = item.get("embedding")

        if not known_emb or user_id is None:
            continue

        sim = cosine_similarity(live_embedding, known_emb)

        # Map cosine similarity to 0..1 confidence score
        # For normalized embeddings, positive values range from 0 to 1
        confidence = max(0.0, sim)

        if confidence > best_confidence:
            best_confidence = confidence
            best_match_user_id = user_id

    if best_confidence >= threshold and best_match_user_id is not None:
        return {
            "match": True,
            "user_id": best_match_user_id,
            "confidence": round(best_confidence, 2),
        }

    return {
        "match": False,
        "confidence": round(max(0.0, best_confidence), 2),
        "threshold": threshold,
    }

