import { Types } from "mongoose";
import { POSITION_STATUS_LABELS } from "../constants";
import { BadRequestError } from "../middleware/errorHandler";
import { CriterionModel } from "../models/criterion.model";
import { positionRepository } from "../models/position.model";
import { StageModel, stageRepository } from "../models/stage.model";
import { Criterion, Position, PositionInput, PositionStatus, Stage } from "../types";
import { describeMissing, managerRequestKey, missingManagerRequestFields } from "./managerRequest";
import { mandatoryStageIssues, maxAllowedRate, takamThresholdIssues } from "./takamPosition.service";

/**
 * כללי חיי התיחור: אילו מעברי סטטוס מותרים, ומה ננעל בכל שלב.
 * הלקוח מחזיק עותק של אותם כללים (positionWorkflow.ts) כדי להציג את המסך הנכון,
 * אבל האכיפה היא כאן.
 */

/** הרצף הראשי של התיחור. "בוטלה" לא חלק ממנו */
export const STATUS_FLOW: PositionStatus[] = [
  "DRAFT",
  "PREPARING_MATERIALS",
  "PENDING_COMMITTEE_APPROVAL",
  "PUBLISHED",
  "IN_REVIEW",
  "PENDING_FINAL_APPROVAL",
  "CLOSED",
];

/**
 * המעברים המותרים מכל סטטוס. אחורה רק כשיש לזה סיבה בתהליך: ועדה שמחזירה את החומרים
 * לתיקון, או זוכה שלא אושר וחוזרים לבדיקה. אחרי הפרסום אין חזרה, רק ביטול.
 */
const TRANSITIONS: Record<PositionStatus, PositionStatus[]> = {
  DRAFT: ["PREPARING_MATERIALS", "CANCELLED"],
  PREPARING_MATERIALS: ["PENDING_COMMITTEE_APPROVAL", "DRAFT", "CANCELLED"],
  PENDING_COMMITTEE_APPROVAL: ["PUBLISHED", "PREPARING_MATERIALS", "CANCELLED"],
  PUBLISHED: ["IN_REVIEW", "CANCELLED"],
  IN_REVIEW: ["PENDING_FINAL_APPROVAL", "CANCELLED"],
  PENDING_FINAL_APPROVAL: ["CLOSED", "IN_REVIEW", "CANCELLED"],
  CLOSED: [],
  CANCELLED: [],
};

const FINAL_STATUSES: PositionStatus[] = ["CLOSED", "CANCELLED"];

/** מהפרסום הספקים מתמחרים ומגישים לפי הנתונים, ולכן הם ננעלים. לתיקון מבטלים ופותחים משרה חדשה */
export const isContentLocked = (status: PositionStatus) =>
  status === "CANCELLED" || STATUS_FLOW.indexOf(status) >= STATUS_FLOW.indexOf("PUBLISHED");

const FIELD_LABELS = {
  title: "כותרת המשרה",
  categoryId: "סוג משרה",
  clusterCode: "קוד אשכול",
  roleCode: "קוד תפקיד",
  level: "רמה",
  monthlyHours: "היקף שעות חודשי",
  maxHourlyRate: "תעריף שעתי מרבי",
  durationMonths: "משך ההתקשרות",
  description: "תיאור התפקיד",
  submissionDeadline: "מועד אחרון להגשה",
  takamRoleCode: 'תפקיד לפי התכ"ם',
  costWeightPercent: "משקל עלות",
  minQualityScore: "ציון איכות מינימלי",
  managerRequest: "דרישת המנהל",
} satisfies Partial<Record<keyof PositionInput, string>>;

type EditableField = keyof typeof FIELD_LABELS;

/** תיאור ומועד הגשה נשארים פתוחים גם אחרי הפרסום (למשל הארכת מועד), עד שהמשרה מגיעה לסטטוס סופי */
const OPEN_AFTER_PUBLISH: EditableField[] = ["description", "submissionDeadline"];

function lockedFieldsOf(status: PositionStatus): EditableField[] {
  const all = Object.keys(FIELD_LABELS) as EditableField[];
  if (FINAL_STATUSES.includes(status)) return all;
  if (isContentLocked(status)) return all.filter((field) => !OPEN_AFTER_PUBLISH.includes(field));
  return [];
}

const labelOf = (status: string) => POSITION_STATUS_LABELS[status as PositionStatus] ?? status;

const normalize = (value: unknown) =>
  value === undefined || value === null || value === "" ? "" : String(value);

