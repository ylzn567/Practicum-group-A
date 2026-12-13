import { Types } from "mongoose";
import {
  SUPPLIER_SITE_PREMIUM,
  TAKAM_EDUCATION_CRITERION,
  TAKAM_EXPERIENCE_CRITERION,
  THRESHOLD_STAGE_NAME,
} from "../constants";
import { BadRequestError } from "../middleware/errorHandler";
import { CriterionModel } from "../models/criterion.model";
import { StageModel } from "../models/stage.model";
import { TakamRoleModel } from "../models/takamRole.model";
import {
  CriterionTemplate,
  PositionLevel,
  TakamRole,
  TakamRoleData,
  TakamRoleSnapshot,
  WorkLocation,
} from "../types";

/**
 * הגשר בין קטלוג התכ"ם למשרה: בחירת תפקיד ורמה, העותק שנשמר על המשרה,
 * תנאי הסף שנגזרים ממנו, והתעריף המירבי.
 */

const LEVEL_LETTERS: Record<PositionLevel, string> = {
  LEVEL_A: "א'",
  LEVEL_B: "ב'",
  LEVEL_C: "ג'",
  LEVEL_D: "ד'",
};

/** תפקיד פעיל מהקטלוג, או שגיאה ברורה אם אין כזה */
export async function getActiveTakamRole(code: string): Promise<TakamRole> {
  const role = await TakamRoleModel.findOne({ code: String(code).trim() }).lean<TakamRole>();
  if (!role) throw new BadRequestError(`התפקיד ${code} לא נמצא בקטלוג התכ"ם`);
  if (!role.active) {
    throw new BadRequestError(`התפקיד ${code} (${role.name}) כבר לא קיים בהודעת התכ"ם הנוכחית`);
  }
  return role;
}

/** העותק שנשמר על המשרה: רק הרמה שנבחרה, וחלופות ההשכלה שחלות עליה */
export function buildTakamSnapshot(role: TakamRole, level: PositionLevel | undefined): TakamRoleSnapshot {
  if (!level) throw new BadRequestError("יש לבחור רמה לתפקיד");
  const roleLevel = role.levels.find((item) => item.level === level);
  if (!roleLevel) {
    const existing = role.levels.map((item) => LEVEL_LETTERS[item.level]).join(", ");
    throw new BadRequestError(
      `לתפקיד ${role.code} (${role.name}) אין רמה ${LEVEL_LETTERS[level]} בתכ"ם. הרמות הקיימות: ${existing}`
    );
  }
  return {
    code: role.code,
    name: role.name,
    clusterNumber: role.clusterNumber,
    clusterName: role.clusterName,
    level,
    edition: role.edition,
    description: roleLevel.description,
    experience: roleLevel.experience,
    educationOptions: role.educationOptions
      .filter((option) => option.levels.includes(level))
      .map((option) => option.text),
    maxHourlyRate: roleLevel.maxHourlyRate,
    requiresProcurementApproval: role.requiresProcurementApproval,
    notes: [...role.notes],
  };
}

/** התעריף שספק רשאי להציע לכל היותר: התעריף המירבי, ובאתר הספק בתוספת (נספח א, סעיף 3) */
export function maxAllowedRate(snapshot: TakamRoleSnapshot, workLocation?: WorkLocation): number {
  return snapshot.maxHourlyRate + (workLocation === "SUPPLIER_SITE" ? SUPPLIER_SITE_PREMIUM : 0);
}

export function assertRateWithinTakam(
  rate: number | undefined,
  snapshot: TakamRoleSnapshot,
  workLocation?: WorkLocation
): void {
  if (rate === undefined || rate === null) return;
  const cap = maxAllowedRate(snapshot, workLocation);
  if (rate > cap) {
    const premium = workLocation === "SUPPLIER_SITE" ? ` (כולל תוספת ${SUPPLIER_SITE_PREMIUM} ₪ לאתר ספק)` : "";
    throw new BadRequestError(
      `התעריף השעתי המרבי (${rate} ₪) גבוה מהתעריף המירבי בתכ"ם לתפקיד ${snapshot.code} רמה ${LEVEL_LETTERS[snapshot.level]}: ${cap} ₪${premium}. חריגה מחייבת אישור מינהל הרכש (סעיף 16.3).`
    );
  }
}

