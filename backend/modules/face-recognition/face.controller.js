import { FaceService } from "./face.service.js";
import { normalizeDivisionId } from "../../utils/divisionAccess.js";

// contrôleur reconnaissance faciale
export async function enrollFace(req, res, next) {
  try {
    const { personnel_id, personnelId, agentId, user_id, userId, image } = req.body || {};
    const targetId = personnel_id || personnelId || agentId || user_id || userId;
    const orgId = req.user.organisation_id;

    if (!normalizeDivisionId(targetId)) {
      return res.status(400).json({ message: "L'identifiant de l'agent (personnel_id) est obligatoire." });
    }
    if (!image || typeof image !== "string") {
      return res.status(400).json({ message: "L'image Base64 est obligatoire." });
    }

    const result = await FaceService.enroll(targetId, image, orgId, req.user);
    return res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}


function validJpeg(frame) {
  return typeof frame === "string" && frame.length <= 200_000 && frame.startsWith("data:image/jpeg;base64,");
}

function faceContext(req) {
  return { organisationId: req.user.organisation_id, actor: req.user, sessionId: req.sessionID };
}

export async function startFaceChallenge(req, res, next) {
  try {
    const { image, imageDigest } = req.body || {};
    if (imageDigest !== undefined) {
      if (image !== undefined || typeof imageDigest !== "string" || !/^[a-f0-9]{64}$/.test(imageDigest)) {
        return res.status(400).json({ message: "Empreinte de capture frontale invalide." });
      }
      return res.status(200).json(await FaceService.reserveChallenge(imageDigest, faceContext(req)));
    }
    if (!validJpeg(image)) {
      return res.status(400).json({ message: "Une capture JPEG frontale est requise." });
    }
    return res.status(200).json(await FaceService.startChallenge(image, faceContext(req)));
  } catch (error) {
    next(error);
  }
}

export async function checkInFace(req, res, next) {
  try {
    const { frames, challengeToken, image } = req.body || {};
    if (!Array.isArray(frames) || frames.length < 8 || frames.length > 12
      || frames.some(frame => !validJpeg(frame)) || typeof challengeToken !== "string"
      || !challengeToken || challengeToken.length > 2048
      || (image !== undefined && !validJpeg(image))) {
      return res.status(400).json({ message: "Un challenge et 8 à 12 captures JPEG de rotation sont requis." });
    }

    const result = await FaceService.checkIn(challengeToken, frames, faceContext(req), image);
    return res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function listPersonnel(req, res, next) {
  try {
    const orgId = req.user.organisation_id;
    const personnel = await FaceService.listPersonnelWithEnrollmentStatus(orgId, req.user);
    // Fournit personnel et users pour compatibilité descendante totale
    return res.status(200).json({ personnel, users: personnel });
  } catch (error) {
    next(error);
  }
}

export async function deleteProfile(req, res, next) {
  try {
    const targetId = req.params.personnelId || req.params.userId || req.params.id;
    const orgId = req.user.organisation_id;
    if (!normalizeDivisionId(targetId)) {
      return res.status(400).json({ message: "Identifiant personnel requis." });
    }
    const result = await FaceService.deleteFaceProfile(targetId, orgId, req.user);
    return res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function listAttendances(req, res, next) {
  try {
    const limit = Number(req.query.limit) || 20;
    const orgId = req.user.organisation_id;
    const attendances = await FaceService.getRecentAttendances(limit, orgId, req.user);
    return res.status(200).json({ attendances });
  } catch (error) {
    next(error);
  }
}

export async function healthCheck(req, res, next) {
  try {
    const pythonStatus = await FaceService.checkPythonHealth();
    return res.status(200).json({
      status: "ok",
      module: "face-recognition-orchestrator",
      pythonService: pythonStatus,
    });
  } catch (error) {
    next(error);
  }
}
