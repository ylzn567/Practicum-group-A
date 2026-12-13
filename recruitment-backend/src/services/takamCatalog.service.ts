import { AnyBulkWriteOperation } from "mongoose";
import { TAKAM_EDITION, TAKAM_ROLES } from "../data/takamCatalog.data";
import { BadRequestError } from "../middleware/errorHandler";
import { TakamRoleModel } from "../models/takamRole.model";
import {
  PositionLevel,
  TakamCatalogEdition,
  TakamEducationOption,
  TakamRole,
  TakamRoleData,
  TakamRoleLevel,
} from "../types";

/**
 * קטלוג התכ"ם במסד: סנכרון מקובץ הנתונים, מידע על המהדורה, ועריכה מהממשק.
 * הקובץ (data/takamCatalog.data.ts) הוא המקור. המסד מאפשר תיקונים בתוך אותה מהדורה
 * בלי לחכות לפריסה, ומהדורה חדשה בקובץ גוברת עליהם.
 */

export interface TakamSyncResult {
  inserted: number;
  replaced: number;
  deactivated: number;
  unchanged: number;
}

export interface TakamCatalogInfo {
  current: TakamCatalogEdition;
  activeRoles: number;
  /** תפקידים פעילים ממהדורה ישנה מזו שבקובץ. אחרי סנכרון אמור להיות 0 */
  outdatedRoles: number;
}

const LEVEL_ORDER: PositionLevel[] = ["LEVEL_A", "LEVEL_B", "LEVEL_C", "LEVEL_D"];
const LEVEL_LETTERS: Record<PositionLevel, string> = {
  LEVEL_A: "א'",
  LEVEL_B: "ב'",
  LEVEL_C: "ג'",
  LEVEL_D: "ד'",
};

// ===== אימות תפקיד (מהממשק וגם מהקובץ) =====

const isBlank = (value: unknown) =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new BadRequestError(`${label} הוא שדה חובה`);
  return value.trim();
}

function optionalText(value: unknown, label: string): string {
  if (isBlank(value)) return "";
  if (typeof value !== "string") throw new BadRequestError(`${label} חייב להיות טקסט`);
  return value.trim();
}

function textList(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new BadRequestError(`${label} צריכים להיות רשימה`);
  return value
    .map((line) => (typeof line === "string" ? line.trim() : ""))
    .filter(Boolean);
}

function positiveRate(value: unknown, label: string): number {
  const rate = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
    throw new BadRequestError(`${label} חייב להיות מספר חיובי`);
  }
  return rate;
}

function sanitizeLevels(value: unknown): TakamRoleLevel[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new BadRequestError("לתפקיד חייבת להיות לפחות רמה אחת");
  }
  const seen = new Set<PositionLevel>();
  const levels = value.map((raw): TakamRoleLevel => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const level = item.level as PositionLevel;
    if (!LEVEL_ORDER.includes(level)) throw new BadRequestError(`רמה לא תקינה: ${String(item.level)}`);
    if (seen.has(level)) throw new BadRequestError(`הרמה ${LEVEL_LETTERS[level]} מופיעה יותר מפעם אחת`);
    seen.add(level);

    const where = `ברמה ${LEVEL_LETTERS[level]}`;
    const maxHourlyRate = positiveRate(item.maxHourlyRate, `התעריף המירבי ${where}`);
    const result: TakamRoleLevel = {
      level,
      description: optionalText(item.description, `תיאור התפקיד ${where}`),
      experience: optionalText(item.experience, `הניסיון הנדרש ${where}`),
      maxHourlyRate,
    };
    if (!isBlank(item.ceilingHourlyRate)) {
      result.ceilingHourlyRate = positiveRate(item.ceilingHourlyRate, `תעריף הגג ${where}`);
      // בנספח יג תעריף הגג תמיד מעל המירבי. הפוך הוא כמעט תמיד הקלדה שגויה
      if (result.ceilingHourlyRate < maxHourlyRate) {
        throw new BadRequestError(`תעריף הגג ${where} נמוך מהתעריף המירבי`);
      }
    }
    return result;
  });
  return levels.sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level));
}

