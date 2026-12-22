// מה שהמסכים של קבוצה ב׳ מקבלים מהמערכת המשותפת: משתמש והרשאות, רשימות משרות וחברות, ושירות ההערכות.
// במאגר המקורי של קבוצה ב׳ אלה הגיעו ממצב הדגמה עם מזהים מומצאים (demo/local-demo.ts).
import { apiGet } from "@group-b/api/client";
import { evaluationServices } from "@group-b/api/evaluations";
import type { AuthSession, Resource } from "@group-b/auth/permissions";
import type { ReferenceLoader } from "@group-b/integrations/ReferenceDataProvider";

/** אותו משתמש זמני שהשרת רושם על ההערכות (recruitment-backend/src/group-b/integrations/group-a.ts) */
const PLACEHOLDER_USER_ID = "000000000000000000000001";

const RESOURCES: Resource[] = ["Candidate", "Application", "EvaluationScore", "TenderSummary", "Position", "Company", "Criterion"];

/**
 * עד שקבוצה ג׳ תחבר התחברות והרשאות, כל משתמש שנכנס למערכת מקבל את כל ההרשאות של מסכי קבוצה ב׳,
 * כמו בשאר המסכים. השרת לא סומך על הנתונים האלה: הם קובעים רק מה מוצג.
 * TODO קבוצה ג׳: לטעון את ההרשאות האמיתיות של המשתמש.
 */
export function groupBSession(user: { _id: string; name: string } | null): AuthSession {
  return {
    user: user ?? { _id: PLACEHOLDER_USER_ID, name: "משתמש זמני" },
    permissions: RESOURCES.map((resource) => ({ resource, actions: ["READ", "WRITE"] })),
  };
}

/** אפשרויות הבחירה של משרה וחברה בטפסים של קבוצה ב׳, מתוך ה-API של קבוצה א׳ */
export const loadGroupAOptions: ReferenceLoader = async (resource, signal) => {
  if (resource === "Position") {
    const positions = await apiGet<{ _id: string; title: string; status?: string }[]>("/positions", signal);
    // אותו כלל כמו בשרת (authorizeSubmission): הגשה רק למשרה שפורסמה לספקים
    return positions.map((position) => ({
      id: position._id,
      label: position.title,
      openForSubmission: position.status === "PUBLISHED",
    }));
  }
  const companies = await apiGet<{ _id: string; name: string }[]>("/companies", signal);
  return companies.map((company) => ({ id: company._id, label: company.name }));
};

export { evaluationServices };
