import { ErrorAlert, Notice } from "../../components/FormFields";
import { LoadGate } from "../../components/LoadGate";
import { Button, Card, Heading, Text } from "../../design-system/components";
import { useAction } from "../../hooks/useAction";
import { useLoad } from "../../hooks/useLoad";
import { getStageTree, stagesApi } from "../../services/entities";
import type { TakamRoleSnapshot } from "../../types/takam";
import type { Stage, StageKind } from "../../types/stage";
import {
  buildTakamThresholdCriteria,
  mandatoryKindOf,
  mandatoryStageIssues,
  takamThresholdIssues,
} from "../positions/takamThresholds";
import { RestoreTakamButton } from "./RestoreTakamButton";
import { StageCard } from "./StageCard";
import { hasScoredCriteria, sumCriteriaWeights, sumStageWeights } from "./stageForms";
import { StagesProgress } from "./StagesProgress";
import type { StageStep } from "./StagesProgress";
import { WeightMeter } from "./WeightMeter";
import "./StagesBuilderScreen.css";

/** שלב 1 (תנאי סף): לכאן מוצגות בעיות בתנאי הסף של התכ"ם. משרה ישנה בלי סימון מזוהה לפי השם, כמו בשרת */
const isThresholdStage = (stage: Stage) =>
  stage.kind === "THRESHOLD" || (!stage.kind && (stage.weightPercent ?? 0) === 0 && /תנאי\s*סף/.test(stage.name));

const anchorOf = (stageId: string) => `stage-${stageId}`;
const round = (value: number) => Math.round(value * 100) / 100;

