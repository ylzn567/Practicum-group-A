// תואם ל-types/index.ts של הבאקאנד (קבוצה א׳), עם _id ותאריכים כמחרוזות JSON

import type { TakamRoleSnapshot } from "./takam";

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

export interface Position {
  _id: string;
  title: string;
  categoryId?: string;
  clusterCode?: string;
  roleCode?: string;
  level?: PositionLevel;
  description?: string;
  monthlyHours?: number;
  maxHourlyRate?: number;
  durationMonths?: number;
  status?: PositionStatus;
  submissionDeadline?: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
  /** עותק התפקיד מקטלוג התכ"ם, נבנה בשרת מ-takamRoleCode + level */
  takamRole?: TakamRoleSnapshot;
  managerRequest?: ManagerRequest;
  /** משקל העלות בציון המשוקלל. משקל האיכות = 100 פחות זה, ולכל היותר 80 */
  costWeightPercent?: number;
  /** ציון איכות מינימלי, 60-80 */
  minQualityScore?: number;
}

/** גוף יצירה/עדכון: השרת בונה את takamRole מהקוד והרמה */
export type PositionInput = Partial<Omit<Position, "_id" | "takamRole" | "managerRequest">> & {
  takamRoleCode?: string;
  /** בונה מחדש את העותק מהקטלוג גם כשהתפקיד והרמה לא השתנו (מעבר למהדורה הנוכחית של התכ"ם) */
  refreshTakamRole?: boolean;
  managerRequest?: ManagerRequestInput;
};

export type WorkLocation = "MINISTRY_SITE" | "SUPPLIER_SITE" | "REMOTE" | "HYBRID";

export const WORK_LOCATION_LABELS: Record<WorkLocation, string> = {
  MINISTRY_SITE: "באתרי המשרד",
  SUPPLIER_SITE: "באתר הספק",
  REMOTE: "מרחוק",
  HYBRID: "משולב",
};

/** דרישת המנהל: המידע שחייב להגיע מהמנהל לפני פתיחת המשרה */
export interface ManagerRequest {
  managerName: string;
  managerTitle?: string;
  requestingUnit: string;
  requestDate: string; // ISO
  needJustification: string;
  specificTasks?: string;
  numberOfProviders: number;
  workLocation: WorkLocation;
  desiredStartDate?: string; // ISO
  technologicalEnvironment?: string;
  availabilityRequirements?: string;
  mobilityRequirements?: string;
  securityRequirements?: string;
  /** דרישות נוספות של המנהל: תנאי איכות בלבד, לא תנאי סף (סעיף 5.6.5) */
  qualityRequirements?: string[];
  /** חובה בתפקיד שדורש אישור מינהל הרכש (סעיף 5.6.16) */
  procurementApprovalRef?: string;
}

/** כפי שנשלח לשרת: תאריכים כ-"YYYY-MM-DD" */
export type ManagerRequestInput = Partial<ManagerRequest>;

/** ברירות המחדל של השקלול, לפי הנוהל. אותם ערכים בשרת (constants.ts) */
export const DEFAULT_COST_WEIGHT_PERCENT = 20;
export const MIN_COST_WEIGHT_PERCENT = 20;
export const MAX_COST_WEIGHT_PERCENT = 99;
export const DEFAULT_MIN_QUALITY_SCORE = 60;
export const MIN_QUALITY_SCORE_FLOOR = 60;
export const MIN_QUALITY_SCORE_CEILING = 80;

// לפי סדר חיי התיחור. "בוטלה" מחוץ לרצף (ראו positionWorkflow.ts)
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

// מיפוי לגוני ה-Badge של מערכת העיצוב: ממתינה = pending, פתוחה לספקים = published
export const POSITION_STATUS_TONES: Record<
  PositionStatus,
  "draft" | "pending" | "published" | "success" | "cancelled"
> = {
  DRAFT: "draft",
  PREPARING_MATERIALS: "pending",
  PENDING_COMMITTEE_APPROVAL: "pending",
  PUBLISHED: "published",
  IN_REVIEW: "published",
  PENDING_FINAL_APPROVAL: "pending",
  CLOSED: "success",
  CANCELLED: "cancelled",
};

export const POSITION_LEVEL_LABELS: Record<PositionLevel, string> = {
  LEVEL_A: "רמה א׳",
  LEVEL_B: "רמה ב׳",
  LEVEL_C: "רמה ג׳",
  LEVEL_D: "רמה ד׳",
};