/** חלופת השכלה חלה רק על רמות שקיימות בתפקיד, אחרת היא לא תגיע לאף משרה */
function sanitizeEducation(value: unknown, levels: PositionLevel[]): TakamEducationOption[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new BadRequestError("חלופות ההשכלה צריכות להיות רשימה");
  return value.map((raw, index) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const text = requiredText(item.text, `נוסח חלופת ההשכלה ${index + 1}`);
    if (!Array.isArray(item.levels) || item.levels.length === 0) {
      throw new BadRequestError(`יש לבחור לאילו רמות חלה חלופת ההשכלה "${text}"`);
    }
    const optionLevels = [...new Set(item.levels as PositionLevel[])];
    const foreign = optionLevels.filter((level) => !levels.includes(level));
    if (foreign.length > 0) {
      const names = foreign.map((level) => LEVEL_LETTERS[level] ?? String(level)).join(", ");
      throw new BadRequestError(`חלופת ההשכלה "${text}" מתייחסת לרמה שאין בתפקיד: ${names}`);
    }
    return {
      text,
      levels: optionLevels.sort((a, b) => LEVEL_ORDER.indexOf(a) - LEVEL_ORDER.indexOf(b)),
    };
  });
}

/** תפקיד שלם ותקין, רק השדות המוכרים. נקרא על תפקיד ממוזג (הקיים + השינויים) */
function sanitizeRoleData(input: Record<string, unknown>): TakamRoleData {
  const code = requiredText(input.code, "מס\"ד התפקיד");
  const clusterNumber = Number(input.clusterNumber);
  if (!Number.isInteger(clusterNumber) || clusterNumber < 1) {
    throw new BadRequestError("מספר האשכול חייב להיות מספר שלם וחיובי");
  }
  if (input.requiresProcurementApproval !== undefined && typeof input.requiresProcurementApproval !== "boolean") {
    throw new BadRequestError("הסימון \"דורש אישור מינהל הרכש\" חייב להיות כן/לא");
  }
  const levels = sanitizeLevels(input.levels);
  return {
    code,
    clusterNumber,
    clusterName: requiredText(input.clusterName, "שם האשכול"),
    name: requiredText(input.name, "שם התפקיד"),
    aliases: textList(input.aliases, "הכינויים"),
    requiresProcurementApproval: input.requiresProcurementApproval === true,
    levels,
    educationOptions: sanitizeEducation(input.educationOptions, levels.map((item) => item.level)),
    notes: textList(input.notes, "ההערות"),
  };
}

function activeFlag(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new BadRequestError("הסימון \"פעיל\" חייב להיות כן/לא");
  return value;
}

// ===== CRUD מהממשק =====

/** תפקיד חדש שהוסף ידנית: שייך למהדורה הנוכחית, ולכן סנכרון רגיל לא ידרוס אותו */
export async function createTakamRole(body: Partial<TakamRole>): Promise<TakamRole> {
  const data = sanitizeRoleData(body as Record<string, unknown>);
  if (await TakamRoleModel.exists({ code: data.code })) {
    throw new BadRequestError(`התפקיד ${data.code} כבר קיים בקטלוג`);
  }
  return TakamRoleModel.create({ ...data, edition: TAKAM_EDITION.edition, active: true });
}

/**
 * עריכת תפקיד. הקוד והמהדורה נשארים כפי שהם במסד: הקוד הוא מה שמשרות מפנות אליו,
 * והמהדורה היא מה שהסנכרון משווה, כך שעריכה לא "מקדמת" תפקיד ממהדורה ישנה.
 */
export async function updateTakamRole(id: string, body: Partial<TakamRole>): Promise<TakamRole | null> {
  const current = await TakamRoleModel.findById(id).lean<TakamRole>();
  if (!current) return null;
  const changes = (body ?? {}) as Record<string, unknown>;
  const data = sanitizeRoleData({ ...current, ...changes, code: current.code });
  return TakamRoleModel.findByIdAndUpdate(
    id,
    { ...data, edition: current.edition, active: activeFlag(changes.active, current.active) },
    { new: true, runValidators: true }
  );
}

/** משרות שומרות את קוד התפקיד, ולכן לא מוחקים אלא מסמנים כלא פעיל */
export async function deleteTakamRole(): Promise<never> {
  throw new BadRequestError(
    "לא ניתן למחוק תפקיד מהקטלוג, כי משרות מפנות לקוד שלו. כדי שלא יופיע בבחירה, סמנו אותו כלא פעיל."
  );
}

// ===== סנכרון מקובץ הנתונים =====

/** התפקיד כפי שהוא בקובץ, במהדורה הנוכחית. aliases תמיד קיים, כדי שהחלפה תמחק כינויים ישנים */
const fromFile = (role: TakamRoleData) => ({
  ...role,
  aliases: role.aliases ?? [],
  edition: TAKAM_EDITION.edition,
  active: true,
});

