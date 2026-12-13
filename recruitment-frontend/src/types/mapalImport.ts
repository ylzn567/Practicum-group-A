import type { CriterionTemplate } from "./jobCategory";
import type { ManagerRequestInput, PositionLevel } from "./position";

// תואם ל-MapalDraft של הבאקאנד (mapalImport.service.ts)

export type DraftCriterion = CriterionTemplate;

export interface DraftStage {
  name: string;
  order: number;
  weightPercent: number;
  quota?: number;
  criteria: DraftCriterion[];
}

/** שדות המשרה שזוהו בקובץ (או שהמשתמש השלים בתצוגה המקדימה) */
export interface MapalPositionFields {
  /** קוד התפקיד בקטלוג התכ"ם, כשהתפקיד זוהה בכותרת או בגיליון הפרטים */
  takamRoleCode?: string;
  costWeightPercent?: number;
  minQualityScore?: number;
  monthlyHours?: number;
  durationMonths?: number;
  maxHourlyRate?: number;
  description?: string;
  /** דרישת המנהל מגיליון "פרטי המשרה" (חלקית: המשרה נוצרת כטיוטה, והעריכה משלימה) */
  managerRequest?: ManagerRequestInput;
}

export interface MapalDraft extends MapalPositionFields {
  /** recruitment = קובץ שהמערכת ייצאה, office = קובץ מקורי של המשרד */
  format: "recruitment" | "office";
  title: string;
  level?: PositionLevel;
  stages: DraftStage[];
  warnings: string[];
}

export interface MapalImportRequest extends MapalPositionFields {
  title: string;
  categoryId?: string;
  level?: PositionLevel;
  stages: DraftStage[];
  /** תנאי סף ההשכלה והניסיון מהקובץ מוחלפים בתנאי הסף של התפקיד בקטלוג */
  replaceThresholdsWithTakam?: boolean;
}
