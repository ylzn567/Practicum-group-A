// תואם ל-Stage ו-Criterion של הבאקאנד (קבוצה א׳)

export type CriterionType = "BOOLEAN" | "SCORED";
export type ScoringMethod = "RATIO" | "DIRECT";

/**
 * שלבי החובה של משרה מהתכ"ם, שהשרת בונה ומסמן: 1. תנאי סף (ניסיון), 2. השכלה.
 * שניהם שלבי ברירה (עובר / לא עובר, משקל 0), ואי אפשר למחוק אותם או להזיז אותם.
 */
export type StageKind = "THRESHOLD" | "EDUCATION";

export interface Stage {
  _id: string;
  positionId: string;
  name: string;
  order?: number;
  weightPercent?: number;
  quota?: number;
  kind?: StageKind;
}

export const STAGE_KIND_LABELS: Record<StageKind, string> = {
  THRESHOLD: "שלב חובה · תנאי סף",
  EDUCATION: "שלב חובה · השכלה",
};

export interface Criterion {
  _id: string;
  stageId: string;
  name: string;
  type: CriterionType;
  scoringMethod?: ScoringMethod;
  targetValue?: number;
  weightPercent?: number;
  maxScore?: number;
  descriptionGuide?: string;
  /** בתנאי סף: חלופות, ועמידה באחת מהן מספיקה */
  options?: string[];
  /** "TAKAM" = נוצר מקטלוג התכ"ם ומתחלף כשמשנים את התפקיד או הרמה */
  source?: "TAKAM";
}

export const CRITERION_TYPE_LABELS: Record<CriterionType, string> = {
  BOOLEAN: "תנאי סף",
  SCORED: "מנוקד",
};

export const SCORING_METHOD_LABELS: Record<ScoringMethod, string> = {
  RATIO: "יחס מול ערך יעד",
  DIRECT: "ציון ישיר",
};
