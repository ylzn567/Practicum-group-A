import { maxAllowedRate } from "../../components/TakamRolePicker";
import { POSITION_LEVEL_LABELS } from "../../types/position";
import type { Position } from "../../types/position";
import { hasScoredCriteria, sumCriteriaWeights, sumStageWeights } from "../stages/stageForms";
import type { Criterion, Stage } from "../../types/stage";
import { describeMissing, missingManagerRequestFields } from "./managerRequest";
import { isMatchingTakamCriterion, mandatoryStageIssues, takamThresholdIssues } from "./takamThresholds";

export interface ReadinessCheck {
  label: string;
  passed: boolean;
  detail?: string;
  /** false = אזהרה בלבד: מוצגת, אבל לא חוסמת את המעבר לוועדה ולפרסום */
  blocking: boolean;
  /** הבדיקה נכשלה, ותנאי הסף אפשר ליצור מחדש מעותק התפקיד (POST /positions/:id/takam-thresholds) */
  canRestoreTakam?: boolean;
}

const names = (items: { name: string }[]) => [...new Set(items.map((item) => item.name))].join(", ");

/**
 * מה שצריך להיות תקין לפני ההגשה לוועדה ולפני הפרסום לספקים (requiresReadiness).
 * מהפרסום השלבים, המשקלים והתפקיד ננעלים, והספקים מגישים לפיהם —
 * ולכן הבדיקה נעשית לפני המעבר, ולא אחריו.
 */