/**
 * מיישר את הקטלוג במסד לקובץ, לפי מס"ד התפקיד:
 *   חסר במסד                       -> נוסף
 *   במסד ממהדורה ישנה (או force)   -> מוחלף בנתוני הקובץ
 *   באותה מהדורה                   -> נשאר, כדי לא לדרוס עריכות מהממשק
 *   לא בקובץ וממהדורה ישנה          -> מסומן כלא פעיל (לא נמחק: משרות מפנות אליו)
 * תפקיד שנוסף ידנית במהדורה הנוכחית לא בקובץ, ונשאר כמו שהוא.
 */
export async function syncTakamCatalog({ force = false }: { force?: boolean } = {}): Promise<TakamSyncResult> {
  // קובץ שגוי (למשל אחרי עדכון מהדורה) נעצר כאן, לפני שנכתב משהו למסד
  const fileRoles = TAKAM_ROLES.map((role) => {
    try {
      return sanitizeRoleData(role as unknown as Record<string, unknown>);
    } catch (error) {
      throw new Error(`שגיאה בקובץ הקטלוג בתפקיד ${role.code}: ${(error as Error).message}`);
    }
  });

  const existing = await TakamRoleModel.find({}, { code: 1, edition: 1, active: 1 }).lean<
    Pick<TakamRole, "code" | "edition" | "active">[]
  >();
  const byCode = new Map(existing.map((role) => [role.code, role]));
  const fileCodes = new Set(fileRoles.map((role) => role.code));

  const result: TakamSyncResult = { inserted: 0, replaced: 0, deactivated: 0, unchanged: 0 };
  const operations: AnyBulkWriteOperation<TakamRole>[] = [];

  for (const role of fileRoles) {
    const stored = byCode.get(role.code);
    if (stored && !force && stored.edition >= TAKAM_EDITION.edition) {
      result.unchanged++;
      continue;
    }
    stored ? result.replaced++ : result.inserted++;
    // upsert ולא insert: שני שרתים שעולים יחד לא ייכשלו על מפתח כפול
    operations.push({
      updateOne: { filter: { code: role.code }, update: { $set: fromFile(role) }, upsert: true },
    });
  }

  for (const stored of existing) {
    if (fileCodes.has(stored.code)) continue;
    if (stored.active && stored.edition < TAKAM_EDITION.edition) {
      result.deactivated++;
      operations.push({
        updateOne: { filter: { code: stored.code }, update: { $set: { active: false } } },
      });
    } else {
      result.unchanged++;
    }
  }

  if (operations.length > 0) await TakamRoleModel.bulkWrite(operations, { ordered: false });
  return result;
}

/** שורת סיכום ללוג של השרת ושל הסקריפטים */
export function describeSyncResult(result: TakamSyncResult): string {
  return (
    `קטלוג התכ"ם ${TAKAM_EDITION.notice} מהדורה ${TAKAM_EDITION.edition}: ` +
    `נוספו ${result.inserted}, הוחלפו ${result.replaced}, ` +
    `סומנו כלא פעילים ${result.deactivated}, ללא שינוי ${result.unchanged}`
  );
}

export async function getTakamCatalogInfo(): Promise<TakamCatalogInfo> {
  const [activeRoles, outdatedRoles] = await Promise.all([
    TakamRoleModel.countDocuments({ active: true }),
    TakamRoleModel.countDocuments({ active: true, edition: { $lt: TAKAM_EDITION.edition } }),
  ]);
  return { current: TAKAM_EDITION, activeRoles, outdatedRoles };
}

/** שגיאה שה-errorHandler ממפה ל-404 (לפי err.status) */
const notFound = (message: string) => Object.assign(new Error(message), { status: 404 });

/** מבטל עריכות ידניות של תפקיד אחד ומחזיר אותו לנוסח שבקובץ. null = אין תפקיד כזה במסד */
export async function resetTakamRole(id: string): Promise<TakamRole | null> {
  const current = await TakamRoleModel.findById(id).lean<TakamRole>();
  if (!current) return null;
  const original = TAKAM_ROLES.find((role) => role.code === current.code);
  if (!original) {
    throw notFound(`התפקיד ${current.code} לא מופיע בקובץ הקטלוג (נוסף ידנית או ירד מההודעה), ואין נוסח לשחזר`);
  }
  return TakamRoleModel.findByIdAndUpdate(
    id,
    { $set: fromFile(sanitizeRoleData(original as unknown as Record<string, unknown>)) },
    { new: true, runValidators: true }
  );
}