// הטופס שולח את כל השדות גם כשלא השתנו, ולכן נכשלים רק על שינוי אמיתי.
// תאריך מגיע כמחרוזת "YYYY-MM-DD" ונשמר כ-Date, ולכן משווים זמנים
function isSameValue(current: unknown, incoming: unknown): boolean {
  if (current instanceof Date && normalize(incoming)) {
    return new Date(String(incoming)).getTime() === current.getTime();
  }
  return normalize(current) === normalize(incoming);
}

// קוד התפקיד לא שמור על המשרה כשדה, אלא בתוך העותק מהקטלוג
const currentValueOf = (position: Position, field: EditableField): unknown =>
  field === "takamRoleCode" ? position.takamRole?.code : position[field];

// דרישת המנהל היא אובייקט: משווים לפי תוכן, כי תאריכים מגיעים מהטופס כמחרוזת ומהמסד כ-Date
function isUnchanged(position: Position, field: EditableField, incoming: unknown): boolean {
  if (field === "managerRequest") {
    return managerRequestKey(position.managerRequest) === managerRequestKey(incoming as Position["managerRequest"]);
  }
  return isSameValue(currentValueOf(position, field), incoming);
}

/** בודק עדכון משרה מול הסטטוס הנוכחי שלה: מעבר הסטטוס מותר, ואף שדה נעול לא משתנה */
export function assertPositionUpdate(current: Position, changes: PositionInput): void {
  const from = current.status ?? "DRAFT";
  const to = changes.status;

  // סטטוס ישן שעוד לא עבר את migrate:statuses לא מופיע ב-TRANSITIONS
  if (to !== undefined && to !== from && !(TRANSITIONS[from] ?? []).includes(to)) {
    throw new BadRequestError(`לא ניתן להעביר משרה מ"${labelOf(from)}" ל"${labelOf(to)}"`);
  }

  // מעבר לנוסח הנוכחי בקטלוג משנה את התפקיד גם כשהקוד והרמה נשארים
  const changed = lockedFieldsOf(from).filter(
    (field) =>
      (field in changes && !isUnchanged(current, field, changes[field])) ||
      (field === "takamRoleCode" && changes.refreshTakamRole === true)
  );
  if (changed.length > 0) {
    const fields = changed.map((field) => FIELD_LABELS[field]).join(", ");
    const fix = FINAL_STATUSES.includes(from) ? "" : " לתיקון מהותי יש לבטל את התיחור ולפתוח משרה חדשה.";
    throw new BadRequestError(`המשרה בסטטוס "${labelOf(from)}" ולכן לא ניתן לשנות: ${fields}.${fix}`);
  }
}

/** משרה שפורסמה לא נמחקת, כי הספקים כבר ראו אותה. מבטלים אותה במקום */
export function assertPositionDeletable(position: Position): void {
  const status = position.status ?? "DRAFT";
  if (isContentLocked(status)) {
    const fix = FINAL_STATUSES.includes(status) ? "" : " אפשר לבטל את התיחור.";
    throw new BadRequestError(`לא ניתן למחוק משרה בסטטוס "${labelOf(status)}".${fix}`);
  }
}

/** הוועדה מקבלת את המפ"ל ואת דרישת המנהל, ולכן לפני שליחה אליה (וגם לפני פרסום) הם חייבים להיות שלמים */
const GUARDED_STATUSES: PositionStatus[] = ["PENDING_COMMITTEE_APPROVAL", "PUBLISHED"];

/** מה המשרה תכיל אחרי העדכון. כשהתפקיד מוחלף באותה בקשה, תנאי הסף שלו ייכתבו מחדש */
export interface TransitionCandidate extends Pick<Position, "takamRole" | "managerRequest" | "maxHourlyRate"> {
  takamThresholdsPending?: boolean;
}

type StoredStage = Stage & { _id: Types.ObjectId };

/** השלבים של המשרה והקריטריונים של כל אחד, לבדיקות שצריכות את המבנה כולו */
export async function loadPositionStructure(positionId: string | Types.ObjectId) {
  const stages = await StageModel.find({ positionId }).lean<StoredStage[]>();
  const criteria = await CriterionModel.find({ stageId: { $in: stages.map((stage) => stage._id) } }).lean<Criterion[]>();
  const criteriaOf = (stage: StoredStage) => criteria.filter((criterion) => String(criterion.stageId) === String(stage._id));
  return { stages, criteria, criteriaOf };
}

const stageNames = (stages: Stage[]) => stages.map((stage) => `"${stage.name}"`).join(", ");

/**
 * המשקלים שנכנסים לנוסחת האיכות במפ"ל: השלבים יחד 100%, ובכל שלב משוקלל יש קריטריון מנוקד.
 * שלב משוקלל עם תנאי סף בלבד נשמט מהנוסחה, וציון האיכות לא יכול להגיע ל-100.
 */
