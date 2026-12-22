import express from "express";
import path from "node:path";
import process from "node:process";
import routes = require("./routes");
import createResumeUploadRoutes = require("./routes/resume-upload.routes");
import createCandidatePhotoRoutes = require("./routes/candidate-photo.routes");
import errorHandler = require("./middleware/error-handler");
import EvaluationService = require("./services/evaluation.service");
import repositories = require("./repository");
import createWorkflowRoutes = require("./routes/workflow.routes");
import SubmissionService = require("./services/submission.service");
import createSubmissionRoutes = require("./routes/submission.routes");
import { groupAIntegration } from "./integrations/group-a";

// הנתיבים של קבוצה ב׳. ה-JSON נקרא רק בהם, כך שהגבלות הגודל והשגיאות שלהם לא חלות על שאר ה-API
const JSON_PATHS = ["/api/candidates", "/api/applications", "/api/evaluation-scores", "/api/tender-summaries", "/api/workflow"];

/**
 * העלאת קורות חיים ותמונות נשמרת בדיסק של השרת (UPLOADS_DIR). אחסון מאובטח לייצור באחריות קבוצה ג׳,
 * ולכן ב-production היא כבויה, אלא אם מגדירים GROUP_B_FILE_UPLOADS=true (כך ב-docker-compose).
 */
function fileUploadsEnabled() {
  return process.env.NODE_ENV !== "production" || process.env.GROUP_B_FILE_UPLOADS === "true";
}

/** כל קבוצה ב׳ כ-Router אחד, שמחובר לשרת המשותף ב-src/index.ts */
export function createGroupBRouter(workflow?: EvaluationService, submissions?: SubmissionService): express.Router {
  const integration = groupAIntegration();
  const router = express.Router();
  if (fileUploadsEnabled()) {
    const uploads = path.resolve(process.env.UPLOADS_DIR ?? "uploads");
    router.use("/api/resumes", createResumeUploadRoutes(path.join(uploads, "resumes")));
    router.use("/api/candidate-photos", createCandidatePhotoRoutes(path.join(uploads, "candidate-photos")));
  }
  router.use("/api/submissions", express.json({ limit: "512kb" }), createSubmissionRoutes(submissions ??
    new SubmissionService(repositories.candidateRepository, repositories.applicationRepository, integration)));
  router.use(JSON_PATHS, express.json());
  router.use("/api/workflow", createWorkflowRoutes(workflow ?? new EvaluationService(
    repositories.applicationRepository, repositories.evaluationScoreRepository, integration,
  )));
  router.use(routes);
  router.use(errorHandler);
  return router;
}
