import { useEffect, useState } from "react";
import type { ChangeEvent } from "react";
import { ErrorAlert, InputField, Notice, SelectField } from "../../components/FormFields";
import { TakamRolePicker, maxAllowedRate } from "../../components/TakamRolePicker";
import { Badge, Button, Card, Field, Heading, Text } from "../../design-system/components";
import { useAction } from "../../hooks/useAction";
import { useForm } from "../../hooks/useForm";
import type { FormErrors } from "../../hooks/useForm";
import { useLoad } from "../../hooks/useLoad";
import {
  categoriesApi,
  createPositionFromMapal,
  getActiveTakamRoles,
  parseMapalFile,
} from "../../services/entities";
import type { DraftStage, MapalDraft } from "../../types/mapalImport";
import {
  DEFAULT_COST_WEIGHT_PERCENT,
  DEFAULT_MIN_QUALITY_SCORE,
  MAX_COST_WEIGHT_PERCENT,
  MIN_COST_WEIGHT_PERCENT,
  MIN_QUALITY_SCORE_CEILING,
  MIN_QUALITY_SCORE_FLOOR,
  POSITION_LEVEL_LABELS,
  WORK_LOCATION_LABELS,
} from "../../types/position";
import type { PositionLevel } from "../../types/position";
import { SUPPLIER_SITE_PREMIUM } from "../../types/takam";
import type { TakamRole } from "../../types/takam";
import { formatCurrency } from "../../utils/format";
import { num, onlyErrors, positiveError, text } from "../../utils/validation";
import { CriteriaTable } from "../stages/CriteriaTable";
import { sumStageWeights } from "../stages/stageForms";
import { WeightMeter } from "../stages/WeightMeter";
import "./MapalImportScreen.css";

type MapalImportScreenProps = {
  onCreated: (positionId: string) => void;
  onCancel: () => void;
};

interface ImportFormValues extends Record<string, string> {
  title: string;
  level: string;
  categoryId: string;
  takamRoleCode: string;
  costWeightPercent: string;
  minQualityScore: string;
  maxHourlyRate: string;
}

const EMPTY_IMPORT_FORM: ImportFormValues = {
  title: "",
  level: "",
  categoryId: "",
  takamRoleCode: "",
  costWeightPercent: String(DEFAULT_COST_WEIGHT_PERCENT),
  minQualityScore: String(DEFAULT_MIN_QUALITY_SCORE),
  maxHourlyRate: "",
};

// כמו בשרת (createPositionFromDraft): תנאי סף בשם הזה מוחלפים בתנאי הסף של התכ"ם
const TAKAM_THRESHOLD_NAME = /השכלה|ניסיון|נסיון/;
const isReplacedByTakam = (criterion: { type: string; name: string }) =>
  criterion.type === "BOOLEAN" && TAKAM_THRESHOLD_NAME.test(criterion.name);

/** הערכים מהקובץ. קוד תפקיד שכבר לא בקטלוג הפעיל לא נבחר, כי השרת היה דוחה אותו */
function draftToForm(draft: MapalDraft, roles?: TakamRole[]): ImportFormValues {
  const roleKnown = !roles || roles.some((role) => role.code === draft.takamRoleCode);
  const str = (value?: number) => (value === undefined ? "" : String(value));
  return {
    ...EMPTY_IMPORT_FORM,
    title: draft.title,
    level: draft.level ?? "",
    takamRoleCode: draft.takamRoleCode && roleKnown ? draft.takamRoleCode : "",
    costWeightPercent: str(draft.costWeightPercent ?? DEFAULT_COST_WEIGHT_PERCENT),
    minQualityScore: str(draft.minQualityScore ?? DEFAULT_MIN_QUALITY_SCORE),
    maxHourlyRate: str(draft.maxHourlyRate),
  };
}

/** שגיאה של מספר בטווח סגור, באותם טווחים של טופס המשרה (ושל השרת) */
function rangeError(value: string, label: string, min: number, max: number) {
  if (!value.trim()) return `יש להזין ${label}`;
  const parsed = Number(value);
  return Number.isNaN(parsed) || parsed < min || parsed > max
    ? `${label} חייב להיות בין ${min} ל-${max}`
    : undefined;
}