export function buildReadinessChecks(
  position: Position,
  stages: Stage[],
  criteriaByStage: Record<string, Criterion[]>
): ReadinessCheck[] {
  const stageWeight = sumStageWeights(stages);
  const criteriaOf = (stage: Stage) => criteriaByStage[stage._id] ?? [];
  const allCriteria = stages.flatMap(criteriaOf);

  const stagesWithoutCriteria = stages.filter((stage) => criteriaOf(stage).length === 0);

  const unbalancedStages = stages.filter((stage) => {
    const criteria = criteriaOf(stage);
    const scored = criteria.filter((criterion) => criterion.type === "SCORED");
    if (scored.length === 0) return false; // שלב של תנאי סף בלבד — אין מה לאזן
    return sumCriteriaWeights(criteria) !== 100;
  });

  // קריטריון מנוקד בשלב במשקל 0 לא משפיע על הציון, כלומר הספקים ינוקדו עליו לחינם
  const scoredInZeroStages = stages.filter(
    (stage) =>
      (stage.weightPercent ?? 0) === 0 && criteriaOf(stage).some((criterion) => criterion.type === "SCORED")
  );

  const role = position.takamRole;
  const workLocation = position.managerRequest?.workLocation;
  const missingRequest = missingManagerRequestFields(position.managerRequest, role);
  const rateCap = role ? maxAllowedRate(role, workLocation) : undefined;

  // אותו כלל כמו בשרת (takamThresholdIssues): שני הקריטריונים, בדיוק כפי שהקטלוג מייצר לתפקיד ולרמה.
  // תג "תכ״ם" לבדו לא מספיק, כי שם או תוכן שנערכו כבר אינם תנאי הסף של התפקיד
  const takamIssues = role ? takamThresholdIssues(allCriteria, role) : [];
  // שלב 1 תנאי סף ושלב 2 השכלה: שלבי ברירה שהשרת בונה, וחובה בכל משרה
  const stageIssues = mandatoryStageIssues(stages, allCriteria);
  const thresholds = allCriteria.filter((criterion) => criterion.type === "BOOLEAN");
  // סעיף 5.6.5: דרישות המנהל הן תנאי איכות. תנאי סף נוסף על אלה של התכ"ם דורש אישור מראש
  const extraThresholds = thresholds.filter((criterion) =>
    role ? !isMatchingTakamCriterion(criterion, role) : criterion.source !== "TAKAM"
  );

  // שלב עם משקל בלי קריטריון מנוקד לא נכנס לנוסחת האיכות במפ"ל, וציון האיכות לא יגיע ל-100.
  // שלב בלי קריטריונים בכלל כבר מסומן בבדיקה "לכל שלב יש קריטריונים"
  const weightedWithoutScored = stages.filter((stage) => {
    const criteria = criteriaOf(stage);
    return (stage.weightPercent ?? 0) > 0 && criteria.length > 0 && !hasScoredCriteria(criteria);
  });

  return [
    {
      label: "הוגדר לפחות שלב אחד",
      passed: stages.length > 0,
      detail: stages.length === 0 ? "אין שלבים במשרה" : `${stages.length} שלבים`,
      blocking: true,
    },
    {
      label: "סכום משקלי השלבים הוא 100%",
      passed: stages.length > 0 && stageWeight === 100,
      detail: `${Math.round(stageWeight * 100) / 100}%`,
      blocking: true,
    },
    {
      label: "לכל שלב יש קריטריונים",
      passed: stages.length > 0 && stagesWithoutCriteria.length === 0,
      detail: stagesWithoutCriteria.length > 0 ? `חסר ב: ${names(stagesWithoutCriteria)}` : undefined,
      blocking: true,
    },
    {
      label: "משקלי הקריטריונים בכל שלב מנוקד הם 100%",
      passed: unbalancedStages.length === 0,
      detail: unbalancedStages.length > 0 ? `לא מאוזן ב: ${names(unbalancedStages)}` : undefined,
      blocking: true,
    },
    {
      label: "לכל שלב עם משקל יש קריטריון מנוקד",
      passed: weightedWithoutScored.length === 0,
      detail:
        weightedWithoutScored.length > 0
          ? `חסר ב: ${names(weightedWithoutScored)}. שלב עם תנאי סף בלבד מקבל משקל 0`
          : undefined,
      blocking: true,
    },
    {
      label: "נבחר תפקיד מקטלוג התכ״ם",
      passed: Boolean(role),
      detail: role
        ? `${role.code} ${role.name}, ${POSITION_LEVEL_LABELS[role.level]}`
        : "יש לבחור תפקיד ורמה בעריכת המשרה",
      blocking: true,
    },
    {
      label: "דרישת המנהל הושלמה",
      passed: missingRequest.length === 0,
      detail: missingRequest.length > 0 ? `חסר: ${describeMissing(missingRequest)}` : undefined,
      blocking: true,
    },
    {
      label: "תנאי הסף לפי התכ״ם הוגדרו",
      passed: Boolean(role) && takamIssues.length === 0,
      detail: !role
        ? "נוצרים כשבוחרים תפקיד מהקטלוג"
        : takamIssues.length > 0
          ? `${takamIssues.join("; ")}. אפשר ליצור אותם מחדש מהתפקיד שנשמר על המשרה`
          : undefined,
      blocking: true,
      canRestoreTakam: Boolean(role) && takamIssues.length > 0,
    },
    {
      label: "שלבי החובה: 1. תנאי סף, 2. השכלה",
      passed: stageIssues.length === 0,
      detail:
        stageIssues.length > 0 ? `${stageIssues.join("; ")}. אפשר לבנות אותם מחדש בכפתור השחזור` : undefined,
      blocking: true,
      canRestoreTakam: stageIssues.length > 0,
    },
    {
      label: "התעריף המרבי בגבולות התכ״ם",
      passed: rateCap !== undefined && position.maxHourlyRate !== undefined && position.maxHourlyRate <= rateCap,
      detail:
        rateCap === undefined
          ? "אין תפקיד מהקטלוג להשוואה"
          : position.maxHourlyRate === undefined
            ? "לא הוזן תעריף מרבי"
            : `${position.maxHourlyRate} ₪ מתוך עד ${rateCap} ₪${workLocation === "SUPPLIER_SITE" ? " (כולל תוספת אתר ספק)" : ""}`,
      blocking: true,
    },
    {
      label: "אין קריטריון מנוקד בשלב במשקל 0",
      passed: scoredInZeroStages.length === 0,
      detail:
        scoredInZeroStages.length > 0
          ? `ב: ${names(scoredInZeroStages)}. ניקוד בשלב כזה לא משפיע על הציון`
          : undefined,
      blocking: true,
    },
    {
      label: "אין תנאי סף נוספים שלא מהתכ״ם",
      passed: extraThresholds.length === 0,
      detail:
        extraThresholds.length > 0
          ? `${names(extraThresholds)} — דורשים אישור מינהל הרכש (סעיף 5.6.5)`
          : undefined,
      blocking: false,
    },
  ];
}
