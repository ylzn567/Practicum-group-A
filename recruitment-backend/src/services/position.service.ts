import { Types } from "mongoose";
import {
  DEFAULT_COST_WEIGHT_PERCENT,
  DEFAULT_MIN_QUALITY_SCORE,
  MAX_COST_WEIGHT_PERCENT,
  MAX_MONTHLY_HOURS,
  MIN_COST_WEIGHT_PERCENT,
  MIN_QUALITY_SCORE_CEILING,
  MIN_QUALITY_SCORE_FLOOR,
} from "../constants";
import { BadRequestError } from "../middleware/errorHandler";
import { criterionFields, CriterionModel } from "../models/criterion.model";
import { jobCategoryRepository } from "../models/jobCategory.model";
import { positionRepository } from "../models/position.model";
import { stageFields, StageModel } from "../models/stage.model";
import {
  JobCategory,
  ManagerRequest,
  Position,
  PositionInput,
  PositionLevel,
  TakamRoleSnapshot,
} from "../types";
import { assertManagerRequestComplete, sanitizeManagerRequest } from "./managerRequest";
import {
  assertPositionDeletable,
  assertPositionUpdate,
  assertStagesEditable,
  assertTransitionReady,
  isContentLocked,
  loadPositionStructure,
} from "./positionWorkflow";
import {
  applyTakamThresholds,
  assertRateWithinTakam,
  buildTakamSnapshot,
  buildTakamThresholdCriteria,
  ensureMandatoryStages,
  getActiveTakamRole,
} from "./takamPosition.service";

/**
 * לוגיקה עסקית ייחודית, לא CRUD רגיל, ולכן פונקציה משלה
 * שמשתמשת ב-Repository הגנרי בפנים במקום לשכפל אותו.
 */

const STAGE_KEYS = Object.keys(stageFields);
const CRITERION_KEYS = Object.keys(criterionFields);

// העתקה מפורשת של שדות (לא spread), כי תבנית שנשלפה מהמסד היא מסמך mongoose
const pick = (source: object, keys: string[]) =>
  Object.fromEntries(keys.map((key) => [key, (source as Record<string, unknown>)[key]]));

/** מעתיק את תבנית הקטגוריה לשלבים וקריטריונים אמיתיים של המשרה */
export async function copyTemplateToPosition(positionId: Types.ObjectId, category: JobCategory) {
  const templates = category.stageTemplates ?? [];
  let criteriaCreated = 0;

  for (const template of templates) {
    const stage = await StageModel.create({ ...pick(template, STAGE_KEYS), positionId });
    const criteria = (template.criteria ?? []).map((criterion) => ({
      ...pick(criterion, CRITERION_KEYS),
      stageId: stage._id,
    }));
    if (criteria.length > 0) await CriterionModel.insertMany(criteria);
    criteriaCreated += criteria.length;
  }

  return { stagesCreated: templates.length, criteriaCreated };
}

// ===== קלט המשרה: תפקיד מהקטלוג, תעריף ושקלול =====

const LEVELS: PositionLevel[] = ["LEVEL_A", "LEVEL_B", "LEVEL_C", "LEVEL_D"];

const isBlank = (value: unknown) =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

const roleCodeOf = (value: unknown) => (isBlank(value) ? undefined : String(value).trim());

/** רמה לא מוכרת נעצרת כאן, לפני שהקטלוג מחפש אותה ומחזיר הודעה לא ברורה */
function levelOf(value: unknown): PositionLevel | undefined {
  if (isBlank(value)) return undefined;
  if (!LEVELS.includes(value as PositionLevel)) throw new BadRequestError("רמת התפקיד לא תקינה");
  return value as PositionLevel;
}

function rateOf(value: unknown): number {
  const rate = Number(value);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new BadRequestError("התעריף השעתי המרבי חייב להיות מספר חיובי");
  }
  return rate;
}

// הטווחים נאכפים גם ב-schema, אבל כאן ההודעה מסבירה מאיפה הם באים
function costWeightOf(value: unknown): number {
  const weight = Number(value);
  if (!Number.isFinite(weight) || weight < MIN_COST_WEIGHT_PERCENT || weight > MAX_COST_WEIGHT_PERCENT) {
    throw new BadRequestError(
      `משקל העלות חייב להיות בין ${MIN_COST_WEIGHT_PERCENT}% ל-${MAX_COST_WEIGHT_PERCENT}%, כי משקל האיכות לכל היותר ${100 - MIN_COST_WEIGHT_PERCENT}% (סעיף 5.6.11)`
    );
  }
  return weight;
}

