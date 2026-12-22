import { Types } from "mongoose";
import {
  EDUCATION_STAGE_NAME,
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
  StageKind,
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

// ===== שלבי החובה: 1. תנאי סף, 2. השכלה =====

/** סדר שלבי החובה בראש המשרה, והשם שלהם כשהשרת יוצר אותם */
export const MANDATORY_STAGES: { kind: StageKind; name: string }[] = [
  { kind: "THRESHOLD", name: THRESHOLD_STAGE_NAME },
  { kind: "EDUCATION", name: EDUCATION_STAGE_NAME },
];

/** לאיזה שלב חובה שייך תנאי סף של התכ"ם: ההשכלה לשלב משלה, כל השאר לשלב תנאי הסף */
export const mandatoryKindOf = (criterionName: string): StageKind =>
  criterionName === TAKAM_EDUCATION_CRITERION ? "EDUCATION" : "THRESHOLD";

type StageLike = { name: string; weightPercent?: number; kind?: StageKind };

// משרות מלפני שלבי החובה (או מיבוא מפ"ל) מזוהות לפי השם, ורק שלב במשקל 0
const looksLike: Record<StageKind, (stage: StageLike) => boolean> = {
  THRESHOLD: (stage) => (stage.weightPercent ?? 0) === 0 && /תנאי\s*סף/.test(stage.name),
  EDUCATION: (stage) => (stage.weightPercent ?? 0) === 0 && /השכלה/.test(stage.name),
};

/**
 * מוודא שבראש המשרה יש את שני שלבי החובה, מסומנים, במשקל 0 ובסדר הנכון: תנאי סף ואז השכלה.
 * שלב קיים שנראה כמו שלב חובה (משרה ישנה, יבוא מפ"ל) מסומן במקום ליצור כפול.
 * תנאי הסף של ההשכלה מהתכ"ם (גם עותק ערוך באותו שם) עובר לשלב ההשכלה, והניסיון לשלב תנאי הסף.
 * מחזיר את מזהי השלבים לפי סוג.
 */
export async function ensureMandatoryStages(
  positionId: Types.ObjectId | string
): Promise<Record<StageKind, Types.ObjectId>> {
  const stages = await StageModel.find({ positionId }).sort({ order: 1, _id: 1 });
  const ids = {} as Record<StageKind, Types.ObjectId>;
  const taken = new Set<string>();

  for (const { kind, name } of MANDATORY_STAGES) {
    const found =
      stages.find((stage) => stage.kind === kind) ??
      stages.find((stage) => !stage.kind && !taken.has(String(stage._id)) && looksLike[kind](stage));
    const stage = found ?? (await StageModel.create({ positionId, name, weightPercent: 0, kind }));
    ids[kind] = stage._id;
    taken.add(String(stage._id));
  }

  // שלבי החובה ראשונים, וכל השאר אחריהם בסדר שהיה להם
  const rest = stages.filter((stage) => !taken.has(String(stage._id)));
  await Promise.all([
    ...MANDATORY_STAGES.map(({ kind }, index) =>
      StageModel.updateOne({ _id: ids[kind] }, { $set: { kind, order: index + 1, weightPercent: 0 } })
    ),
    ...rest.map((stage, index) =>
      StageModel.updateOne(
        { _id: stage._id },
        // שלב שסומן בעבר ונשאר כפול מאבד את הסימון, כדי שיהיה בדיוק אחד מכל סוג
        { $set: { order: MANDATORY_STAGES.length + index + 1 }, $unset: { kind: 1 } }
      )
    ),
  ]);

  // כל תנאי סף של התכ"ם בשלב שלו
  const allIds = stages.map((stage) => stage._id).concat(Object.values(ids));
  for (const name of [TAKAM_EDUCATION_CRITERION, TAKAM_EXPERIENCE_CRITERION]) {
    const target = ids[mandatoryKindOf(name)];
    await CriterionModel.updateMany(
      { stageId: { $in: allIds, $ne: target }, type: "BOOLEAN", name },
      { $set: { stageId: target } }
    );
  }
  return ids;
}

/**
 * מכניס את תנאי הסף של התפקיד לשלבי החובה של המשרה, במקום תנאי סף קודמים מהקטלוג:
 * הניסיון לשלב 1 (תנאי סף) וההשכלה לשלב 2 (השכלה). שלב חסר נוצר (ensureMandatoryStages).
 * גם עותק ערוך של תנאי סף מהקטלוג (אותו שם, בלי הסימון) מוחלף: לפי סעיף 5.6.5 את ההשכלה
 * והניסיון של התפקיד לא משנים, ושני קריטריונים באותו שם רק מבלבלים (גם בייבוא המפ"ל).
 * תנאי סף נוספים שהוזנו ידנית לא נמחקים: הם יסומנו בבדיקת המוכנות כדורשים אישור.
 * only: רק תנאי הסף בשמות האלה (למשל רק זה שנמחק), כדי לא לגעת בעותק ערוך של האחר.
 */
export async function applyTakamThresholds(
  positionId: Types.ObjectId | string,
  snapshot: TakamRoleSnapshot,
  only?: string[]
): Promise<void> {
  const stageIds = await ensureMandatoryStages(positionId);
  const allStageIds: Types.ObjectId[] = (await StageModel.find({ positionId }, { _id: 1 })).map((stage) => stage._id as Types.ObjectId);
  const templates = buildTakamThresholdCriteria(snapshot).filter(
    (criterion) => !only || only.includes(criterion.name)
  );
  const takamNames = templates.map((criterion) => criterion.name);
  // תנאי סף בשמות של התכ"ם, מסומנים או עותקים ערוכים
  await CriterionModel.deleteMany({ stageId: { $in: allStageIds }, type: "BOOLEAN", name: { $in: takamNames } });
  // בלי only גם כל מה שמסומן מהקטלוג, כולל של תפקיד קודם בשמות אחרים (אם ישתנו)
  if (!only) await CriterionModel.deleteMany({ stageId: { $in: allStageIds }, source: "TAKAM" });

  // בכל שלב חובה תנאי הסף של התכ"ם קודמים לשאר, כמו בעמודות המפ"ל
  for (const { kind } of MANDATORY_STAGES) {
    const stageId = stageIds[kind];
    const ours = templates.filter((criterion) => mandatoryKindOf(criterion.name) === kind);
    if (ours.length === 0) continue;
    const existing = await CriterionModel.find({ stageId }).sort({ _id: 1 });
    await CriterionModel.deleteMany({ stageId });
    await CriterionModel.insertMany([
      ...ours.map((criterion) => ({ ...criterion, stageId })),
      ...existing.map((criterion) => {
        const { _id, ...rest } = criterion.toObject();
        return rest;
      }),
    ]);
  }
}

/**
 * מה לא תקין בשלבי החובה: שלב חסר, ניקוד בשלב ברירה, או תנאי סף של התכ"ם שלא בשלב שלו.
 * רשימה ריקה = תקין. אותו כלל בבדיקת המעבר לוועדה ובלקוח (takamThresholds.ts).
 */
export function mandatoryStageIssues(
  stages: (StageLike & { _id: unknown })[],
  criteria: { stageId: unknown; name: string; type: string }[]
): string[] {
  const issues: string[] = [];
  for (const { kind, name } of MANDATORY_STAGES) {
    const stage = stages.find((item) => item.kind === kind);
    if (!stage) {
      issues.push(`חסר שלב החובה "${name}"`);
      continue;
    }
    const inStage = criteria.filter((criterion) => String(criterion.stageId) === String(stage._id));
    if ((stage.weightPercent ?? 0) !== 0 || inStage.some((criterion) => criterion.type !== "BOOLEAN")) {
      issues.push(`"${stage.name}" הוא שלב ברירה: משקל 0 ותנאי סף בלבד, בלי ניקוד`);
    }
  }
  for (const criterion of criteria) {
    if (criterion.type !== "BOOLEAN") continue;
    if (criterion.name !== TAKAM_EDUCATION_CRITERION && criterion.name !== TAKAM_EXPERIENCE_CRITERION) continue;
    const target = stages.find((stage) => stage.kind === mandatoryKindOf(criterion.name));
    if (target && String(target._id) !== String(criterion.stageId)) {
      issues.push(`"${criterion.name}" צריך להיות בשלב "${target.name}"`);
    }
  }
  return issues;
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
