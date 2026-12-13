import type { PositionLevel } from "../../types/position";
import type { TakamRole } from "../../types/takam";
import { num, positiveError, text } from "../../utils/validation";
import { LEVEL_SHORT_LABELS, POSITION_LEVELS, sortLevels } from "./takamCatalog";

// טופס עריכת תפקיד בקטלוג. רשימות מקוננות (רמות, חלופות השכלה) מנוהלות כמו תבנית השלבים בעורך סוג המשרה

/** כל השדות מחרוזות, כדי שאפשר יהיה לחבר אותם ל-InputField דרך formApi */
export interface TakamLevelForm extends Record<string, string> {
  level: PositionLevel;
  description: string;
  experience: string;
  maxHourlyRate: string;
  ceilingHourlyRate: string;
}

export interface TakamEducationForm {
  text: string;
  levels: PositionLevel[];
}

export interface TakamRoleForm {
  name: string;
  /** מופרדים בפסיק */
  aliases: string;
  /** הערה בכל שורה */
  notes: string;
  requiresProcurementApproval: boolean;
  active: boolean;
  levels: TakamLevelForm[];
  educationOptions: TakamEducationForm[];
}

export const emptyLevelForm = (level: PositionLevel): TakamLevelForm => ({
  level,
  description: "",
  experience: "",
  maxHourlyRate: "",
  ceilingHourlyRate: "",
});

export const EMPTY_EDUCATION_FORM: TakamEducationForm = { text: "", levels: [] };

export const roleToForm = (role: TakamRole): TakamRoleForm => ({
  name: role.name ?? "",
  aliases: (role.aliases ?? []).join(", "),
  notes: (role.notes ?? []).join("\n"),
  requiresProcurementApproval: Boolean(role.requiresProcurementApproval),
  active: role.active !== false,
  levels: [...(role.levels ?? [])]
    .sort((a, b) => POSITION_LEVELS.indexOf(a.level) - POSITION_LEVELS.indexOf(b.level))
    .map((level) => ({
      level: level.level,
      description: level.description ?? "",
      experience: level.experience ?? "",
      maxHourlyRate: String(level.maxHourlyRate ?? ""),
      ceilingHourlyRate: level.ceilingHourlyRate == null ? "" : String(level.ceilingHourlyRate),
    })),
  educationOptions: (role.educationOptions ?? []).map((option) => ({
    text: option.text ?? "",
    levels: sortLevels(option.levels ?? []),
  })),
});

const splitList = (value: string, separator: RegExp) =>
  value
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean);

/** רק השדות שאפשר לערוך: מס"ד, אשכול ומהדורה נקבעים מהוראת התכ"ם */
export const formToPayload = (form: TakamRoleForm): Partial<TakamRole> => ({
  name: form.name.trim(),
  aliases: splitList(form.aliases, /,/),
  notes: splitList(form.notes, /\r?\n/),
  requiresProcurementApproval: form.requiresProcurementApproval,
  active: form.active,
  levels: form.levels.map((level) => ({
    level: level.level,
    description: level.description.trim(),
    experience: level.experience.trim(),
    maxHourlyRate: Number(level.maxHourlyRate),
    ceilingHourlyRate: num(level.ceilingHourlyRate),
  })),
  educationOptions: form.educationOptions.map((option) => ({
    text: option.text.trim(),
    // רמה שהוסרה מהתפקיד לא נשארת תלויה בחלופה
    levels: sortLevels(option.levels.filter((level) => form.levels.some((l) => l.level === level))),
  })),
});

/** אותם כללים כמו בשרת, כרשימת בעיות קריאות (המבנה מקונן מדי למפת שגיאות לפי שדה) */
export function validateRoleForm(form: TakamRoleForm): string[] {
  const problems: string[] = [];
  if (!text(form.name)) problems.push("יש להזין שם לתפקיד");
  if (form.levels.length === 0) problems.push("יש להגדיר לפחות רמה אחת");

  form.levels.forEach((level) => {
    const label = `רמה ${LEVEL_SHORT_LABELS[level.level]}`;
    const rateError = positiveError(level.maxHourlyRate, "התעריף המירבי", true);
    const ceilingError = positiveError(level.ceilingHourlyRate, "תעריף הגג");
    if (rateError) problems.push(`${label}: ${rateError}`);
    if (ceilingError) problems.push(`${label}: ${ceilingError}`);
  });

  form.educationOptions.forEach((option, index) => {
    const label = `חלופת השכלה ${index + 1}`;
    if (!text(option.text)) problems.push(`${label}: יש להזין את נוסח החלופה`);
    if (!option.levels.some((level) => form.levels.some((l) => l.level === level))) {
      problems.push(`${label}: יש לסמן לפחות רמה אחת מהרמות של התפקיד`);
    }
  });

  return problems;
}