/** אחרי הוספת שלב הוא מופיע בסוף הרשימה: גוללים אליו כשהוא נטען */
function scrollToStage(stageId: string) {
  let tries = 0;
  const tick = () => {
    const element = document.getElementById(anchorOf(stageId));
    if (element) element.scrollIntoView({ behavior: "smooth", block: "center" });
    else if (tries++ < 120) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * עורך השלבים והקריטריונים של משרה. משובץ גם במסך עריכת המשרה וגם במסך השלבים העצמאי,
 * ולכן אין לו כותרת עמוד משלו.
 * readOnly: המשרה פורסמה, והשלבים מוצגים בלי אפשרות לשנות (השרת אוכף את אותה נעילה).
 * takamRole: העותק של התפקיד שעל המשרה, כדי לסמן תנאי סף של התכ"ם שנמחקו או נערכו ולהציע שחזור.
 */
export function StagesEditor({
  positionId,
  readOnly = false,
  takamRole,
}: {
  positionId: string;
  readOnly?: boolean;
  takamRole?: TakamRoleSnapshot;
}) {
  // אחרי כל שינוי טוענים מחדש: עם כמות הנתונים כאן זה זול, וחוסך באגים של סנכרון מול השרת
  const load = useLoad(() => getStageTree(positionId), [positionId]);
  const action = useAction();

  return (
    <LoadGate
      inline
      load={load}
      loadingText="טוען שלבים וקריטריונים..."
      errorTitle="לא הצלחנו לטעון את השלבים"
      action={{ label: "ניסיון נוסף", onClick: load.reload }}
    >
      {({ stages, criteriaByStage }) => {
        const addStage = () =>
          action.run(async () => {
            const created = await stagesApi.create({
              positionId,
              name: "שלב חדש",
              order: stages.length + 1,
              weightPercent: 0,
            });
            load.reload();
            scrollToStage(created._id);
          });

        // אותו כלל כמו בבדיקת המוכנות ובשרת: הבדיקה על כל השלבים, והשחזור נכנס לשלב תנאי הסף
        const takamIssues =
          takamRole && !readOnly
            ? takamThresholdIssues(stages.flatMap((stage) => criteriaByStage[stage._id] ?? []), takamRole)
            : [];
        const thresholdStage = stages.find((stage) => stage.kind === "THRESHOLD") ?? stages.find(isThresholdStage);
        // שלב 1 תנאי סף ושלב 2 השכלה: חובה בכל משרה, והשרת בונה אותם
        const stageIssues =
          !readOnly
            ? mandatoryStageIssues(stages, stages.flatMap((stage) => criteriaByStage[stage._id] ?? []))
            : [];
        // שלבי החובה תמיד בראש: שלב רגיל לא עולה מעליהם, והם עצמם לא זזים
        const mandatoryCount = stages.filter((stage) => stage.kind).length;

        // ===== פס ההתקדמות: מה חסר בכל שלב כדי שיהיה מוכן לוועדה (אותם כללים כמו בבדיקת המוכנות) =====
        const criteriaOf = (stage: Stage) => criteriaByStage[stage._id] ?? [];
        const takamNamesOf = (kind: StageKind) =>
          takamRole
            ? buildTakamThresholdCriteria(takamRole)
                .map((criterion) => criterion.name)
                .filter((name) => mandatoryKindOf(name) === kind)
            : [];
        const stageProblems = (stage: Stage): string[] => {
          const criteria = criteriaOf(stage);
          const weight = stage.weightPercent ?? 0;
          const scored = hasScoredCriteria(criteria);
          const problems: string[] = [];
          if (criteria.length === 0) {
            problems.push(stage.kind && !takamRole ? "ייווצר מהתפקיד בתכ״ם" : "אין קריטריונים");
          }
          if (scored && sumCriteriaWeights(criteria) !== 100) {
            problems.push(`משקלי הקריטריונים ${round(sumCriteriaWeights(criteria))}% מתוך 100%`);
          }
          if (weight > 0 && criteria.length > 0 && !scored) problems.push("אין קריטריון מנוקד");
          if (weight === 0 && scored) problems.push(stage.kind ? "שלב ברירה: בלי ניקוד" : "קריטריון מנוקד בשלב במשקל 0");
          const kind = stage.kind ?? (stage === thresholdStage ? "THRESHOLD" : undefined);
          if (kind) {
            const names = takamNamesOf(kind);
            problems.push(...takamIssues.filter((issue) => names.some((name) => issue.includes(`"${name}"`))));
          }
          return problems;
        };
        const progressSteps: StageStep[] = stages.map((stage) => {
          const count = criteriaOf(stage).length;
          return {
            anchorId: anchorOf(stage._id),
            label: stage.name,
            meta: `${count} קריטריונים · ${stage.kind ? "ברירה" : `${stage.weightPercent ?? 0}%`}`,
            problems: readOnly ? [] : stageProblems(stage),
            mandatory: Boolean(stage.kind),
          };
        });
        const stageTotal = sumStageWeights(stages);
        const progressWarnings = readOnly
          ? []
          : [
              ...(Math.abs(stageTotal - 100) > 0.01 ? [`סכום משקלי השלבים ${round(stageTotal)}% (צריך 100%)`] : []),
              ...stageIssues.filter((issue) => issue.startsWith("חסר שלב")),
            ];

        // החלפת order בין שני שלבים שכנים
        const moveStage = (index: number, direction: "up" | "down") => {
          const target = direction === "up" ? index - 1 : index + 1;
          if (target < 0 || target >= stages.length) return;
          return action.run(async () => {
            await Promise.all([
              stagesApi.update(stages[index]._id, { order: target + 1 }),
              stagesApi.update(stages[target]._id, { order: index + 1 }),
            ]);
            load.reload();
          });
        };

        return (
          <>
            {readOnly && (
              <Notice>
                השלבים, המשקלים והקריטריונים נעולים לעריכה: הם ננעלים כשהמשרה מתפרסמת לספקים או
                כשהתיחור מבוטל.
              </Notice>
            )}

            <StagesProgress
              steps={progressSteps}
              warnings={progressWarnings}
              action={
                readOnly ? undefined : (
                  <Button onClick={addStage} disabled={action.isRunning}>
                    הוספת שלב
                  </Button>
                )
              }
            />

            <ErrorAlert message={action.error} />

            {/* שלבי החובה חסרים או לא תקינים: השחזור יבנה אותם בראש הרשימה */}
            {stageIssues.length > 0 && (
              <div className="stages__summary">
                <Card>
                  <Notice>
                    {`כל משרה מתחילה בשני שלבי ברירה (עובר / לא עובר): 1. תנאי סף, 2. השכלה. ${stageIssues.join("; ")}, ולכן המשרה לא תעבור לוועדה. השחזור יבנה את השלבים ואת תנאי הסף מהתפקיד שנשמר על המשרה.`}
                  </Notice>
                  <RestoreTakamButton positionId={positionId} onRestored={load.reload} />
                </Card>
              </div>
            )}

            {stages.length > 0 && (
              <div className="stages__summary">
                <Card>
                  <WeightMeter total={sumStageWeights(stages)} label="סכום משקלי השלבים" />
                  <Text>
                    המשקלים חייבים להסתכם ל-100% לפני ההגשה לוועדה ולפני הפרסום. שלבי הברירה
                    (תנאי סף והשכלה) מקבלים משקל 0.
                  </Text>
                </Card>
              </div>
            )}

            {stages.length === 0 ? (
              <Card>
                <Heading level={3}>אין עדיין שלבים במשרה הזו</Heading>
                {!readOnly && (
                  <>
                    <Text>הוסיפו שלב ראשון, או צרו את המשרה מסוג משרה שיש לו תבנית שלבים מוכנה.</Text>
                    <div className="page__actions">
                      <Button onClick={addStage}>הוספת שלב ראשון</Button>
                    </div>
                  </>
                )}
              </Card>
            ) : (
              stages.map((stage, index) => (
                <div key={stage._id} id={anchorOf(stage._id)}>
                  <StageCard
                    stage={stage}
                    criteria={criteriaByStage[stage._id] ?? []}
                    isFirst={index <= mandatoryCount}
                    isLast={index === stages.length - 1}
                    readOnly={readOnly}
                    takamIssues={stage === thresholdStage && stageIssues.length === 0 ? takamIssues : undefined}
                    onChanged={load.reload}
                    onMove={(direction) => moveStage(index, direction)}
                  />
                </div>
              ))
            )}
          </>
        );
      }}
    </LoadGate>
  );
}