function stageWeightIssues({ stages, criteriaOf }: Awaited<ReturnType<typeof loadPositionStructure>>): string[] {
  if (stages.length === 0) return ["אין שלבים במשרה"];
  const problems: string[] = [];
  const total = stages.reduce((sum, stage) => sum + (Number(stage.weightPercent) || 0), 0);
  // סבילות לשברים כמו 33.3 + 33.3 + 33.4
  if (Math.abs(total - 100) > 0.01) problems.push(`סכום משקלי השלבים הוא ${Math.round(total * 100) / 100}% ולא 100%`);
  const unscored = stages.filter(
    (stage) => (stage.weightPercent ?? 0) > 0 && !criteriaOf(stage).some((criterion) => criterion.type === "SCORED")
  );
  if (unscored.length > 0) {
    problems.push(`אין קריטריון מנוקד בשלב במשקל גדול מ-0: ${stageNames(unscored)}`);
  }
  return problems;
}

/**
 * בדיקת המוכנות בשרת למעבר לוועדה ולפרסום. נפרדת מ-assertPositionUpdate כי היא צריכה את השלבים מהמסד.
 * רק מעבר לתוך הסטטוסים האלה נבדק: משרה שכבר עברה אותם לא נחסמת בדיעבד.
 */
export async function assertTransitionReady(
  positionId: string,
  current: Position,
  to: PositionStatus | undefined,
  next: TransitionCandidate
): Promise<void> {
  const from = current.status ?? "DRAFT";
  if (!to || to === from || !GUARDED_STATUSES.includes(to)) return;

  const problems: string[] = [];
  const role = next.takamRole;
  if (!role) problems.push('לא נבחר תפקיד מקטלוג התכ"ם');

  const missing = missingManagerRequestFields(next.managerRequest, role);
  if (!next.managerRequest) problems.push("לא הוזנה דרישת מנהל");
  else if (missing.length > 0) problems.push(`דרישת המנהל לא שלמה (חסר: ${describeMissing(missing)})`);

  if (role) {
    const cap = maxAllowedRate(role, next.managerRequest?.workLocation);
    if (next.maxHourlyRate === undefined || next.maxHourlyRate === null) {
      problems.push("לא הוגדר תעריף שעתי מרבי");
    } else if (next.maxHourlyRate > cap) {
      problems.push(`התעריף השעתי המרבי (${next.maxHourlyRate} ₪) גבוה מהמותר בתכ"ם (${cap} ₪)`);
    }
  }

  const structure = await loadPositionStructure(positionId);
  // הסימון TAKAM לבדו לא מספיק: התוכן חייב להיות זהה למה שהקטלוג מייצר לתפקיד ולרמה
  if (role && !next.takamThresholdsPending) {
    const issues = takamThresholdIssues(structure.criteria, role);
    if (issues.length > 0) {
      problems.push(`תנאי הסף מהתכ"ם לא תקינים (${issues.join(", ")}). אפשר לשחזר אותם ממסך המשרה`);
    }
  }
  // שלבי החובה (תנאי סף, השכלה) נבדקים בכל משרה, גם בלי תפקיד
  if (!next.takamThresholdsPending) {
    const stageIssues = mandatoryStageIssues(structure.stages, structure.criteria);
    if (stageIssues.length > 0) {
      problems.push(`שלבי החובה לא תקינים (${stageIssues.join(", ")}). אפשר לשחזר אותם ממסך המשרה`);
    }
  }
  problems.push(...stageWeightIssues(structure));

  if (problems.length > 0) {
    throw new BadRequestError(`לא ניתן להעביר את המשרה ל"${labelOf(to)}": ${problems.join("; ")}.`);
  }
}

/**
 * שלבים וקריטריונים (משקלי הניקוד ותנאי הסף) ננעלים יחד עם המשרה.
 * בלי מזהה, או כשהמשרה לא קיימת, אין מה לנעול, וה-schema כבר ידווח על מה שחסר.
 */
export async function assertStagesEditable(positionId: unknown): Promise<void> {
  if (!positionId) return;
  const position = await positionRepository.getById(String(positionId));
  const status = position?.status ?? "DRAFT";
  if (isContentLocked(status)) {
    throw new BadRequestError(
      `המשרה בסטטוס "${labelOf(status)}" ולכן השלבים והקריטריונים שלה נעולים לעריכה.`
    );
  }
}

/** כמו assertStagesEditable, לקריטריון שמכיר רק את השלב שלו */
export async function assertStageEditable(stageId: unknown): Promise<void> {
  if (!stageId) return;
  const stage = await stageRepository.getById(String(stageId));
  await assertStagesEditable(stage?.positionId);
}