function minQualityScoreOf(value: unknown): number {
  const score = Number(value);
  if (!Number.isFinite(score) || score < MIN_QUALITY_SCORE_FLOOR || score > MIN_QUALITY_SCORE_CEILING) {
    throw new BadRequestError(
      `ציון האיכות המינימלי חייב להיות בין ${MIN_QUALITY_SCORE_FLOOR} ל-${MIN_QUALITY_SCORE_CEILING} (סעיף 5.6.12)`
    );
  }
  return score;
}

function assertMonthlyHours(hours: unknown): void {
  if (!isBlank(hours) && Number(hours) > MAX_MONTHLY_HOURS) {
    throw new BadRequestError(`היקף שעות חודשי לא יכול לעלות על ${MAX_MONTHLY_HOURS}`);
  }
}

/** השדות שנגזרים מהתפקיד שנבחר. הלקוח לא קובע אותם, כדי שלא יסתרו את העותק מהקטלוג */
const fieldsFromSnapshot = (snapshot: TakamRoleSnapshot) => ({
  takamRole: snapshot,
  roleCode: snapshot.code,
  clusterCode: String(snapshot.clusterNumber),
  level: snapshot.level,
});

/**
 * השדות שהלקוח רשאי לשלוח. כל השאר נזרק: העותק מהקטלוג (takamRole) נבנה בשרת מקוד התפקיד,
 * ומפתח שאינו שדה (אופרטור $ או נתיב עם נקודה) היה עוקף את בדיקות הנעילה והמעברים.
 */
const INPUT_KEYS = [
  "title",
  "categoryId",
  "clusterCode",
  "roleCode",
  "level",
  "description",
  "monthlyHours",
  "maxHourlyRate",
  "durationMonths",
  "status",
  "submissionDeadline",
  "managerRequest",
  "costWeightPercent",
  "minQualityScore",
  "takamRoleCode",
  "refreshTakamRole",
] satisfies (keyof PositionInput)[];

// היוצר נקבע פעם אחת, ביצירה
const CREATE_ONLY_KEYS = ["createdBy"] satisfies (keyof PositionInput)[];

// רק מפתחות שנשלחו בפועל, כי "שדה בבקשה" (in) הוא מה שמסמן שינוי
function splitInput(input: PositionInput, keys: (keyof PositionInput)[] = INPUT_KEYS) {
  const body = input ?? {};
  const sent = keys.filter((key) => key in body);
  const { takamRoleCode, refreshTakamRole, ...fields } = pick(body, sent) as PositionInput;
  return { takamRoleCode, refresh: refreshTakamRole === true, fields: fields as Partial<Position> };
}

const managerRequestOf = (input: unknown) =>
  // בקשה בלי דרישה כלל מקבלת את אותה הודעה עם כל השדות החסרים
  isBlank(input) ? {} : sanitizeManagerRequest(input);

/**
 * יצירת משרה + העתקת תבנית הקטגוריה שלה.
 * משרה נפתחת רק מתפקיד ורמה בקטלוג התכ"ם ומדרישת מנהל שלמה: זה המידע שהיה חסר
 * בפתיחת משרה, ובלעדיו אין תנאי סף ותעריף מירבי.
 * משרה חדשה תמיד מתחילה כטיוטה, ומשם מתקדמת רק לפי מעברי הסטטוס המותרים.
 */
export async function createPositionWithTemplate(data: PositionInput): Promise<Position> {
  const { takamRoleCode, fields } = splitInput(data, [...INPUT_KEYS, ...CREATE_ONLY_KEYS]);
  const code = roleCodeOf(takamRoleCode);
  if (!code) throw new BadRequestError('יש לבחור תפקיד מקטלוג התכ"ם');
  const snapshot = buildTakamSnapshot(await getActiveTakamRole(code), levelOf(fields.level));

  const managerRequest = managerRequestOf(fields.managerRequest);
  assertManagerRequestComplete(managerRequest, snapshot);

  assertMonthlyHours(fields.monthlyHours);

  // בלי תעריף: התעריף המירבי בתכ"ם. תעריף נמוך יותר מותר, גבוה יותר לא
  let maxHourlyRate = snapshot.maxHourlyRate;
  if (!isBlank(fields.maxHourlyRate)) {
    maxHourlyRate = rateOf(fields.maxHourlyRate);
    assertRateWithinTakam(maxHourlyRate, snapshot, managerRequest.workLocation);
  }

  const position = await positionRepository.add({
    ...fields,
    ...fieldsFromSnapshot(snapshot),
    managerRequest: managerRequest as ManagerRequest,
    maxHourlyRate,
    costWeightPercent: isBlank(fields.costWeightPercent)
      ? DEFAULT_COST_WEIGHT_PERCENT
      : costWeightOf(fields.costWeightPercent),
    minQualityScore: isBlank(fields.minQualityScore)
      ? DEFAULT_MIN_QUALITY_SCORE
      : minQualityScoreOf(fields.minQualityScore),
    status: "DRAFT",
  });
  const positionId = (position as Position & { _id: Types.ObjectId })._id;

  const category = fields.categoryId && (await jobCategoryRepository.getById(String(fields.categoryId)));
  if (category) await copyTemplateToPosition(positionId, category);
  // אחרי התבנית, כדי שתנאי הסף מהקטלוג ייכנסו לשלב תנאי הסף שלה ולא לשלב כפול
  await applyTakamThresholds(positionId, snapshot);
  return position;
}

