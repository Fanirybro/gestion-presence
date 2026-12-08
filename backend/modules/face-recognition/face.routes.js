import { Router } from "express";
import { requireAuth, requireOrganisation, requirePermission } from "../../middlewares/authMiddlewares.js";
import {
  enrollFace,
  checkInFace,
  startFaceChallenge,
  listPersonnel,
  deleteProfile,
  listAttendances,
  healthCheck,
} from "./face.controller.js";

const router = Router();

router.use(requireAuth, requireOrganisation);

// Routes principales spécifiées dans le cahier des charges
router.post("/enroll", requirePermission("face_enroll"), enrollFace);
router.post("/check-in/challenge", requirePermission("kiosk"), startFaceChallenge);
router.post("/check-in", requirePermission("kiosk"), checkInFace);

// Routes pour l'enrôlement du personnel
router.get("/personnel", requirePermission("agents", "face_enroll"), listPersonnel);
router.get("/users", requirePermission("agents", "face_enroll"), listPersonnel);
router.delete("/personnel/:id", requirePermission("face_enroll"), deleteProfile);
router.delete("/users/:id", requirePermission("face_enroll"), deleteProfile);

// Historique des pointages et diagnostic
router.get("/attendances", requirePermission("kiosk"), listAttendances);
router.get("/health", requirePermission("kiosk", "face_enroll"), healthCheck);

router.use((error, _req, res, next) => {
  if (res.headersSent || !Number.isInteger(error.status) || error.status < 400 || error.status > 599) {
    return next(error);
  }
  return res.status(error.status).json({ message: error.message });
});

export default router;
