import { stageRepository, StageModel } from "../models/stage.model";
import { CriterionModel } from "../models/criterion.model";
import { BadRequestError } from "../middleware/errorHandler";
import { Stage } from "../types";
import { assertStagesEditable } from "./positionWorkflow";

// כל שינוי בשלב נבדק מול הסטטוס של המשרה: אחרי הפרסום השלבים נעולים.
// שלבי החובה (תנאי סף, השכלה) נבנים בשרת מהתכ"ם: לא נמחקים, לא זזים ונשארים שלבי ברירה במשקל 0

/** הסימון kind שייך לשרת (ensureMandatoryStages), כמו source בקריטריון */
function withoutKind(data: Partial<Stage>): Partial<Stage> {
  const { kind, ...rest } = data ?? {};
  return rest;
}

/** כמה שלבי חובה יש בראש המשרה: שלב רגיל לא יכול לעבור לפניהם */
const mandatoryCount = (positionId: unknown) =>
  positionId ? StageModel.countDocuments({ positionId, kind: { $exists: true } }) : Promise.resolve(0);

async function assertOrderAfterMandatory(positionId: unknown, order: unknown): Promise<void> {
  if (order === undefined || order === null) return;
  const count = await mandatoryCount(positionId);
  if (Number(order) <= count) {
    throw new BadRequestError("שלבי החובה (תנאי סף והשכלה) הם תמיד הראשונים במשרה. אפשר להוסיף שלבים רק אחריהם");
  }
}

export async function createStage(data: Partial<Stage>): Promise<Stage> {
  await assertStagesEditable(data?.positionId);
  const input = withoutKind(data);
  await assertOrderAfterMandatory(input.positionId, input.order);
  return stageRepository.add(input);
}

export async function updateStage(stageId: string, changes: Partial<Stage>): Promise<Stage | null> {
  const stage = await stageRepository.getById(stageId);
  if (!stage) return null;
  await assertStagesEditable(stage.positionId);
  const data = withoutKind(changes);
  // העברת שלב למשרה אחרת משנה גם אותה
  if (data.positionId && String(data.positionId) !== String(stage.positionId)) {
    if (stage.kind) throw new BadRequestError(`"${stage.name}" הוא שלב חובה של המשרה, ואי אפשר להעביר אותו`);
    await assertStagesEditable(data.positionId);
  }

  if (stage.kind) {
    if (data.weightPercent !== undefined && Number(data.weightPercent) !== 0) {
      throw new BadRequestError(`"${stage.name}" הוא שלב ברירה (עובר / לא עובר), ולכן משקלו 0`);
    }
    if (data.order !== undefined && Number(data.order) !== stage.order) {
      throw new BadRequestError(`"${stage.name}" הוא שלב חובה, ומקומו קבוע בראש המשרה`);
    }
  } else if (data.order !== undefined && Number(data.order) !== stage.order) {
    await assertOrderAfterMandatory(data.positionId ?? stage.positionId, data.order);
  }
  return stageRepository.update(stageId, data);
}

/** מחיקת שלב + הקריטריונים שלו, כדי לא להשאיר קריטריונים יתומים */
export async function deleteStageCascade(stageId: string): Promise<void> {
  const stage = await stageRepository.getById(stageId);
  await assertStagesEditable(stage?.positionId);
  if (stage?.kind) {
    throw new BadRequestError(`"${stage.name}" הוא שלב חובה של המשרה, ואי אפשר למחוק אותו`);
  }
  await CriterionModel.deleteMany({ stageId });
  await stageRepository.remove(stageId);
}