/**
 * rateCap: התעריף המירבי של התפקיד והרמה, ובאתר הספק בתוספת, לפי מקום מתן השירות
 * שבדרישת המנהל מהקובץ. כמו בשרת (assertRateWithinTakam בייבוא).
 * catalogLoaded: בלי קטלוג אין מול מה לבדוק את התפקיד, והשרת בודק אותו ביצירה.
 */
function validateImportForm(
  values: ImportFormValues,
  { role, rateCap, catalogLoaded }: { role?: TakamRole; rateCap?: number; catalogLoaded: boolean }
): FormErrors<ImportFormValues> {
  const roleUnknown = values.takamRoleCode && !role && catalogLoaded;
  const levelMissing = values.takamRoleCode && role && !role.levels.some((item) => item.level === values.level);
  return onlyErrors({
    title: values.title.trim().length < 2 ? "יש להזין כותרת למשרה" : undefined,
    takamRoleCode: roleUnknown ? "התפקיד אינו בקטלוג הפעיל. יש לבחור תפקיד אחר" : undefined,
    level: levelMissing ? "יש לבחור רמה לתפקיד" : undefined,
    costWeightPercent: rangeError(
      values.costWeightPercent,
      "משקל העלות",
      MIN_COST_WEIGHT_PERCENT,
      MAX_COST_WEIGHT_PERCENT
    ),
    minQualityScore: rangeError(
      values.minQualityScore,
      "ציון האיכות המינימלי",
      MIN_QUALITY_SCORE_FLOOR,
      MIN_QUALITY_SCORE_CEILING
    ),
    maxHourlyRate:
      positiveError(values.maxHourlyRate, "תעריף מרבי") ??
      (rateCap !== undefined && Number(values.maxHourlyRate) > rateCap
        ? `גבוה מהתעריף המירבי בתכ״ם לתפקיד ולרמה (${rateCap} ₪). חריגה מחייבת אישור מינהל הרכש (סעיף 16.3)`
        : undefined),
  });
}

