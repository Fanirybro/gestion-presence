import os
from typing import Annotated, Any, List, Literal, Optional
from fastapi import FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import uvicorn
from passive import verify_passive
from active import MODEL_NAME, landmarker, start_challenge, finish_challenge, reserve_challenge, complete_challenge
from utils import get_opencv_models

from utils import (
    decode_base64_image,
    extract_face_embedding,
    verify_face_match,
    verify_head_turn,
)

app = FastAPI(
    title="Face Recognition Microservice",
    description="Microservice isolé de reconnaissance faciale pour pointage de présence.",
    version="1.0.0",
)

# Enable CORS for local development and microservice isolation
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class KnownFaceItem(BaseModel):
    user_id: Any
    embedding: List[float]


class EnrollRequest(BaseModel):
    image: str = Field(..., description="Image encodée en base64")
    user_id: Optional[Any] = Field(None, description="Identifiant de l'utilisateur")


class Profiles(BaseModel):
    known_faces: List[KnownFaceItem] = Field(..., description="Liste des profils enregistrés")
    threshold: Optional[float] = Field(0.55, description="Seuil minimal de similarité cosinique")


class VerifyRequest(Profiles):
    frames: List[Annotated[str, Field(max_length=200_000)]] = Field(min_length=8, max_length=8)
    direction: Literal["left", "right"]


class PassiveRequest(Profiles):
    frames: List[Annotated[str, Field(max_length=200_000)]] = Field(min_length=3, max_length=3)


class ChallengeStartRequest(Profiles):
    image: Annotated[str, Field(max_length=200_000)]


class ChallengeFinishRequest(BaseModel):
    challenge_id: Annotated[str, Field(min_length=20, max_length=128)]
    frames: List[Annotated[str, Field(max_length=200_000)]] = Field(min_length=8, max_length=12)


class ChallengeReserveRequest(BaseModel):
    image_digest: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class ChallengeCompleteRequest(ChallengeFinishRequest, Profiles):
    image: Annotated[str, Field(max_length=200_000)]


@app.on_event("startup")
def warm_active_models():
    # Fails at startup rather than silently falling back to passive validation.
    landmarker()
    get_opencv_models()


@app.post("/challenge/start")
def challenge_start(req: ChallengeStartRequest):
    try:
        return start_challenge(req.image, [item.model_dump() for item in req.known_faces], req.threshold or 0.55)
    except ValueError as error:
        return {"match": False, "liveness_verified": False, "message": str(error), "livenessRejected": True}


@app.post("/challenge/finish")
def challenge_finish(req: ChallengeFinishRequest):
    try:
        return finish_challenge(req.challenge_id, req.frames)
    except ValueError as error:
        return {"match": False, "liveness_verified": False, "message": str(error), "confidence": 0.0}


@app.post("/challenge/reserve")
def challenge_reserve(req: ChallengeReserveRequest):
    try:
        return reserve_challenge(req.image_digest)
    except ValueError as error:
        return {"challenge_required": False, "message": str(error)}


@app.post("/challenge/complete")
def challenge_complete(req: ChallengeCompleteRequest):
    try:
        return complete_challenge(req.challenge_id, req.image, req.frames,
                                  [item.model_dump() for item in req.known_faces], req.threshold or 0.55)
    except ValueError as error:
        return {"match": False, "liveness_verified": False, "message": str(error), "confidence": 0.0}


@app.get("/")
@app.get("/health")
def health_check():
    """Vérification de l'état du microservice."""
    return {
        "status": "online",
        "service": "face-recognition-ai",
        "engine": "opencv_yunet_sface",
        "passive_model": "MiniFASNetV1SE",
        "liveness_model": MODEL_NAME,
        "challenge_ready": True,
        "deferred_challenge_ready": True,
    }


@app.post("/enroll")
def enroll_face(req: EnrollRequest):
    """
    1. Reçoit l'image en Base64.
    2. Détecte le visage et extrait son embedding (128 dimensions).
    3. Renvoie { success: True, embedding: [...] }.
    """
    try:
        img = decode_base64_image(req.image)
        embedding = extract_face_embedding(img)
        return {
            "success": True,
            "user_id": req.user_id,
            "embedding": embedding,
            "dimension": len(embedding),
        }
    except ValueError as ve:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(ve),
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Erreur lors de l'extraction biométrique : {str(exc)}",
        )


@app.post("/verify-passive")
def verify_passive_face(req: PassiveRequest):
    return check_face(req, lambda: verify_passive(req.frames))


# Existing kiosks on main still use this endpoint during the rollout.
@app.post("/verify")
def verify_face(req: VerifyRequest):
    """
    Valide le mouvement demandé, puis compare le visage de départ aux profils.
    """
    return check_face(req, lambda: verify_head_turn(req.frames, req.direction))


def check_face(req, verify):
    try:
        live_embedding = verify()

        # Convert known faces Pydantic models to dicts
        known_faces_data = [item.model_dump() for item in req.known_faces]

        result = verify_face_match(
            live_embedding=live_embedding,
            known_faces=known_faces_data,
            threshold=req.threshold or 0.55,
        )
        return {**result, "liveness_verified": True}
    except ValueError as ve:
        # Visage absent ou image non traitable
        return {
            "match": False,
            "liveness_verified": False,
            "message": str(ve),
            "confidence": 0.0,
        }
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Erreur lors de la vérification biométrique : {str(exc)}",
        )


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)

