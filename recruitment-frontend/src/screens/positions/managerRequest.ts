import { toFormValues } from "../../hooks/useForm";
import type { FormErrors } from "../../hooks/useForm";
import type { ManagerRequest, ManagerRequestInput, WorkLocation } from "../../types/position";
import type { TakamRoleSnapshot } from "../../types/takam";
import { num, onlyErrors, text } from "../../utils/validation";
import { todayInputValue } from "./positionForm";

/**
 * דרישת המנהל: המידע שחייב להגיע מהמנהל המבקש לפני שפותחים משרה.
 * עותק של services/managerRequest.ts בשרת, כדי לסמן מראש מה חסר. האכיפה בשרת.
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

type ApprovalFlag = Pick<TakamRoleSnapshot, "requiresProcurementApproval">;

const isBlank = (value: unknown) =>
  value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/** השדות שחסרים כדי שהדרישה תהיה שלמה. בתפקיד מיוחד גם אסמכתת אישור מינהל הרכש */
export function missingManagerRequestFields(
  request?: Partial<ManagerRequest>,
  takamRole?: ApprovalFlag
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

export const describeMissing = (fields: (keyof ManagerRequest)[]) =>
  fields.map((field) => MANAGER_REQUEST_LABELS[field]).join(", ");

// ===== הטופס =====

// כמו בטופס המשרה, הכל מחרוזות. דרישות האיכות הן שורה לכל דרישה, ומתפצלות לרשימה רק בשליחה
export interface ManagerRequestFormValues extends Record<string, string> {
  managerName: string;
  managerTitle: string;
  requestingUnit: string;
  requestDate: string;
  needJustification: string;
  specificTasks: string;
  numberOfProviders: string;
  workLocation: string;
  desiredStartDate: string;
  technologicalEnvironment: string;
  availabilityRequirements: string;
  mobilityRequirements: string;
  securityRequirements: string;
  qualityRequirements: string;
  procurementApprovalRef: string;
}

export const EMPTY_MANAGER_REQUEST_FORM: ManagerRequestFormValues = {
  managerName: "",
  managerTitle: "",
  requestingUnit: "",
  requestDate: "",
  needJustification: "",
  specificTasks: "",
  numberOfProviders: "",
  workLocation: "",
  desiredStartDate: "",
  technologicalEnvironment: "",
  availabilityRequirements: "",
  mobilityRequirements: "",
  securityRequirements: "",
  qualityRequirements: "",
  procurementApprovalRef: "",
};

/** דרישה חדשה: מתקבלת היום, ובדרך כלל על נותן שירות אחד */
export const newManagerRequestForm = (): ManagerRequestFormValues => ({
  ...EMPTY_MANAGER_REQUEST_FORM,
  requestDate: todayInputValue(),
  numberOfProviders: "1",
});

/** משרה קיימת בלי דרישה (נפתחה לפני שהיה שדה כזה) מתחילה ריקה, כדי שלא תישמר דרישה שאף אחד לא מילא */
export const managerRequestToForm = (request?: ManagerRequest): ManagerRequestFormValues =>
  request
    ? {
        ...toFormValues(EMPTY_MANAGER_REQUEST_FORM, request),
        requestDate: request.requestDate?.slice(0, 10) ?? "", // החלק של התאריך ב-ISO
        desiredStartDate: request.desiredStartDate?.slice(0, 10) ?? "",
        qualityRequirements: (request.qualityRequirements ?? []).join("\n"),
      }
    : EMPTY_MANAGER_REQUEST_FORM;

const qualityLines = (value: string) =>
  value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * תאריכים נשלחים כ-"YYYY-MM-DD" כמו שהם בשדה. האסמכתה נשלחת רק כשהתפקיד דורש אותה,
 * כדי שאסמכתה של תפקיד שהוחלף לא תישאר על המשרה בלי שרואים אותה.
 */
export function managerRequestToPayload(
  values: ManagerRequestFormValues,
  takamRole?: ApprovalFlag
): ManagerRequestInput {
  const lines = qualityLines(values.qualityRequirements);
  return {
    managerName: text(values.managerName),
    managerTitle: text(values.managerTitle),
    requestingUnit: text(values.requestingUnit),
    requestDate: text(values.requestDate),
    needJustification: text(values.needJustification),
    specificTasks: text(values.specificTasks),
    numberOfProviders: num(values.numberOfProviders),
    workLocation: text(values.workLocation) as WorkLocation | undefined,
    desiredStartDate: text(values.desiredStartDate),
    technologicalEnvironment: text(values.technologicalEnvironment),
    availabilityRequirements: text(values.availabilityRequirements),
    mobilityRequirements: text(values.mobilityRequirements),
    securityRequirements: text(values.securityRequirements),
    qualityRequirements: lines.length > 0 ? lines : undefined,
    procurementApprovalRef: takamRole?.requiresProcurementApproval
      ? text(values.procurementApprovalRef)
      : undefined,
  };
}

/** טופס ריק לגמרי (משרה ישנה שלא נגעו בדרישה שלה): לא שולחים דרישה */
export const isManagerRequestEmpty = (payload: ManagerRequestInput) =>
  Object.values(payload).every((value) => value === undefined);

/**
 * "חובה" או "תנאי סף" בדרישה נוספת מרמזים שהמנהל מבקש תנאי סף, וזה אסור בלי אישור (סעיף 5.6.5).
 * זו אזהרה ולא שגיאה: לפעמים המילה מופיעה בהקשר אחר.
 */
const THRESHOLD_WORDING = /חובה|תנאי\s*סף/;

export const thresholdLikeLines = (value: string) =>
  qualityLines(value).filter((line) => THRESHOLD_WORDING.test(line));

/**
 * requireComplete: ביצירה הדרישה חייבת להיות שלמה, וכך גם בעריכה ברגע שהתחילו למלא אותה (השרת דוחה דרישה חלקית).
 * משרה ישנה בלי דרישה בכלל נשמרת כרגיל, והחוסר נחסם בבדיקות המוכנות לפני ההגשה לוועדה.
 */
export function validateManagerRequestForm(
  values: ManagerRequestFormValues,
  { requireComplete, takamRole }: { requireComplete: boolean; takamRole?: ApprovalFlag }
): FormErrors<ManagerRequestFormValues> {
  const missing = requireComplete
    ? missingManagerRequestFields(managerRequestToPayload(values, takamRole), takamRole)
    : [];
  const requiredError = (field: keyof ManagerRequest) =>
    missing.includes(field)
      ? `${field === "workLocation" ? "יש לבחור" : "יש למלא"} ${MANAGER_REQUEST_LABELS[field]}`
      : undefined;

  const providers = values.numberOfProviders.trim();
  const providersError =
    providers && !(Number.isInteger(Number(providers)) && Number(providers) >= 1)
      ? "מספר נותני השירות חייב להיות מספר שלם, 1 לפחות"
      : undefined;

  // השוואת מחרוזות "YYYY-MM-DD" בטוחה מבחינת אזור זמן
  const startError =
    values.desiredStartDate && values.requestDate && values.desiredStartDate < values.requestDate
      ? "מועד התחילה לא יכול להיות לפני תאריך הדרישה"
      : undefined;

  return onlyErrors({
    managerName: requiredError("managerName"),
    requestingUnit: requiredError("requestingUnit"),
    requestDate: requiredError("requestDate"),
    needJustification: requiredError("needJustification"),
    numberOfProviders: providersError ?? requiredError("numberOfProviders"),
    workLocation: requiredError("workLocation"),
    desiredStartDate: startError,
    procurementApprovalRef: requiredError("procurementApprovalRef"),
  });
}
