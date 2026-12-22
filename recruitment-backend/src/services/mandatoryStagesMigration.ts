import { CriterionModel } from "../models/criterion.model";
import { PositionModel } from "../models/position.model";
import { StageModel } from "../models/stage.model";
import { Position } from "../types";
import { isContentLocked } from "./positionWorkflow";
import { applyTakamThresholds, buildTakamThresholdCriteria, ensureMandatoryStages } from "./takamPosition.service";

/**
 * משרות מלפני שלבי החובה מקבלות אותם: 1. תנאי סף, 2. השכלה.
 * משרה עם תפקיד מהתכ"ם מקבלת גם את תנאי הסף שלו שחסרים לגמרי. בלי תפקיד נבנים רק השלבים.
 * רץ בעליית השרת, ובטוח להריץ שוב: משרה שכבר תקינה לא משתנה.
 * רק משרות שהתוכן שלהן עדיין פתוח: משרה שפורסמה לא משתנה בדיעבד.
 * תנאי סף שנערכו לא נדרסים, כמו בשמירה רגילה: הבדיקה מסמנת אותם, ומשחזרים במפורש.
 */
export async function migrateMandatoryStages(): Promise<number> {
  const positions = await PositionModel.find().lean<(Position & { _id: unknown })[]>();
  let updated = 0;

  for (const position of positions) {
    if (isContentLocked(position.status ?? "DRAFT")) continue;
    const positionId = String(position._id);

    const stages = await StageModel.find({ positionId }).lean();
    const kinds = new Set(stages.map((stage) => stage.kind).filter(Boolean));
    const criteria = await CriterionModel.find({ stageId: { $in: stages.map((stage) => stage._id) } }).lean();
    const missing = position.takamRole
      ? buildTakamThresholdCriteria(position.takamRole)
          .map((criterion) => criterion.name)
          .filter((name) => !criteria.some((criterion) => criterion.name === name))
      : [];

    if (kinds.has("THRESHOLD") && kinds.has("EDUCATION") && missing.length === 0) continue;
    await ensureMandatoryStages(positionId);
    if (position.takamRole && missing.length > 0) {
      await applyTakamThresholds(positionId, position.takamRole, missing);
    }
    updated += 1;
  }
  return updated;
}