/**
 * עדכון משרה, כולל מעבר סטטוס. מה שמותר תלוי בסטטוס הנוכחי (positionWorkflow).
 * החלפת תפקיד או רמה, או בקשה לעבור לנוסח הנוכחי בקטלוג (refreshTakamRole),
 * בונה מחדש את העותק מהקטלוג ואת תנאי הסף שלו.
 * משרה ישנה בלי תפקיד מהקטלוג נשארת ניתנת לעריכה, עד שמנסים להעביר אותה לוועדה.
 */
export async function updatePosition(
  positionId: string,
  changes: PositionInput
): Promise<Position | null> {
  const current = await positionRepository.getById(positionId);
  if (!current) return null;

  const { takamRoleCode, refresh, fields } = splitInput(changes);
  const data: Partial<Position> = { ...fields };
  // כשיש תפקיד מהקטלוג, קוד התפקיד והאשכול נגזרים ממנו ולא מהטופס
  if (current.takamRole || roleCodeOf(takamRoleCode)) {
    delete data.roleCode;
    delete data.clusterCode;
  }

  assertPositionUpdate(current, {
    ...data,
    ...(takamRoleCode !== undefined && { takamRoleCode }),
    ...(refresh && { refreshTakamRole: true }),
  });
  const locked = isContentLocked(current.status ?? "DRAFT");

  // ===== תפקיד ורמה =====
  if ("level" in fields) data.level = levelOf(fields.level);
  const nextLevel = "level" in fields ? data.level : current.level;
  const nextCode = takamRoleCode === undefined ? current.takamRole?.code : roleCodeOf(takamRoleCode);
  if ((current.takamRole || refresh) && !nextCode) throw new BadRequestError('יש לבחור תפקיד מקטלוג התכ"ם');

  let snapshot: TakamRoleSnapshot | undefined = current.takamRole;
  // רענון בונה מחדש גם בלי שינוי קוד או רמה: העותק עובר למהדורה, לתעריף ולתנאי הסף הנוכחיים
  const roleChanged =
    nextCode !== undefined &&
    (refresh || nextCode !== current.takamRole?.code || nextLevel !== current.takamRole?.level);
  if (nextCode !== undefined && roleChanged) {
    snapshot = buildTakamSnapshot(await getActiveTakamRole(nextCode), nextLevel);
    Object.assign(data, fieldsFromSnapshot(snapshot));
  }

  // ===== דרישת המנהל =====
  let managerRequest: Partial<ManagerRequest> | undefined = current.managerRequest;
  if ("managerRequest" in fields) {
    managerRequest = managerRequestOf(fields.managerRequest);
    data.managerRequest = managerRequest as ManagerRequest;
  }
  // אחרי הפרסום הדרישה נעולה, ומה שנשמר אז נשאר. תפקיד חדש יכול לדרוש אסמכתת מינהל הרכש
  if (!locked && managerRequest && ("managerRequest" in fields || roleChanged)) {
    assertManagerRequestComplete(managerRequest, snapshot);
  }

  // ===== תעריף ושקלול =====
  assertMonthlyHours(fields.monthlyHours);
  let maxHourlyRate = current.maxHourlyRate;
  if ("maxHourlyRate" in fields) {
    // תעריף ריק במשרה מהקטלוג חוזר לתעריף המירבי, כמו ביצירה
    maxHourlyRate = isBlank(fields.maxHourlyRate) ? snapshot?.maxHourlyRate : rateOf(fields.maxHourlyRate);
    data.maxHourlyRate = maxHourlyRate;
  }
  // משרה נעולה כבר עברה את הבדיקה, ובדיקת הנעילה מבטיחה שהתעריף לא השתנה
  const workLocationChanged = managerRequest?.workLocation !== current.managerRequest?.workLocation;
  if (!locked && snapshot && ("maxHourlyRate" in fields || roleChanged || workLocationChanged)) {
    assertRateWithinTakam(maxHourlyRate, snapshot, managerRequest?.workLocation);
  }

  // ערך ריק = בלי שינוי. משרה ישנה בלי שקלול מקבלת את ברירת המחדל בעריכה הראשונה שלה
  const weighting = [
    ["costWeightPercent", costWeightOf, DEFAULT_COST_WEIGHT_PERCENT],
    ["minQualityScore", minQualityScoreOf, DEFAULT_MIN_QUALITY_SCORE],
  ] as const;
  for (const [field, parse, fallback] of weighting) {
    if (isBlank(fields[field])) delete data[field];
    else data[field] = parse(fields[field]);
    if (!locked && data[field] === undefined && current[field] === undefined) data[field] = fallback;
  }

  // ===== תנאי הסף מהתכ"ם =====
  // תנאי סף של התפקיד שחסרים לגמרי (נמחקו, או משרה מיובאת בלעדיהם) חוזרים בשמירה רגילה, כל עוד התוכן פתוח.
  // תנאי סף שנערכו לא משוחזרים בשקט, אחרת העריכה הייתה נעלמת בשמירה הבאה: הבדיקה מסמנת אותם, ומשחזרים במפורש.
  // במעבר לוועדה או לפרסום לא משנים את מה שהוועדה תראה: הבדיקה חוסמת
  const transition = data.status !== undefined && data.status !== (current.status ?? "DRAFT");
  // שמות תנאי הסף שחסרים לגמרי. כל אחד נבדק לחוד, כדי שמחיקת אחד לא תדרוס עותק ערוך של השני
  let missingThresholds: string[] = [];
  if (!locked && !roleChanged && !transition && snapshot !== undefined) {
    const { criteria } = await loadPositionStructure(positionId);
    missingThresholds = buildTakamThresholdCriteria(snapshot)
      .map((criterion) => criterion.name)
      .filter((name) => !criteria.some((criterion) => criterion.name === name));
  }

  await assertTransitionReady(positionId, current, data.status, {
    takamRole: snapshot,
    managerRequest: managerRequest as ManagerRequest | undefined,
    maxHourlyRate,
    takamThresholdsPending: roleChanged,
  });

  const updated = await positionRepository.update(positionId, data);
  if (updated && snapshot && roleChanged) await applyTakamThresholds(positionId, snapshot);
  else if (updated && snapshot && missingThresholds.length > 0) {
    await applyTakamThresholds(positionId, snapshot, missingThresholds);
  } else if (updated && !locked && !transition) {
    // משרה מלפני שלבי החובה מקבלת אותם (תנאי סף, ואז השכלה) בשמירה הבאה שלה, גם בלי תפקיד מהקטלוג
    await ensureMandatoryStages(positionId);
  }
  return updated;
}

