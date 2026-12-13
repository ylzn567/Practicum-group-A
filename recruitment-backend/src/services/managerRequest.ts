import { WORK_LOCATION_LABELS } from "../constants";
import { BadRequestError } from "../middleware/errorHandler";
import { ManagerRequest, TakamRoleSnapshot } from "../types";

/**
 * דרישת המנהל: המידע שחייב להגיע מהמנהל לפני שפותחים משרה.
 * הלקוח מחזיק עותק של אותם כללים (managerRequest.ts) כדי לסמן שדות חסרים מראש.
 */

export const MANAGER_REQUEST_LABELS: Record<keyof ManagerRequest, string> = {
  managerName: "שם המנהל המבקש",
  managerTitle: "תפקיד המנהל",
  requestingUnit: "יחידה / אגף מבקש",
  requestDate: "תאריך הדרישה",
  needJustification: "הגדרת הצורך",
  specificTasks: "תכולת העבודה ביחידה",
  numberOfProviders: "מספר נותני שירות",
  workLocation: "מקום מתן השירות",
  desiredStartDate: "מועד תחילה רצוי",
  technologicalEnvironment: "סביבה טכנולוגית",
  availabilityRequirements: "שעות זמינות",
  mobilityRequirements: "ניידות",
  securityRequirements: "מהימנות / סיווג ביטחוני",
  qualityRequirements: "דרישות נוספות (תנאי איכות)",
  procurementApprovalRef: "אסמכתת אישור מינהל הרכש",
};

const TEXT_FIELDS = [
  "managerName",
  "managerTitle",
  "requestingUnit",
  "needJustification",
  "specificTasks",
  "technologicalEnvironment",
  "availabilityRequirements",
  "mobilityRequirements",
  "securityRequirements",
  "procurementApprovalRef",
] as const;

const DATE_FIELDS = ["requestDate", "desiredStartDate"] as const;

const isBlank = (value: unknown) =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/** השדות שחסרים כדי שהדרישה תהיה שלמה. בתפקיד מיוחד גם אסמכתת אישור מינהל הרכש */
export function missingManagerRequestFields(
  request: Partial<ManagerRequest> | undefined,
  takamRole?: Pick<TakamRoleSnapshot, "requiresProcurementApproval">
): (keyof ManagerRequest)[] {
  const required: (keyof ManagerRequest)[] = [
    "managerName",
    "requestingUnit",
    "requestDate",
    "needJustification",
    "numberOfProviders",
    "workLocation",
  ];
  if (takamRole?.requiresProcurementApproval) required.push("procurementApprovalRef");
  return required.filter((field) => isBlank(request?.[field]));
}

export function describeMissing(fields: (keyof ManagerRequest)[]): string {
  return fields.map((field) => MANAGER_REQUEST_LABELS[field]).join(", ");
}

/** זורק אם הדרישה לא שלמה, עם רשימת כל השדות החסרים בהודעה אחת */
export function assertManagerRequestComplete(
  request: Partial<ManagerRequest> | undefined,
  takamRole?: Pick<TakamRoleSnapshot, "requiresProcurementApproval">
): void {
  const missing = missingManagerRequestFields(request, takamRole);
  if (missing.length > 0) {
    throw new BadRequestError(`דרישת המנהל לא שלמה. חסר: ${describeMissing(missing)}`);
  }
}

/**
 * מנקה קלט מהלקוח: רק השדות המוכרים, טקסט ריק הופך ל-undefined, רשימת דרישות האיכות בלי שורות ריקות.
 * בדיקת השלמות נפרדת (assertManagerRequestComplete), כדי שגם טיוטה חלקית תעבור ניקוי.
 */
export function sanitizeManagerRequest(input: unknown): Partial<ManagerRequest> {
  if (!input || typeof input !== "object") {
    throw new BadRequestError("דרישת המנהל לא תקינה");
  }
  const source = input as Record<string, unknown>;
  const result: Partial<ManagerRequest> = {};

  for (const field of TEXT_FIELDS) {
    const value = source[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") throw new BadRequestError(`${MANAGER_REQUEST_LABELS[field]} חייב להיות טקסט`);
    if (value.trim()) result[field] = value.trim();
  }

  for (const field of DATE_FIELDS) {
    const value = source[field];
    if (isBlank(value)) continue;
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) throw new BadRequestError(`${MANAGER_REQUEST_LABELS[field]} אינו תאריך תקין`);
    result[field] = date;
  }

  if (!isBlank(source.numberOfProviders)) {
    const count = Number(source.numberOfProviders);
    if (!Number.isInteger(count) || count < 1) {
      throw new BadRequestError("מספר נותני השירות חייב להיות מספר שלם וחיובי");
    }
    result.numberOfProviders = count;
  }

  if (!isBlank(source.workLocation)) {
    const location = String(source.workLocation);
    if (!(location in WORK_LOCATION_LABELS)) throw new BadRequestError("מקום מתן השירות לא תקין");
    result.workLocation = location as ManagerRequest["workLocation"];
  }

  if (source.qualityRequirements !== undefined && source.qualityRequirements !== null) {
    if (!Array.isArray(source.qualityRequirements)) {
      throw new BadRequestError("הדרישות הנוספות צריכות להיות רשימה");
    }
    const lines = source.qualityRequirements
      .map((line) => (typeof line === "string" ? line.trim() : ""))
      .filter(Boolean);
    if (lines.length > 0) result.qualityRequirements = lines;
  }

  return result;
}

const dateKey = (value: unknown) => {
  if (isBlank(value)) return "";
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString().slice(0, 10);
};

/** מפתח השוואה: אותה דרישה תיתן אותו מפתח גם כשהתאריכים מגיעים כמחרוזת מהטופס וכ-Date מהמסד */
export function managerRequestKey(request: Partial<ManagerRequest> | undefined): string {
  const fields = Object.keys(MANAGER_REQUEST_LABELS) as (keyof ManagerRequest)[];
  return JSON.stringify(
    fields.map((field) => {
      const value = request?.[field];
      if ((DATE_FIELDS as readonly string[]).includes(field)) return dateKey(value);
      if (Array.isArray(value)) return value.map((line) => String(line).trim()).filter(Boolean);
      return isBlank(value) ? "" : String(value).trim();
    })
  );
}
