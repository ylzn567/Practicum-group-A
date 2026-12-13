import { CriterionModel, criterionRepository } from "../models/criterion.model";
import { Criterion } from "../types";
import { assertStageEditable } from "./positionWorkflow";

// קריטריונים הם משקלי הניקוד ותנאי הסף, ולכן ננעלים יחד עם המשרה

/**
 * הסימון "TAKAM" שייך לשרת: רק applyTakamThresholds (וייבוא מפ"ל שבודק התאמה לתפקיד) מסמנים.
 * סימון מהלקוח היה הופך תנאי סף ידני ל"מהתכ"ם" בלי אישור מינהל הרכש (סעיף 5.6.5)
 */
function withoutSource(data: Partial<Criterion>): Partial<Criterion> {
  const { source, ...rest } = data ?? {};
  return rest;
}

const text = (value: unknown) => (value === undefined || value === null ? "" : String(value).trim());

const sameOptions = (a: unknown, b: unknown) => {
  const left = Array.isArray(a) ? a.map(text) : [];
  const right = Array.isArray(b) ? b.map(text) : [];
  return left.length === right.length && left.every((item, index) => item === right[index]);
};

/** האם העדכון משנה את מה שהופך קריטריון לתנאי סף מהתכ"ם. הטופס שולח הכול, ולכן משווים תוכן */
function changesTakamContent(stored: Criterion, changes: Partial<Criterion>): boolean {
  if ("options" in changes && !sameOptions(changes.options, stored.options)) return true;
  return (["name", "type", "descriptionGuide"] as const).some(
    (field) => field in changes && text(changes[field]) !== text(stored[field])
  );
}

export async function createCriterion(data: Partial<Criterion>): Promise<Criterion> {
  await assertStageEditable(data?.stageId);
  return criterionRepository.add(withoutSource(data));
}

export async function updateCriterion(
  criterionId: string,
  changes: Partial<Criterion>
): Promise<Criterion | null> {
  const criterion = await criterionRepository.getById(criterionId);
  if (!criterion) return null;
  await assertStageEditable(criterion.stageId);
  // העברת קריטריון לשלב אחר משנה גם אותו
  if (changes.stageId && String(changes.stageId) !== String(criterion.stageId)) {
    await assertStageEditable(changes.stageId);
  }
  const data = withoutSource(changes);
  // תנאי סף מהתכ"ם שנערך כבר לא זהה לקטלוג: הוא הופך לתנאי סף ידני, ושמירת המשרה תחזיר את המקורי
  if (criterion.source === "TAKAM" && changesTakamContent(criterion, data)) {
    return CriterionModel.findByIdAndUpdate(
      criterionId,
      { $set: data, $unset: { source: 1 } },
      { new: true, runValidators: true }
    );
  }
  return criterionRepository.update(criterionId, data);
}

export async function deleteCriterion(criterionId: string): Promise<void> {
  const criterion = await criterionRepository.getById(criterionId);
  await assertStageEditable(criterion?.stageId);
  await criterionRepository.remove(criterionId);
}
