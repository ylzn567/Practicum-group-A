import { toFormValues } from "../../hooks/useForm";
import type { FormErrors } from "../../hooks/useForm";
import {
  DEFAULT_COST_WEIGHT_PERCENT,
  DEFAULT_MIN_QUALITY_SCORE,
  MAX_COST_WEIGHT_PERCENT,
  MIN_COST_WEIGHT_PERCENT,
  MIN_QUALITY_SCORE_CEILING,
  MIN_QUALITY_SCORE_FLOOR,
} from "../../types/position";
import type { Position, PositionInput } from "../../types/position";
import { num, onlyErrors, positiveError, text } from "../../utils/validation";

/** תקרת שעות חודשיות. אותו ערך נאכף גם בשרת (constants.ts) */
export const MAX_MONTHLY_HOURS = 182;

/** ברירות המחדל של משרה חדשה, לפי הנוהל. אותם ערכים בייבוא ממפ"ל בשרת (constants.ts) */
export const DEFAULT_MONTHLY_HOURS = 180;
export const DEFAULT_DURATION_MONTHS = 12;

// כל השדות נשמרים כמחרוזות (כמו שהדפדפן מחזיר), וההמרה למספרים ולתאריך קורית פעם אחת ב-toPayload.
// דרישת המנהל בטופס נפרד (managerRequest.ts), כי היא נשלחת כאובייקט אחד ונועלת כיחידה אחת
export interface PositionFormValues extends Record<string, string> {
  title: string;
  categoryId: string;
  /** קוד התפקיד בקטלוג התכ"ם ("2.3"). השרת בונה ממנו ומהרמה את העותק שעל המשרה */
  takamRoleCode: string;
  clusterCode: string;
  roleCode: string;
  level: string;
  description: string;
  monthlyHours: string;
  maxHourlyRate: string;
  durationMonths: string;
  submissionDeadline: string;
  costWeightPercent: string;
  minQualityScore: string;
}

export const EMPTY_POSITION_FORM: PositionFormValues = {
  title: "",
  categoryId: "",
  takamRoleCode: "",
  clusterCode: "",
  roleCode: "",
  level: "",
  description: "",
  monthlyHours: "",
  maxHourlyRate: "",
  durationMonths: "",
  submissionDeadline: "",
  costWeightPercent: "",
  minQualityScore: "",
};

/**
 * ערכי ההתחלה של משרה חדשה. בעריכה שדה חסר נשאר ריק (EMPTY_POSITION_FORM), אחרת שמירה
 * של משרה קיימת הייתה כותבת לה ערך שאף אחד לא בחר.
 */
export const NEW_POSITION_FORM: PositionFormValues = {
  ...EMPTY_POSITION_FORM,
  monthlyHours: String(DEFAULT_MONTHLY_HOURS),
  durationMonths: String(DEFAULT_DURATION_MONTHS),
  costWeightPercent: String(DEFAULT_COST_WEIGHT_PERCENT),
  minQualityScore: String(DEFAULT_MIN_QUALITY_SCORE),
};

