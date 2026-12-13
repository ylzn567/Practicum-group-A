import { Router } from "express";
import { createGenericRouter } from "./generic.router";
import { takamRoleRepository } from "../models/takamRole.model";
import {
  createTakamRole,
  deleteTakamRole,
  getTakamCatalogInfo,
  resetTakamRole,
  syncTakamCatalog,
  updateTakamRole,
} from "../services/takamCatalog.service";

const router = Router();

// הנתיבים הייעודיים לפני ה-CRUD הגנרי, אחרת "/info" ייתפס כ-"/:id"

/** המהדורה שבקובץ בשרת, וכמה תפקידים פעילים / ממהדורה ישנה יש במסד */
router.get("/info", async (_req, res) => {
  res.json(await getTakamCatalogInfo());
});

/** טעינת הקטלוג מהקובץ. force=true דורס גם עריכות ידניות באותה מהדורה */
router.post("/sync", async (req, res) => {
  res.json(await syncTakamCatalog({ force: req.body?.force === true }));
});

/** החזרת תפקיד אחד לנוסח שבקובץ */
router.post("/:id/reset", async (req, res) => {
  const role = await resetTakamRole(String(req.params.id));
  role ? res.json(role) : res.status(404).json({ error: "Not found" });
});

// active מסונן כמחרוזת ("true"), ו-mongoose ממיר לבוליאני לפי ה-schema
router.use(
  createGenericRouter(takamRoleRepository, {
    filterableFields: ["clusterNumber", "code", "active"],
    create: createTakamRole,
    update: updateTakamRole,
    remove: deleteTakamRole,
  })
);

export default router;
