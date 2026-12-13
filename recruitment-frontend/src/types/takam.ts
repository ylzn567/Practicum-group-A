import type { PositionLevel } from "./position";

// תואם לטיפוסי הקטלוג בבאקאנד (types/index.ts): קטלוג התפקידים לפי הודעת התכ"ם 16.2.11

export interface TakamCatalogEdition {
  notice: string;
  edition: number;
  tender: string;
  validFrom: string; // YYYY-MM-DD
  validTo: string; // YYYY-MM-DD
}

export interface TakamRoleLevel {
  level: PositionLevel;
  description: string;
  experience: string;
  maxHourlyRate: number;
  ceilingHourlyRate?: number;
}

export interface TakamEducationOption {
  text: string;
  levels: PositionLevel[];
}

export interface TakamRole {
  _id: string;
  code: string;
  clusterNumber: number;
  clusterName: string;
  name: string;
  aliases?: string[];
  requiresProcurementApproval: boolean;
  levels: TakamRoleLevel[];
  educationOptions: TakamEducationOption[];
  notes: string[];
  edition: number;
  active: boolean;
  updatedAt?: string;
}

/** GET /takam-roles/info */
export interface TakamCatalogInfo {
  /** המהדורה שבקובץ הנתונים בשרת */
  current: TakamCatalogEdition;
  activeRoles: number;
  /** תפקידים במסד ממהדורה ישנה מזו שבקובץ (אמור להיות 0 אחרי סנכרון) */
  outdatedRoles: number;
}

/** התשובה של סנכרון/איפוס */
export interface TakamSyncResult {
  inserted: number;
  replaced: number;
  deactivated: number;
  unchanged: number;
}

/** העותק של התפקיד שנשמר על המשרה */
export interface TakamRoleSnapshot {
  code: string;
  name: string;
  clusterNumber: number;
  clusterName: string;
  level: PositionLevel;
  edition: number;
  description: string;
  experience: string;
  educationOptions: string[];
  maxHourlyRate: number;
  requiresProcurementApproval: boolean;
  notes: string[];
}

/** תוספת לשעה מעל התעריף המירבי באתר הספק (נספח א, סעיף 3). אותו ערך בשרת (constants.ts) */
export const SUPPLIER_SITE_PREMIUM = 14;
