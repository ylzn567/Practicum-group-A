import { Types } from "mongoose";

// ===== קבוצה א׳: Position · JobCategory · Stage · Criterion · Company =====

export type PositionLevel = "LEVEL_A" | "LEVEL_B" | "LEVEL_C" | "LEVEL_D";

export type PositionStatus =
  | "DRAFT"
  | "PREPARING_MATERIALS"
  | "PENDING_COMMITTEE_APPROVAL"
  | "PUBLISHED"
  | "IN_REVIEW"
  | "PENDING_FINAL_APPROVAL"
  | "CLOSED"
  | "CANCELLED";

// ===== קטלוג התפקידים לפי הודעת התכ"ם (נספח ב + נספח יג) =====

export interface TakamCatalogEdition {
  /** מספר הודעת התכ"ם, למשל "16.2.11" */
  notice: string;
  /** מהדורת ההודעה. מהדורה חדשה מחליפה בסנכרון את התפקידים של הקודמת */
  edition: number;
  /** המכרז המרכזי, "1-2009" */
  tender: string;
  validFrom: string; // YYYY-MM-DD
  validTo: string; // YYYY-MM-DD
}

export interface TakamRoleLevel {
  level: PositionLevel;
  description: string;
  /** ניסיון נדרש: תנאי סף */
  experience: string;
  /** התעריף המירבי לשעה (נספח יג, טבלה 1): ספק לא יכול להציע מעליו */
  maxHourlyRate: number;
  /** תעריף הגג (נספח יג, טבלה 2) */
  ceilingHourlyRate?: number;
}

/** חלופת השכלה. מועמד עומד בתנאי הסף של ההשכלה אם הוא עומד באחת החלופות של הרמה */
export interface TakamEducationOption {
  text: string;
  levels: PositionLevel[];
}

/** תפקיד כפי שהוא מופיע בקובץ הנתונים (data/takamCatalog.data.ts) */
export interface TakamRoleData {
  /** מס"ד בנספח ב, למשל "2.3" */
  code: string;
  clusterNumber: number;
  clusterName: string;
  name: string;
  /** כינויים לזיהוי התפקיד בשם קובץ מפ"ל, למשל "DevOps" */
  aliases?: string[];
  /** "ניתן לרכוש שירות זה באישור מינהל הרכש בלבד" (סעיף 5.6.16) */
  requiresProcurementApproval: boolean;
  levels: TakamRoleLevel[];
  educationOptions: TakamEducationOption[];
  notes: string[];
}

/** תפקיד במסד: הנתונים + המהדורה שממנה נטען, וסימון לתפקיד שירד מההודעה */
export interface TakamRole extends TakamRoleData {
  edition: number;
  active: boolean;
}

/**
 * העותק של התפקיד שנשמר על המשרה ברגע הבחירה. ההודעה משתנה, והמשרה צריכה להמשיך
 * להציג (ולהיבדק מול) התנאים שלפיהם נפתחה.
 */
export interface TakamRoleSnapshot {
  code: string;
  name: string;
  clusterNumber: number;
  clusterName: string;
  level: PositionLevel;
  edition: number;
  description: string;
  experience: string;
  /** חלופות ההשכלה של הרמה הזו בלבד */
  educationOptions: string[];
  maxHourlyRate: number;
  requiresProcurementApproval: boolean;
  notes: string[];
}

// ===== דרישת המנהל: המידע שחייב להגיע מהמנהל לפני פתיחת משרה =====

export type WorkLocation = "MINISTRY_SITE" | "SUPPLIER_SITE" | "REMOTE" | "HYBRID";

export interface ManagerRequest {
  managerName: string;
  managerTitle?: string;
  requestingUnit: string;
  requestDate: Date;
  /** הגדרת הצורך: למה נדרש נותן השירותים */
  needJustification: string;
  /** תכולת העבודה הספציפית ביחידה, מעבר לתיאור התפקיד בתכ"ם */
  specificTasks?: string;
  numberOfProviders: number;
  workLocation: WorkLocation;
  desiredStartDate?: Date;
  /** סביבה טכנולוגית (סעיף 5.7.12: הספק צריך אותה כדי להתאים מועמד ולתמחר) */
  technologicalEnvironment?: string;
  /** שעות זמינות מעבר לשעות השירות (סעיפים 5.6.8, 17.3) */
  availabilityRequirements?: string;
  /** ניידות בהיקף חריג (סעיפים 5.6.8, 17.4) */
  mobilityRequirements?: string;
  /** מהימנות / סיווג ביטחוני */
  securityRequirements?: string;
  /**
   * דרישות נוספות של המנהל. לפי סעיף 5.6.5 הן תנאי איכות בלבד ולא תנאי סף,
   * ולכן הן לא נכנסות לבדיקת תנאי הסף אלא לקריטריונים המנוקדים.
   */
  qualityRequirements?: string[];
  /** אסמכתת אישור מינהל הרכש, חובה בתפקיד מיוחד (סעיף 5.6.16) */
  procurementApprovalRef?: string;
}

