// חיבור השירותים של קבוצה ב׳ (הערכות והגשות) לנתונים של קבוצה א׳: משרות, חברות, שלבים וקריטריונים.
// במאגר המקורי של קבוצה ב׳ היה כאן מתאם הדמו (tests/group-b/fixtures/workflow.ts) עם מזהים מומצאים.
import type { Request } from "express";
import { PositionModel } from "../../models/position.model";
import { CompanyModel } from "../../models/company.model";
import { StageModel } from "../../models/stage.model";
import { CriterionModel } from "../../models/criterion.model";
import type { CriterionReference, StageReference } from "../validation/scoring";
import WorkflowError = require("../services/workflow-error");

/**
 * עד שקבוצה ג׳ תחבר התחברות, כל הבקשות מקבלות משתמש קבוע עם כל ההרשאות של קבוצה ב׳,
 * כמו שאר ה-API (שאין בו בדיקת הרשאות) וכמו VITE_SKIP_AUTH בממשק.
 * ההערכות נשמרות לפי interviewerId, ולכן כולן יירשמו כרגע על המשתמש הזה.
 * TODO קבוצה ג׳: לקרוא את המשתמש וההרשאות מהטוקן של הבקשה.
 */
export const PLACEHOLDER_USER_ID = "000000000000000000000001";
const RESOURCES = ["Candidate", "Application", "EvaluationScore", "TenderSummary", "Position", "Company", "Criterion"];

async function resolveSession(_req: Request) {
  return {
    user: { _id: PLACEHOLDER_USER_ID },
    permissions: RESOURCES.map((resource) => ({ resource, actions: ["READ", "WRITE"] })),
  };
}

/** ייבוא הגשות מותר רק למשרה שפורסמה לספקים ומטעם חברה שקיימת במערכת */
async function authorizeSubmission(_req: Request, positionId: string, companyId: string) {
  const [position, company] = await Promise.all([
    PositionModel.findById(positionId).select("status").lean(),
    CompanyModel.exists({ _id: companyId }),
  ]);
  if (!position) throw new WorkflowError(404, "המשרה לא נמצאה.");
  if (position.status !== "PUBLISHED")
    throw new WorkflowError(409, "אפשר להגיש מועמדים רק למשרה בסטטוס \"פורסמה לספקים\".");
  if (!company) throw new WorkflowError(404, "החברה לא נמצאה.");
  return true;
}

/** קבוצה ב׳ בודקת שכל ערך מספרי הוא מספר, ולכן שדות ריקים (null) לא נשלחים בכלל */
function defined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null)) as T;
}

async function stagesOf(positionId: string) {
  return StageModel.find({ positionId }).sort({ order: 1, _id: 1 }).lean();
}

async function loadStages(positionId: string): Promise<readonly StageReference[]> {
  return (await stagesOf(positionId)).map((stage) =>
    defined({
      _id: String(stage._id),
      positionId: String(stage.positionId),
      name: stage.name,
      order: stage.order,
      weightPercent: stage.weightPercent,
      quota: stage.quota,
    })
  );
}

/**
 * למה קריטריון לא יכול להיות מוערך, או undefined כשהוא תקין.
 * בעורך של קבוצה א׳ אפשר לשמור קריטריון ניקוד בלי שיטת ניקוד, ושירות ההערכות של קבוצה ב׳ דוחה קריטריון כזה
 * (ואיתו את כל המשרה). לכן הוא מדולג בהערכה, ובמקומו מוצגת אזהרה (החלטה מ-22.12.2026).
 */
function incompleteReason(criterion: { type?: string; scoringMethod?: string | null; targetValue?: number | null }) {
  if (criterion.type !== "SCORED") return undefined;
  if (!criterion.scoringMethod) return "לא הוגדרה לו שיטת ניקוד";
  if (criterion.scoringMethod === "RATIO" && !((criterion.targetValue ?? 0) > 0)) return "לא הוגדר לו ערך יעד חיובי";
  return undefined;
}

/** כל הקריטריונים של שלבי המשרה, לפי סדר השלבים */
async function criteriaOf(positionId: string) {
  const stages = await stagesOf(positionId);
  const order = new Map(stages.map((stage, index) => [String(stage._id), index]));
  const criteria = await CriterionModel.find({ stageId: { $in: stages.map((s) => s._id) } })
    .sort({ _id: 1 })
    .lean();
  return criteria.sort((a, b) => (order.get(String(a.stageId)) ?? 0) - (order.get(String(b.stageId)) ?? 0));
}

/** אזהרות על קריטריונים שמדולגים בהערכה, להצגה במסך ההערכה */
async function loadCriteriaWarnings(positionId: string): Promise<readonly string[]> {
  return (await criteriaOf(positionId)).flatMap((criterion) => {
    const reason = incompleteReason(criterion);
    return reason
      ? [`הקריטריון "${criterion.name}" לא מוצג בהערכה כי ${reason}. אפשר להשלים אותו במסך "שלבים וקריטריונים" של המשרה.`]
      : [];
  });
}

async function loadCriteria(positionId: string): Promise<readonly CriterionReference[]> {
  return (await criteriaOf(positionId))
    .filter((criterion) => !incompleteReason(criterion))
    .map((criterion) =>
      defined({
        _id: String(criterion._id),
        stageId: String(criterion.stageId),
        name: criterion.name,
        type: criterion.type,
        scoringMethod: criterion.scoringMethod,
        targetValue: criterion.targetValue,
        weightPercent: criterion.weightPercent,
        maxScore: criterion.maxScore,
        descriptionGuide: criterion.descriptionGuide,
      })
    );
}

export function groupAIntegration() {
  return { resolveSession, authorizeSubmission, loadStages, loadCriteria, loadCriteriaWarnings };
}