export function MapalImportScreen({ onCreated, onCancel }: MapalImportScreenProps) {
  // הקטגוריה אופציונלית, ולכן כשל בטעינה שלה לא חוסם את הייבוא
  const categories = useLoad(() => categoriesApi.getAll().catch(() => []));
  // גם הקטלוג: בלעדיו אפשר לייבא, ולבחור תפקיד אחר כך בעריכת המשרה
  const roles = useLoad(() => getActiveTakamRoles());
  const parser = useAction();
  const creator = useAction();
  const form = useForm(EMPTY_IMPORT_FORM);
  const [pickedName, setPickedName] = useState<string | null>(null);
  const [draft, setDraft] = useState<MapalDraft | null>(null);
  // null = לא נגעו בתיבה, ואז ברירת המחדל נגזרת מבחירת התפקיד
  const [replaceChoice, setReplaceChoice] = useState<boolean | null>(null);

  const values = form.values;
  const role = roles.data?.find((item) => item.code === values.takamRoleCode);
  const roleLevel = role?.levels.find((item) => item.level === values.level);
  // מקום מתן השירות מדרישת המנהל שבקובץ: באתר הספק מותרת תוספת, גם בייבוא ולא רק בעריכה
  const workLocation = draft?.managerRequest?.workLocation;
  const rateCap = roleLevel ? maxAllowedRate(roleLevel, workLocation) : undefined;
  const premiumNote = workLocation === "SUPPLIER_SITE" ? ` (כולל ${SUPPLIER_SITE_PREMIUM} ₪ לאתר הספק)` : "";
  const hasManagerRequest = Object.values(draft?.managerRequest ?? {}).some(
    (value) => value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0)
  );
  const hasRole = Boolean(values.takamRoleCode);
  const replaceThresholds = hasRole && (replaceChoice ?? true);

  // הקובץ יכול להגיע לפני שהקטלוג נטען, ואז draftToForm לא ידע אם התפקיד שזוהה פעיל.
  // לכן מנקים קוד שאינו בקטלוג גם כשהקטלוג מגיע אחרי הניתוח, כמו שהיה קורה אילו נטען קודם
  useEffect(() => {
    if (!roles.data || !values.takamRoleCode) return;
    if (!roles.data.some((item) => item.code === values.takamRoleCode)) form.set("takamRoleCode", "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roles.data, draft]);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // מאפשר לבחור שוב את אותו קובץ אחרי תיקון
    if (!file) return;

    setDraft(null);
    setPickedName(file.name);
    await parser.run(async () => {
      const parsed = await parseMapalFile(file);
      form.reset(draftToForm(parsed, roles.data));
      setReplaceChoice(null);
      setDraft(parsed);
    });
  };

  const reset = () => {
    setDraft(null);
    parser.setError(null);
    creator.setError(null);
  };

  const handleCreate = () => {
    if (!draft) return;
    const catalogLoaded = Boolean(roles.data);
    if (!form.validate((current) => validateImportForm(current, { role, rateCap, catalogLoaded }))) return;

    creator.run(async () => {
      const created = await createPositionFromMapal({
        title: values.title.trim(),
        categoryId: text(values.categoryId),
        level: text(values.level) as PositionLevel | undefined,
        stages: draft.stages,
        takamRoleCode: text(values.takamRoleCode),
        replaceThresholdsWithTakam: replaceThresholds,
        costWeightPercent: num(values.costWeightPercent),
        minQualityScore: num(values.minQualityScore),
        maxHourlyRate: num(values.maxHourlyRate),
        // לא נערכים כאן: עוברים כמו שזוהו, ומתקנים בעריכת המשרה
        monthlyHours: draft.monthlyHours,
        durationMonths: draft.durationMonths,
        description: draft.description,
        // חלקית: המשרה נוצרת כטיוטה, ומה שחסר בדרישה משלימים בעריכה
        managerRequest: draft.managerRequest,
      });
      onCreated(created._id);
    });
  };

  const detectedRoleMissing =
    draft?.takamRoleCode && roles.data && !roles.data.some((item) => item.code === draft.takamRoleCode);

  return (
    <div className="page">
      <header className="page__header">
        <div>
          <Heading level={1}>ייבוא מפ״ל מקובץ</Heading>
          <Text>
            מעלים קובץ Excel של מפ״ל, ובונים ממנו משרה עם שלבים וקריטריונים. קודם מוצגת תצוגה
            מקדימה, ושום דבר לא נוצר עד שמאשרים.
          </Text>
        </div>
        <Button variant="secondary" onClick={onCancel}>
          חזרה למשרות
        </Button>
      </header>

      <ErrorAlert message={parser.error ?? creator.error} />

      {!draft ? (
        <Card>
          <Heading level={3}>בחירת קובץ</Heading>
          <Field
            label="קובץ מפ״ל (xlsx)"
            hint="אפשר להעלות קובץ מקורי של המשרד, או קובץ שיוצא ממערכת הגיוס. קבצי xls ישנים צריך לשמור מחדש כ-xlsx."
          >
            <input
              className="rf-input"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleFile}
              disabled={parser.isRunning}
            />
          </Field>
          {parser.isRunning && <Text>מנתח את {pickedName}...</Text>}
        </Card>
      ) : (
        <>
          <div className="import__block">
            <Card>
              <div className="import__file">
                <Heading level={3}>{pickedName}</Heading>
                <Badge tone={draft.format === "recruitment" ? "published" : "pending"}>
                  {draft.format === "recruitment" ? "קובץ שיוצא מהמערכת" : "קובץ מקורי של המשרד"}
                </Badge>
              </div>

              {draft.warnings.length > 0 && (
                <div className="import__warnings" role="note">
                  <strong>כדאי לשים לב ({draft.warnings.length}):</strong>
                  <ul>
                    {draft.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="import__grid">
                <InputField form={form} name="title" label="כותרת המשרה *" />
                <SelectField
                  form={form}
                  name="categoryId"
                  label="סוג משרה"
                  hint="לא חובה. סוג המשרה לא מעתיק תבנית, כי המבנה בא מהקובץ."
                  placeholder="ללא סוג משרה"
                  options={(categories.data ?? []).map((category) => ({
                    value: category._id,
                    label: category.name,
                  }))}
                />
              </div>
            </Card>
          </div>

          <div className="import__block">
            <Card>
              <Heading level={3}>התפקיד לפי הוראת התכ״ם</Heading>
              <p className="import__lead">
                {draft.takamRoleCode && !detectedRoleMissing
                  ? "התפקיד זוהה מהקובץ. כדאי לוודא שזה התפקיד והרמה הנכונים."
                  : "בחרו את התפקיד והרמה מהקטלוג. מהם נגזרים תנאי הסף והתעריף המירבי."}
              </p>
              {detectedRoleMissing && (
                <Notice>{`הקובץ מציין תפקיד ${draft.takamRoleCode}, שאינו בקטלוג הפעיל. יש לבחור תפקיד אחר.`}</Notice>
              )}

              {roles.error ? (
                <Notice>
                  {`לא הצלחנו לטעון את קטלוג התכ״ם (${roles.error}). אפשר לייבא בלי תפקיד ולבחור אותו אחר כך בעריכת המשרה.`}
                </Notice>
              ) : roles.isLoading ? (
                <Text>טוען את קטלוג התכ״ם...</Text>
              ) : (
                <TakamRolePicker
                  roles={roles.data ?? []}
                  roleCode={values.takamRoleCode}
                  level={values.level}
                  disabled={creator.isRunning}
                  errors={{ roleCode: form.errors.takamRoleCode, level: form.errors.level }}
                  onChange={(next) => {
                    form.set("takamRoleCode", next.roleCode);
                    form.set("level", next.level);
                  }}
                />
              )}

              {/* בלי תפקיד הרמה מהקובץ לא מוצגת בבורר, ולכן מציינים שהיא תישמר */}
              {!hasRole && values.level && (
                <p className="import__lead">
                  {`הרמה שזוהתה בקובץ (${POSITION_LEVEL_LABELS[values.level as PositionLevel] ?? values.level}) תישמר על המשרה גם בלי תפקיד.`}
                </p>
              )}

              <label className={`import__check ${hasRole ? "" : "import__check--disabled"}`}>
                <input
                  type="checkbox"
                  checked={replaceThresholds}
                  disabled={!hasRole || creator.isRunning}
                  onChange={(event) => setReplaceChoice(event.target.checked)}
                />
                <span>
                  להחליף את תנאי הסף של השכלה וניסיון מהקובץ בתנאי הסף של התכ״ם
                  <span className="import__check-hint">
                    {hasRole
                      ? "מומלץ: תנאי הסף נקבעים רק מהקטלוג (סעיף 5.6.5), ותנאי סף אחר דורש אישור מינהל הרכש."
                      : "זמין אחרי שבוחרים תפקיד ורמה."}
                  </span>
                </span>
              </label>
            </Card>
          </div>

          <div className="import__block">
            <Card>
              <Heading level={3}>שקלול ותעריף</Heading>
              <div className="import__grid import__grid--3">
                <InputField
                  form={form}
                  name="costWeightPercent"
                  label="משקל העלות (%) *"
                  hint={`משקל האיכות = 100 פחות העלות, לכל היותר 80% (סעיף 5.6.11)`}
                  type="number"
                  min={MIN_COST_WEIGHT_PERCENT}
                  max={MAX_COST_WEIGHT_PERCENT}
                />
                <InputField
                  form={form}
                  name="minQualityScore"
                  label="ציון איכות מינימלי *"
                  hint={`בין ${MIN_QUALITY_SCORE_FLOOR} ל-${MIN_QUALITY_SCORE_CEILING} (סעיף 5.6.12)`}
                  type="number"
                  min={MIN_QUALITY_SCORE_FLOOR}
                  max={MIN_QUALITY_SCORE_CEILING}
                />
                <InputField
                  form={form}
                  name="maxHourlyRate"
                  label="תעריף שעתי מרבי (₪)"
                  hint={
                    rateCap !== undefined
                      ? `עד ${formatCurrency(rateCap)} לפי התכ״ם${premiumNote}. ריק = התעריף המירבי`
                      : "ריק = התעריף המירבי של התפקיד והרמה"
                  }
                  type="number"
                  min="1"
                />
              </div>

              {(draft.monthlyHours !== undefined ||
                draft.durationMonths !== undefined ||
                workLocation ||
                draft.description) && (
                <dl className="import__detected">
                  {draft.monthlyHours !== undefined && (
                    <div>
                      <dt>היקף שעות חודשי</dt>
                      <dd>{`${draft.monthlyHours} שעות`}</dd>
                    </div>
                  )}
                  {draft.durationMonths !== undefined && (
                    <div>
                      <dt>משך התקשרות</dt>
                      <dd>{`${draft.durationMonths} חודשים`}</dd>
                    </div>
                  )}
                  {workLocation && (
                    <div>
                      <dt>מקום מתן השירות</dt>
                      <dd>{WORK_LOCATION_LABELS[workLocation] ?? workLocation}</dd>
                    </div>
                  )}
                  {draft.description && (
                    <div className="import__detected-wide">
                      <dt>תיאור התפקיד</dt>
                      <dd>{draft.description}</dd>
                    </div>
                  )}
                </dl>
              )}
            </Card>
          </div>

          <div className="import__block">
            <Card>
              <WeightMeter total={sumStageWeights(draft.stages)} label="סכום משקלי השלבים" />
            </Card>
          </div>

          {draft.stages.map((stage) => (
            <StagePreview key={stage.order} stage={stage} replaceThresholds={replaceThresholds} />
          ))}

          <div className="page__actions">
            <Button onClick={handleCreate} disabled={creator.isRunning}>
              {creator.isRunning ? "יוצר..." : "יצירת המשרה"}
            </Button>
            <Button variant="secondary" onClick={reset} disabled={creator.isRunning}>
              בחירת קובץ אחר
            </Button>
            <Button variant="secondary" onClick={onCancel} disabled={creator.isRunning}>
              ביטול
            </Button>
          </div>
          <p className="import__footnote">
            המשרה תיווצר כטיוטה, ואחרי היצירה תיפתח עריכת המשרה עם השלבים והקריטריונים שיובאו.{" "}
            {hasManagerRequest
              ? "דרישת המנהל שבקובץ תישמר על המשרה כמו שהיא. את מה שחסר בה משלימים בעריכת המשרה, ובלי דרישה שלמה אי אפשר להגיש את המשרה לוועדה."
              : "בקובץ אין דרישת מנהל: משלימים אותה בעריכה, ובלעדיה אי אפשר להגיש את המשרה לוועדה."}
          </p>
        </>
      )}
    </div>
  );
}

/** שלב בתצוגה המקדימה. מה שיוחלף בתנאי התכ"ם מוצג בנפרד, כדי שיהיה ברור מה ייכנס למשרה */
function StagePreview({ stage, replaceThresholds }: { stage: DraftStage; replaceThresholds: boolean }) {
  const replaced = replaceThresholds ? stage.criteria.filter(isReplacedByTakam) : [];
  const kept = replaced.length > 0 ? stage.criteria.filter((item) => !isReplacedByTakam(item)) : stage.criteria;

  return (
    <div className="import__block">
      <Card>
        <div className="import__file">
          <Heading level={3}>
            {stage.order}. {stage.name}
          </Heading>
          <Badge tone={stage.weightPercent > 0 ? "published" : "draft"}>משקל {stage.weightPercent}%</Badge>
          <Badge tone="draft">{kept.length} קריטריונים</Badge>
        </div>
        {replaced.length > 0 && (
          <p className="import__replaced">
            {`יוחלפו בתנאי הסף של התכ״ם: ${replaced.map((item) => item.name).join(", ")}`}
          </p>
        )}
        {kept.length > 0 ? (
          <CriteriaTable criteria={kept} />
        ) : (
          <Text>כל הקריטריונים בשלב הזה יוחלפו בתנאי הסף של התכ״ם.</Text>
        )}
      </Card>
    </div>
  );
}
