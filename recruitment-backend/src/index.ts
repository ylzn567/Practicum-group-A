import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import { connectDB } from "./config/db";
import apiRoutes from "./routes";
import { errorHandler } from "./middleware/errorHandler";
import { describeSyncResult, syncTakamCatalog } from "./services/takamCatalog.service";
import { migrateMandatoryStages } from "./services/mandatoryStagesMigration";
import { createGroupBRouter } from "./group-b/router";

dotenv.config();

const app = express();
app.use(cors());
// קבוצה ב׳ (מועמדים, הגשות, הערכות, מפ"ל) לפני express.json: ייבוא הגשות מקבל גוף גדול יותר מברירת המחדל
app.use(createGroupBRouter());
app.use(express.json());

const PORT = process.env.PORT || 5000;

// הסנכרון רץ אחרי החיבור ולא חוסם את עליית השרת. כשל בו נרשם בלוג בלבד,
// והמשרות ממשיכות לעבוד מול הקטלוג שכבר במסד
const db = connectDB();
db.then(() => syncTakamCatalog())
  .then((result) => console.log(describeSyncResult(result)))
  .catch((error) => console.error("סנכרון קטלוג התכ\"ם נכשל:", error));

// משרות קיימות מקבלות את שלבי החובה (1. תנאי סף, 2. השכלה). כשל נרשם בלוג, והשמירה הבאה של משרה תשלים
db.then(() => migrateMandatoryStages())
  .then((count) => count > 0 && console.log(`שלבי החובה נוספו ל-${count} משרות`))
  .catch((error) => console.error("הוספת שלבי החובה למשרות קיימות נכשלה:", error));

app.get("/", (_req, res) => {
  res.send("Recruitment Backend API is running");
});

app.use("/api", apiRoutes);
app.use(errorHandler); // חייב להיות אחרון

// ב-Express 5 שגיאת האזנה (למשל פורט שתפוס בידי שרת קודם) מגיעה לכאן ולא נזרקת.
// בלי הבדיקה השרת מדפיס שהוא רץ, והבקשות ממשיכות להגיע לשרת הישן
app.listen(PORT, (error) => {
  if (error) {
    console.error(`השרת לא עלה על פורט ${PORT}: ${error.message}`);
    process.exit(1);
  }
  console.log(`Server running on port ${PORT}`);
});