/**
 * תנאי הסף של התפקיד, כמו שני השערים בקבצי המפ"ל של המשרד:
 * השכלה (אחת מהחלופות) וניסיון. לפי סעיף 5.6.5 אלה תנאי הסף היחידים בלי אישור מינהל הרכש.
 */
export function buildTakamThresholdCriteria(snapshot: TakamRoleSnapshot): CriterionTemplate[] {
  const where = `תכ"ם ${snapshot.code} ${snapshot.name}, רמה ${LEVEL_LETTERS[snapshot.level]} (מהדורה ${snapshot.edition})`;
  return [
    {
      name: TAKAM_EDUCATION_CRITERION,
      type: "BOOLEAN",
      options: snapshot.educationOptions,
      descriptionGuide: `עמידה באחת מחלופות ההשכלה. ${where}`,
      source: "TAKAM",
    },
    {
      name: TAKAM_EXPERIENCE_CRITERION,
      type: "BOOLEAN",
      descriptionGuide: `${snapshot.experience}. ${where}`,
      source: "TAKAM",
    },
  ];
}

const isThresholdStage = (stage: { name: string; weightPercent?: number }) =>
  (stage.weightPercent ?? 0) === 0 && /תנאי\s*סף/.test(stage.name);

/**
 * מכניס את תנאי הסף של התפקיד לשלב תנאי הסף של המשרה, במקום תנאי סף קודמים מהקטלוג.
 * גם עותק ערוך של תנאי סף מהקטלוג (אותו שם, בלי הסימון) מוחלף: לפי סעיף 5.6.5 את ההשכלה
 * והניסיון של התפקיד לא משנים, ושני קריטריונים באותו שם רק מבלבלים (גם בייבוא המפ"ל).
 * אין שלב כזה? נוצר שלב במשקל 0 בראש הרשימה, והשאר זזים מקום אחד.
 * תנאי סף נוספים שהוזנו ידנית לא נמחקים: הם יסומנו בבדיקת המוכנות כדורשים אישור.
 * only: רק תנאי הסף בשמות האלה (למשל רק זה שנמחק), כדי לא לגעת בעותק ערוך של האחר.
 */
export async function applyTakamThresholds(
  positionId: Types.ObjectId | string,
  snapshot: TakamRoleSnapshot,
  only?: string[]
): Promise<void> {
  const stages = await StageModel.find({ positionId }).sort({ order: 1 });
  const templates = buildTakamThresholdCriteria(snapshot).filter(
    (criterion) => !only || only.includes(criterion.name)
  );
  const takamNames = templates.map((criterion) => criterion.name);
  const stageIds = stages.map((stage) => stage._id);
  // תנאי סף בשמות של התכ"ם, מסומנים או עותקים ערוכים
  await CriterionModel.deleteMany({ stageId: { $in: stageIds }, type: "BOOLEAN", name: { $in: takamNames } });
  // בלי only גם כל מה שמסומן מהקטלוג, כולל של תפקיד קודם בשמות אחרים (אם ישתנו)
  if (!only) await CriterionModel.deleteMany({ stageId: { $in: stageIds }, source: "TAKAM" });

  let stage = stages.find(isThresholdStage);
  if (!stage) {
    await StageModel.updateMany({ positionId }, { $inc: { order: 1 } });
    stage = await StageModel.create({ positionId, name: THRESHOLD_STAGE_NAME, order: 1, weightPercent: 0 });
  }

  // תנאי הסף של התכ"ם קודמים לכל השאר, כמו בעמודות המפ"ל
  const criteria = templates.map((criterion) => ({
    ...criterion,
    stageId: stage._id,
  }));
  const existing = await CriterionModel.find({ stageId: stage._id }).sort({ _id: 1 });
  await CriterionModel.deleteMany({ stageId: stage._id });
  await CriterionModel.insertMany([
    ...criteria,
    ...existing.map((criterion) => {
      const { _id, ...rest } = criterion.toObject();
      return rest;
    }),
  ]);
}

