import { consumeFaceChallenge, issueFaceChallenge } from "./face.challenge.js";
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

export async function startFaceChallenge(req, res, next) {
  try {
    return res.status(201).json(await issueFaceChallenge(req));
  } catch (error) {
    next(error);
  }
}

export async function checkInFace(req, res, next) {
  try {
    const { challengeId, frames } = req.body || {};
    if (typeof challengeId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(challengeId)
      || !Array.isArray(frames) || frames.length !== 8
      || frames.some(frame => typeof frame !== "string" || frame.length > 200_000 || !frame.startsWith("data:image/jpeg;base64,"))) {
      return res.status(400).json({ message: "Une consigne et huit captures JPEG sont requises." });
    }

    const direction = await consumeFaceChallenge(req, challengeId);
    const result = await FaceService.checkIn(frames, direction, {
      organisationId: req.user.organisation_id,
      actor: req.user,
    });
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