/**
 * מחזיר את תנאי הסף של התפקיד לשלב תנאי הסף, במקום מה שנמחק או נערך.
 * רק לפני הפרסום, כמו כל עריכה של השלבים. false = המשרה לא נמצאה.
 */
export async function restoreTakamThresholds(positionId: string): Promise<boolean> {
  const position = await positionRepository.getById(positionId);
  if (!position) return false;
  await assertStagesEditable(positionId);
  // בלי תפקיד מהקטלוג אין ממה ליצור תנאי סף, אבל שלבי החובה עצמם נבנים
  if (!position.takamRole) await ensureMandatoryStages(positionId);
  else await applyTakamThresholds(positionId, position.takamRole);
  return true;
}

/** מחיקה מהממשק: רק לפני הפרסום. ממשרה שפורסמה יוצאים בביטול */
export async function deletePosition(positionId: string): Promise<void> {
  const current = await positionRepository.getById(positionId);
  if (current) assertPositionDeletable(current);
  await deletePositionCascade(positionId);
}

/** מחיקת משרה + כל השלבים והקריטריונים שלה, כדי לא להשאיר מסמכים יתומים */
export async function deletePositionCascade(positionId: string): Promise<void> {
  const stages = await StageModel.find({ positionId });
  await CriterionModel.deleteMany({ stageId: { $in: stages.map((stage) => stage._id) } });
  await StageModel.deleteMany({ positionId });
  await positionRepository.remove(positionId);
}
