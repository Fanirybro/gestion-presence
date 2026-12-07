import { Router } from "express";
import { requireAuth, requireOrganisation, requirePermission, requireRole } from "../middlewares/authMiddlewares.js";
import { getDivisions, createDivision, updateDivision, deleteDivision, assignPersonnelsToDivision } from "../controllers/personnelsControllers.js";

const router = Router();
router.use(requireAuth, requireOrganisation);
router.get("/", getDivisions);
router.post("/", requireRole("SUPERADMIN"), createDivision);
router.patch("/:id", requirePermission("departments"), updateDivision);
router.delete("/:id", requirePermission("departments"), deleteDivision);
router.post("/:id/assign-personnels", requirePermission("departments"), assignPersonnelsToDivision);

export default router;

