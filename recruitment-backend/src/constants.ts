import { PositionStatus, WorkLocation } from "./types";

/** תקרת שעות חודשיות למשרה. נאכפת גם ב-schema וגם בשירות, ומוצגת בטופס */
export const MAX_MONTHLY_HOURS = 182;

/** ברירות המחדל של משרה חדשה, לפי הנוהל. אותם ערכים בטופס בלקוח (positionForm.ts) */
export const DEFAULT_MONTHLY_HOURS = 180;
export const DEFAULT_DURATION_MONTHS = 12;

/**
 * הסטטוסים של משרה, לפי סדר חיי התיחור בהוראות המשרד.
 * "בוטלה" מחוץ לרצף: מגיעים אליה מכל שלב שאינו סופי, למשל כשמתגלה טעות אחרי הפרסום.
 */
export const POSITION_STATUS_LABELS: Record<PositionStatus, string> = {
  DRAFT: "טיוטה",
  PREPARING_MATERIALS: "הכנת חומרים לוועדה",
  PENDING_COMMITTEE_APPROVAL: "ממתינה לאישור ועדה",
  PUBLISHED: "פורסמה לספקים",
  IN_REVIEW: "בבדיקה ובסינון",
  PENDING_FINAL_APPROVAL: "ממתינה לאישור סופי",
  CLOSED: "סגורה",
  CANCELLED: "בוטלה",
};

// ===== שקלול איכות ומחיר (הודעת התכ"ם, סעיפים 5.6.11, 5.6.12, 5.8.5) =====

/** משקל האיכות לכל היותר 80%, ולכן משקל העלות לפחות 20% */
export const MIN_COST_WEIGHT_PERCENT = 20;
export const MAX_COST_WEIGHT_PERCENT = 99;
/** ברירת המחדל: 20% עלות, כמו בקבצי המפ"ל של המשרד */
export const DEFAULT_COST_WEIGHT_PERCENT = 20;

/** ציון האיכות המינימלי: 60% לפחות, והמשרד רשאי להעלות עד 80% */
export const MIN_QUALITY_SCORE_FLOOR = 60;
export const MIN_QUALITY_SCORE_CEILING = 80;
export const DEFAULT_MIN_QUALITY_SCORE = 60;

/** תוספת לשעה מעל התעריף המירבי כשהשירות ניתן מאתר הספק (נספח א, סעיף 3) */
export const SUPPLIER_SITE_PREMIUM = 14;

// ===== דרישת המנהל =====

export const WORK_LOCATION_LABELS: Record<WorkLocation, string> = {
  MINISTRY_SITE: "באתרי המשרד",
  SUPPLIER_SITE: "באתר הספק",
  REMOTE: "מרחוק",
  HYBRID: "משולב",
};

export const DEFAULT_NUMBER_OF_PROVIDERS = 1;

/** שם השלב של תנאי הסף, ושמות הקריטריונים שנוצרים מהקטלוג (כמו בקבצי המפ"ל של המשרד) */
export const THRESHOLD_STAGE_NAME = "בדיקת תנאי סף";
/** שלב 2: שלב ברירה נפרד להשכלה (עובר / לא עובר, משקל 0) */
export const EDUCATION_STAGE_NAME = "בדיקת השכלה";
export const TAKAM_EDUCATION_CRITERION = "תנאי סף השכלה";
export const TAKAM_EXPERIENCE_CRITERION = "תנאי סף ניסיון";