export interface Position {
  title: string;
  categoryId?: Types.ObjectId; // ref: JobCategory
  /** מספר האשכול בתכ"ם, למשל "2". מתמלא מהקטלוג */
  clusterCode?: string;
  /** מס"ד התפקיד בתכ"ם, למשל "2.3". מתמלא מהקטלוג */
  roleCode?: string;
  level?: PositionLevel;
  description?: string;
  monthlyHours?: number;
  maxHourlyRate?: number;
  durationMonths?: number;
  status?: PositionStatus;
  submissionDeadline?: Date;
  createdBy?: Types.ObjectId; // ref: User (קבוצה ג׳)
  takamRole?: TakamRoleSnapshot;
  managerRequest?: ManagerRequest;
  /** משקל העלות בציון המשוקלל (סעיף 5.8.5). משקל האיכות הוא המשלים ל-100, ולכל היותר 80 (סעיף 5.6.11) */
  costWeightPercent?: number;
  /** ציון איכות מינימלי, בין 60 ל-80 (סעיף 5.6.12) */
  minQualityScore?: number;
}

/**
 * גוף הבקשה ליצירה/עדכון משרה: שדות המשרה + קוד התפקיד מהקטלוג.
 * השרת בונה ממנו את takamRole, ולכן הלקוח לא שולח את העותק עצמו.
 */
export type PositionInput = Partial<Omit<Position, "takamRole">> & {
  takamRoleCode?: string;
  /** בונה מחדש את העותק מהקטלוג גם כשהתפקיד והרמה לא השתנו (מעבר למהדורה הנוכחית של התכ"ם) */
  refreshTakamRole?: boolean;
};

export interface JobCategory {
  name: string;
  description?: string;
  stageTemplates?: StageTemplate[];
}

/**
 * שלבי החובה של משרה מהתכ"ם, שהשרת בונה בעצמו: 1. תנאי סף (ניסיון), 2. השכלה.
 * שניהם שלבי ברירה (תנאי סף בלבד, משקל 0), ואי אפשר למחוק אותם או להזיז אותם מראש הרשימה.
 */
export type StageKind = "THRESHOLD" | "EDUCATION";

export interface Stage {
  positionId: Types.ObjectId; // ref: Position
  name: string;
  order?: number;
  weightPercent?: number;
  quota?: number;
  /** רק השרת מסמן (ensureMandatoryStages) */
  kind?: StageKind;
}

export type CriterionType = "BOOLEAN" | "SCORED";
export type ScoringMethod = "RATIO" | "DIRECT";

export interface Criterion {
  stageId: Types.ObjectId; // ref: Stage
  name: string;
  type: CriterionType;
  scoringMethod?: ScoringMethod;
  targetValue?: number;
  weightPercent?: number;
  maxScore?: number;
  descriptionGuide?: string;
  /** בתנאי סף: חלופות, ועמידה באחת מהן מספיקה ("תנאי סף (אחד מהם)" במפ"ל) */
  options?: string[];
  /** "TAKAM" = נוצר מקטלוג התכ"ם ויוחלף כשמשנים את התפקיד או הרמה */
  source?: CriterionSource;
}

export type CriterionSource = "TAKAM";

// תבנית שלב וקריטריון מוטמעים בקטגוריה: אותם שדות כמו הישות האמיתית, בלי ההפניה להורה
export type CriterionTemplate = Omit<Criterion, "stageId">;
export interface StageTemplate extends Omit<Stage, "positionId" | "kind"> {
  criteria?: CriterionTemplate[];
}

export interface Company {
  name: string;
  companyIdNumber?: string;
  contactEmail?: string;
}
