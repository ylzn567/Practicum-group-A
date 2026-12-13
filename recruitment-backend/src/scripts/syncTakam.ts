/**
 * סנכרון קטלוג התכ"ם במסד מול קובץ הנתונים (data/takamCatalog.data.ts).
 *
 * הרצה:  npm run sync:takam
 *        npm run sync:takam -- --force    טוען מחדש את כל התפקידים מהקובץ, גם בלי שינוי מהדורה
 *
 * בדרך כלל אין צורך: השרת מסנכרן בכל עלייה. --force נועד לביטול עריכות ידניות
 * מהממשק, או לתיקון בקובץ שלא לווה בהעלאת מספר המהדורה.
 * משרות קיימות לא משתנות בכל מקרה, כי כל משרה שומרת עותק של התפקיד.
 */

import dotenv from "dotenv";
import mongoose from "mongoose";
import { connectDB } from "../config/db";
import { describeSyncResult, syncTakamCatalog } from "../services/takamCatalog.service";

dotenv.config();

async function sync(): Promise<void> {
  await connectDB();
  const force = process.argv.includes("--force");
  if (force) console.log("טעינה מחדש של כל התפקידים מהקובץ (--force)");
  console.log(describeSyncResult(await syncTakamCatalog({ force })));
  await mongoose.disconnect();
}

sync().catch(async (error) => {
  console.error("שגיאה בסנכרון קטלוג התכ\"ם:", error);
  await mongoose.disconnect();
  process.exit(1);
});