// ===== זיהוי תפקיד מטקסט (שם קובץ מפ"ל, כותרת) =====

const normalize = (text: string) =>
  text.toLowerCase().replace(/[-_/\\.,()"'״׳]/g, " ").replace(/\s+/g, " ").trim();

/**
 * מזהה תפקיד לפי השם או כינוי שמופיע בטקסט. ההתאמה הארוכה ביותר מנצחת,
 * כדי ש"מפתח תוכנה" לא ייתפס כ"מפתח" של תפקיד אחר.
 */
export function matchTakamRole<R extends Pick<TakamRoleData, "code" | "name" | "aliases">>(
  text: string,
  roles: R[]
): R | undefined {
  const haystack = ` ${normalize(text)} `;
  let best: { role: R; length: number } | undefined;
  for (const role of roles) {
    for (const candidate of [role.name, ...(role.aliases ?? [])]) {
      const needle = normalize(candidate);
      if (needle.length < 2) continue;
      // שלם מילים: "UI" לא ייתפס בתוך מילה אחרת
      if (haystack.includes(` ${needle} `) && (!best || needle.length > best.length)) {
        best = { role, length: needle.length };
      }
    }
  }
  return best?.role;
}

// ===== האם תנאי הסף של המשרה הם באמת של התפקיד =====

type ThresholdLike = Pick<CriterionTemplate, "name" | "type" | "options" | "descriptionGuide" | "source">;

const sameList = (a: string[] = [], b: string[] = []) =>
  a.length === b.length && a.every((item, index) => item.trim() === b[index].trim());

/**
 * קריטריון נחשב "מהתכ"ם" רק אם הוא זהה למה שהקטלוג מייצר לתפקיד ולרמה של המשרה.
 * הסימון source לבדו לא מספיק: הוא יכול להגיע מקובץ או מלקוח, ולהיות של תפקיד אחר.
 */
export function isMatchingTakamCriterion(criterion: ThresholdLike, snapshot: TakamRoleSnapshot): boolean {
  if (criterion.type !== "BOOLEAN") return false;
  const expected = buildTakamThresholdCriteria(snapshot).find((item) => item.name === criterion.name);
  if (!expected) return false;
  return (
    sameList(criterion.options, expected.options) &&
    (criterion.descriptionGuide ?? "").trim() === (expected.descriptionGuide ?? "").trim()
  );
}

/**
 * מה חסר או לא תואם בתנאי הסף של המשרה מול התפקיד. רשימה ריקה = תקין.
 * אותו כלל בבדיקת המעבר לוועדה, בייבוא מפ"ל ובבדיקת המוכנות בלקוח (positionReadiness.ts).
 */
export function takamThresholdIssues(criteria: ThresholdLike[], snapshot: TakamRoleSnapshot): string[] {
  return buildTakamThresholdCriteria(snapshot).flatMap((expected) => {
    const tagged = criteria.filter((criterion) => criterion.source === "TAKAM" && criterion.name === expected.name);
    if (tagged.length === 0) {
      const edited = criteria.some((criterion) => criterion.type === "BOOLEAN" && criterion.name === expected.name);
      return [
        edited
          ? `"${expected.name}" נערך ואינו תואם לתפקיד ${snapshot.code}; יש לשחזר אותו מהתכ"ם`
          : `חסר "${expected.name}"`,
      ];
    }
    if (!tagged.some((criterion) => isMatchingTakamCriterion(criterion, snapshot))) {
      return [`"${expected.name}" לא תואם לתפקיד ${snapshot.code} ברמה שנבחרה`];
    }
    return [];
  });
}
