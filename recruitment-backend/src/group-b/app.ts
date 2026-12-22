import cors = require("cors");
import express = require("express");
import process = require("node:process");
import errorHandler = require("./middleware/error-handler");
import EvaluationService = require("./services/evaluation.service");
import SubmissionService = require("./services/submission.service");
import { createGroupBRouter } from "./router";

/**
 * אפליקציה עצמאית של קבוצה ב׳, כמו במאגר המקורי. משמשת רק את הבדיקות שלהם (tests/group-b).
 * השרת האמיתי מחבר את createGroupBRouter ישירות ב-src/index.ts.
 */
function createApp(workflow?: EvaluationService, submissions?: SubmissionService): express.Express {
  const app = express();
  const allowedOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  }));
  app.use(createGroupBRouter(workflow, submissions));
  app.use((_req, res) => {
    res.status(404).json({ message: "הנתיב לא נמצא." });
  });
  app.use(errorHandler);

  return app;
}

export = createApp;