/** התאריך של היום בפורמט של <input type="date">, לפי השעון המקומי ולא UTC */
export function todayInputValue(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

/** קודי האשכול והתפקיד של תפקיד מהקטלוג. במשרה עם תפקיד הם נגזרים ממנו ולא מוקלדים */
export const derivedCodes = (role: { code: string; clusterNumber: number }) => ({
  clusterCode: String(role.clusterNumber),
  roleCode: role.code,
});

/** כותרת ברירת מחדל לתפקיד ורמה, למשל "מפתח תוכנה רמה ב׳" */
export const takamTitle = (name: string, levelLabel: string) => `${name} ${levelLabel}`;

export const positionToForm = (position: Position): PositionFormValues => {
  const role = position.takamRole;
  const values = toFormValues(EMPTY_POSITION_FORM, position);
  return {
    ...values,
    takamRoleCode: role?.code ?? "",
    // קודים שכבר שמורים על המשרה נשארים כמו שהם, כדי שהשמירה לא "תשנה" שדה שננעל
    ...(role && {
      clusterCode: values.clusterCode || derivedCodes(role).clusterCode,
      roleCode: values.roleCode || derivedCodes(role).roleCode,
      level: values.level || role.level,
    }),
    submissionDeadline: position.submissionDeadline?.slice(0, 10) ?? "", // החלק של התאריך ב-ISO
  };
};

/**
 * שדה ריק נשלח כ-undefined ולא כמחרוזת ריקה, אחרת mongoose דוחה אותו מול ה-enum של level.
 * הסטטוס לא חלק מהטופס: הוא משתנה רק במעברים המותרים שבמסך המשרה.
 * sendTakamRole: הקוד נשלח רק כשהתפקיד או הרמה השתנו, כי השרת בונה מחדש את העותק
 * ואת תנאי הסף. משרה קיימת שומרת את העותק שלה גם כשהקטלוג מתעדכן.
 * refreshTakamRole: מעבר מפורש לנוסח הנוכחי בקטלוג. בלי הדגל השרת לא בונה מחדש
 * כשהתפקיד והרמה זהים לשמורים, גם אם המהדורה התחלפה.
 */
export const positionToPayload = (
  values: PositionFormValues,
  { sendTakamRole, refreshTakamRole = false }: { sendTakamRole: boolean; refreshTakamRole?: boolean }
): PositionInput => ({
  title: values.title.trim(),
  categoryId: text(values.categoryId),
  takamRoleCode: sendTakamRole ? text(values.takamRoleCode) : undefined,
  refreshTakamRole: sendTakamRole && refreshTakamRole ? true : undefined,
  clusterCode: text(values.clusterCode),
  roleCode: text(values.roleCode),
  level: text(values.level) as Position["level"],
  description: text(values.description),
  monthlyHours: num(values.monthlyHours),
  maxHourlyRate: num(values.maxHourlyRate),
  durationMonths: num(values.durationMonths),
  submissionDeadline: text(values.submissionDeadline),
  costWeightPercent: num(values.costWeightPercent),
  minQualityScore: num(values.minQualityScore),
});

/** שגיאה של מספר בטווח סגור, או undefined אם תקין. ריק תקין אלא אם required */
function rangeError(value: string, label: string, min: number, max: number, required: boolean) {
  if (!value.trim()) return required ? `יש להזין ${label}` : undefined;
  const parsed = Number(value);
  return Number.isNaN(parsed) || parsed < min || parsed > max
    ? `${label} חייב להיות בין ${min} ל-${max}`
    : undefined;
}

/**
 * initial: הערכים שלפני העריכה, ורק בעריכה.
 * קטגוריה חובה רק ביצירה, כי היא קובעת איזו תבנית מועתקת (משרה מיובאת נוצרת בלעדיה).
 * מועד הגשה שעבר נחסם רק אם שינו אותו, כי במשרה שכבר בבדיקה המועד עבר מטבע הדברים.
 * requireRole: ביצירה, ובמשרה שכבר יש לה תפקיד. משרה ישנה בלי תפקיד נשמרת גם בלעדיו.
 * rateCap: התקרה לפי התכ"ם (כולל תוספת אתר ספק), כשיש תפקיד והתעריף פתוח לעריכה.
 */
export const validatePositionForm = (
  values: PositionFormValues,
  { initial, requireRole, rateCap }: { initial?: PositionFormValues; requireRole: boolean; rateCap?: number }
): FormErrors<PositionFormValues> =>
  onlyErrors({
    title: values.title.trim().length < 2 ? "יש להזין כותרת למשרה" : undefined,
    categoryId: !initial && !values.categoryId ? "יש לבחור סוג משרה" : undefined,
    takamRoleCode:
      requireRole && !values.takamRoleCode ? "יש לבחור תפקיד מקטלוג התכ״ם" : undefined,
    level: values.takamRoleCode && !values.level ? "יש לבחור רמה לתפקיד" : undefined,
    monthlyHours:
      positiveError(values.monthlyHours, "היקף שעות חודשי") ??
      (Number(values.monthlyHours) > MAX_MONTHLY_HOURS
        ? `היקף שעות חודשי לא יכול לעלות על ${MAX_MONTHLY_HOURS}`
        : undefined),
    maxHourlyRate:
      positiveError(values.maxHourlyRate, "תעריף מרבי") ??
      (rateCap !== undefined && Number(values.maxHourlyRate) > rateCap
        ? `גבוה מהתעריף המירבי בתכ״ם (${rateCap} ₪). חריגה מחייבת אישור מינהל הרכש (סעיף 16.3)`
        : undefined),
    durationMonths:
      positiveError(values.durationMonths, "משך ההתקשרות") ??
      (values.durationMonths.trim() && !Number.isInteger(Number(values.durationMonths))
        ? "משך ההתקשרות חייב להיות מספר חודשים שלם"
        : undefined),
    // השוואת מחרוזות "YYYY-MM-DD" בטוחה מבחינת אזור זמן
    submissionDeadline:
      values.submissionDeadline &&
      values.submissionDeadline !== initial?.submissionDeadline &&
      values.submissionDeadline < todayInputValue()
        ? "המועד האחרון להגשה לא יכול להיות מוקדם מהיום"
        : undefined,
    costWeightPercent: rangeError(
      values.costWeightPercent,
      "משקל העלות",
      MIN_COST_WEIGHT_PERCENT,
      MAX_COST_WEIGHT_PERCENT,
      !initial
    ),
    minQualityScore: rangeError(
      values.minQualityScore,
      "ציון האיכות המינימלי",
      MIN_QUALITY_SCORE_FLOOR,
      MIN_QUALITY_SCORE_CEILING,
      !initial
    ),
  });
