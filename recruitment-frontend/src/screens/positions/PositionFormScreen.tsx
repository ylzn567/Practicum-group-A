import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { ErrorAlert, InputField, Notice, SelectField, TextAreaField, toOptions } from "../../components/FormFields";
import { LoadGate } from "../../components/LoadGate";
import {
  TakamRolePicker,
  TakamRoleSummary,
  maxAllowedRate,
  snapshotFromRole,
} from "../../components/TakamRolePicker";
import { Button, Card, Heading, Text } from "../../design-system/components";
import { useAction } from "../../hooks/useAction";
import { useForm } from "../../hooks/useForm";
import { useLoad } from "../../hooks/useLoad";
import { categoriesApi, getActiveTakamRoles, positionsApi, savePosition } from "../../services/entities";
import type { JobCategory } from "../../types/jobCategory";
import {
  DEFAULT_COST_WEIGHT_PERCENT,
  DEFAULT_MIN_QUALITY_SCORE,
  MAX_COST_WEIGHT_PERCENT,
  MIN_COST_WEIGHT_PERCENT,
  MIN_QUALITY_SCORE_CEILING,
  MIN_QUALITY_SCORE_FLOOR,
  POSITION_LEVEL_LABELS,
  POSITION_STATUS_LABELS,
  WORK_LOCATION_LABELS,
} from "../../types/position";
import type {
  ManagerRequest,
  Position,
  PositionInput,
  PositionLevel,
  WorkLocation,
} from "../../types/position";
import { SUPPLIER_SITE_PREMIUM } from "../../types/takam";
import type { TakamRole, TakamRoleSnapshot } from "../../types/takam";
import {
  MANAGER_REQUEST_LABELS,
  describeMissing,
  isManagerRequestEmpty,
  managerRequestToForm,
  managerRequestToPayload,
  missingManagerRequestFields,
  newManagerRequestForm,
  thresholdLikeLines,
  validateManagerRequestForm,
} from "./managerRequest";
import type { ManagerRequestFormValues } from "./managerRequest";
import {
  MAX_MONTHLY_HOURS,
  NEW_POSITION_FORM,
  derivedCodes,
  positionToForm,
  positionToPayload,
  takamTitle,
  todayInputValue,
  validatePositionForm,
} from "./positionForm";
import type { PositionFormValues } from "./positionForm";
import { isContentLocked, isFieldLocked, isFinalStatus } from "./positionWorkflow";
import type { LockableField } from "./positionWorkflow";
import { StagesEditor } from "../stages/StagesEditor";
import "./PositionFormScreen.css";

type PositionFormScreenProps = {
  /** undefined = יצירת משרה חדשה */
  positionId?: string;
  onSaved: (positionId: string) => void;
  onCancel: () => void;
};

export function PositionFormScreen({ positionId, ...rest }: PositionFormScreenProps) {
  const load = useLoad(async () => {
    const [categories, roles, position] = await Promise.all([
      categoriesApi.getAll(),
      getActiveTakamRoles(),
      positionId ? positionsApi.getById(positionId) : null,
    ]);
    // משרה חדשה תמיד נוצרת כטיוטה, ומתחילה מברירות המחדל של שעות, משך התקשרות ושקלול
    return {
      categories,
      roles,
      position: position ?? undefined,
      initial: position ? positionToForm(position) : NEW_POSITION_FORM,
      initialRequest: position ? managerRequestToForm(position.managerRequest) : newManagerRequestForm(),
    };
  }, [positionId]);

  return (
    <LoadGate
      load={load}
      loadingText="טוען את פרטי המשרה..."
      errorTitle="לא הצלחנו לטעון את המשרה"
      action={{ label: "חזרה לרשימה", onClick: rest.onCancel }}
    >
      {(data) => <PositionForm positionId={positionId} {...data} {...rest} />}
    </LoadGate>
  );
}

// נפרד מהטעינה, כדי שהטופס יתחיל מהנתונים שנטענו בלי סנכרון מתוך effect
function PositionForm({
  positionId,
  categories,
  roles,
  position,
  initial,
  initialRequest,
  onSaved,
  onCancel,
}: PositionFormScreenProps & {
  categories: JobCategory[];
  roles: TakamRole[];
  position?: Position;
  initial: PositionFormValues;
  initialRequest: ManagerRequestFormValues;
}) {
  const form = useForm(initial);
  const requestForm = useForm(initialRequest);
  const action = useAction();
  const formRef = useRef<HTMLFormElement>(null);
  const isEdit = Boolean(positionId);
  const status = position?.status ?? "DRAFT";
  // השרת אוכף את אותה נעילה. כאן היא רק מונעת מלכתחילה שינוי שיידחה
  const locked = (field: LockableField) => isFieldLocked(status, field);
  const isReadOnly = isFinalStatus(status);
  const contentLocked = isContentLocked(status);

  // ===== התפקיד מהתכ"ם =====
  const { values } = form;
  const stored = position?.takamRole;
  const catalogRole = roles.find((role) => role.code === values.takamRoleCode);
  // מבקשים מהשרת לבנות עותק חדש רק כשמשנים תפקיד או רמה, או כשמבקשים במפורש לעבור לנוסח הנוכחי
  const [refreshStored, setRefreshStored] = useState(false);
  const roleChanged =
    !isEdit || values.takamRoleCode !== initial.takamRoleCode || values.level !== initial.level;
  const keepsStored = Boolean(stored) && !roleChanged && !refreshStored;
  const snapshot: TakamRoleSnapshot | null =
    keepsStored && stored
      ? stored
      : catalogRole && values.level
        ? snapshotFromRole(catalogRole, values.level as PositionLevel)
        : null;
  // הקטלוג השתנה מאז שהמשרה נשמרה (מהדורה חדשה), או שהתפקיד הוצא ממנו
  const catalogVersion = stored && catalogRole ? snapshotFromRole(catalogRole, stored.level) : null;
  const storedIsOutdated =
    keepsStored && Boolean(stored) && (!catalogVersion || catalogVersion.edition !== stored?.edition);
  const sendTakamRole = Boolean(values.takamRoleCode) && !keepsStored && !locked("takamRoleCode");
  const isLegacyWithoutRole = isEdit && !stored && !values.takamRoleCode;

  // מה שמילאנו אוטומטית מהתפקיד הקודם: נחליף אותו כשמחליפים תפקיד, אבל לא ערך שהמשתמש הקליד
  const autoFilled = useRef({
    title: stored ? takamTitle(stored.name, POSITION_LEVEL_LABELS[stored.level]) : "",
    maxHourlyRate: stored ? String(stored.maxHourlyRate) : "",
  });

  // כותרת ותעריף שמולאו מהעותק הקודם מתחלפים לאלה של העותק החדש. ערך שהמשתמש הקליד נשאר
  const applyAutoFill = (nextSnapshot: TakamRoleSnapshot) => {
    const title = takamTitle(nextSnapshot.name, POSITION_LEVEL_LABELS[nextSnapshot.level]);
    if (!locked("title") && (!values.title.trim() || values.title === autoFilled.current.title)) {
      form.set("title", title);
      autoFilled.current.title = title;
    }
    const rate = String(nextSnapshot.maxHourlyRate);
    const currentRate = values.maxHourlyRate.trim();
    if (!locked("maxHourlyRate") && (!currentRate || currentRate === autoFilled.current.maxHourlyRate)) {
      form.set("maxHourlyRate", rate);
      autoFilled.current.maxHourlyRate = rate;
    }
  };

  const handleRoleChange = (next: { roleCode: string; level: string }) => {
    form.set("takamRoleCode", next.roleCode);
    form.set("level", next.level);
    const nextRole = roles.find((role) => role.code === next.roleCode);
    if (!nextRole) {
      // משרה ישנה בלי תפקיד: ביטול של בחירה זמנית מחזיר את הקודים והרמה שהוזנו בה ידנית,
      // אחרת השמירה הייתה כותבת לה את הקודים של התפקיד שבוטל
      if (isEdit && !stored && !next.roleCode) {
        form.set("clusterCode", initial.clusterCode);
        form.set("roleCode", initial.roleCode);
        form.set("level", initial.level);
        const { title: filledTitle, maxHourlyRate: filledRate } = autoFilled.current;
        if (!locked("maxHourlyRate") && filledRate && values.maxHourlyRate.trim() === filledRate) {
          form.set("maxHourlyRate", initial.maxHourlyRate);
        }
        if (!locked("title") && filledTitle && values.title === filledTitle) {
          form.set("title", initial.title);
        }
        // הערכים שהוחזרו הם של המשרה, לא של תפקיד: בחירה הבאה לא תדרוס אותם
        autoFilled.current = { title: "", maxHourlyRate: "" };
      }
      return;
    }
    const codes = derivedCodes(nextRole);
    form.set("clusterCode", codes.clusterCode);
    form.set("roleCode", codes.roleCode);

    const nextSnapshot = next.level ? snapshotFromRole(nextRole, next.level as PositionLevel) : null;
    if (nextSnapshot) applyAutoFill(nextSnapshot);
  };

  // מעבר לנוסח הנוכחי: מעכשיו הבדיקות (תעריף, דרישת המנהל) הן מול הנוסח הנוכחי, כמו בשרת אחרי הבנייה מחדש
  const handleRefreshStored = () => {
    setRefreshStored(true);
    if (catalogVersion) applyAutoFill(catalogVersion);
  };

  // ===== תעריף ושקלול =====
  const workLocation = requestForm.values.workLocation as WorkLocation | "";
  const rateCap = snapshot ? maxAllowedRate(snapshot, workLocation) : undefined;
  const premiumNote = workLocation === "SUPPLIER_SITE" ? ` (כולל ${SUPPLIER_SITE_PREMIUM} ₪ לאתר הספק)` : "";
  const costWeight = Number(values.costWeightPercent.trim() || DEFAULT_COST_WEIGHT_PERCENT);
  const costIsValid = costWeight >= MIN_COST_WEIGHT_PERCENT && costWeight <= MAX_COST_WEIGHT_PERCENT;
  const qualityWeight = 100 - costWeight;

  // ===== דרישת המנהל =====
  const requestLocked = locked("managerRequest");
  const procurementRequired = Boolean(snapshot?.requiresProcurementApproval);
  const requestPayload = managerRequestToPayload(requestForm.values, snapshot ?? undefined);
  const missingRequest = missingManagerRequestFields(requestPayload, snapshot ?? undefined);
  const suspiciousLines = thresholdLikeLines(requestForm.values.qualityRequirements);
  const requestLabel = (field: keyof ManagerRequest, required = false) =>
    `${MANAGER_REQUEST_LABELS[field]}${required ? " *" : ""}`;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // שני הטפסים נבדקים תמיד, כדי שכל השגיאות יוצגו בבת אחת
    const positionOk = form.validate((current) =>
      validatePositionForm(current, {
        initial: isEdit ? initial : undefined,
        requireRole: !isEdit || Boolean(initial.takamRoleCode),
        rateCap: locked("maxHourlyRate") ? undefined : rateCap,
      })
    );
    const requestOk =
      requestLocked ||
      requestForm.validate((current) =>
        // בעריכה מותר להשאיר דרישה ריקה (משרה ישנה), אבל דרישה שהתחילו למלא נשמרת רק שלמה, כמו בשרת
        validateManagerRequestForm(current, {
          requireComplete: !isEdit || !isManagerRequestEmpty(requestPayload),
          takamRole: snapshot ?? undefined,
        })
      );
    if (!positionOk || !requestOk) {
      // הטופס ארוך: מגלגלים לשגיאה הראשונה אחרי שהיא מוצגת
      setTimeout(() =>
        formRef.current?.querySelector(".form-invalid")?.scrollIntoView({ behavior: "smooth", block: "center" })
      );
      return;
    }

    // אחרי הפרסום דרישת המנהל נעולה, ולכן לא נשלחת בכלל
    const payload: PositionInput = {
      ...positionToPayload(form.values, { sendTakamRole, refreshTakamRole: refreshStored }),
      ...(!requestLocked && !isManagerRequestEmpty(requestPayload) && { managerRequest: requestPayload }),
    };
    action.run(async () => {
      const saved = await savePosition(positionId, payload);
      onSaved(saved._id);
    });
  };

  return (
    <div className="page">
      <header className="page__header">
        <div>
          <Heading level={1}>{isEdit ? "עריכת משרה" : "משרה חדשה"}</Heading>
          <Text>
            {isEdit
              ? "פרטי המשרה נשמרים בכפתור למטה. השלבים והקריטריונים שמתחתם נשמרים כל אחד בנפרד."
              : "קודם דרישת המנהל והתפקיד מהתכ״ם, ואז פרטי המשרה. סוג המשרה קובע אילו שלבים וקריטריונים יועתקו."}
          </Text>
        </div>
      </header>

      <form ref={formRef} className="position-form" onSubmit={handleSubmit} noValidate>
        {contentLocked && (
          <Notice>
            {isReadOnly
              ? `המשרה בסטטוס "${POSITION_STATUS_LABELS[status]}", ולכן אי אפשר לערוך אותה.`
              : `המשרה בסטטוס "${POSITION_STATUS_LABELS[status]}": הספקים מגישים לפי הנתונים, ולכן אפשר לעדכן רק את התיאור ואת מועד ההגשה. לתיקון מהותי יש לבטל את התיחור ולפתוח משרה חדשה.`}
          </Notice>
        )}

        {/* ===== 1. דרישת המנהל ===== */}
        <Card>
          <fieldset className="form-fieldset" disabled={requestLocked}>
            <div className="position-form__section-head">
              <Heading level={3}>דרישת המנהל</Heading>
              <Text>
                המידע מגיע מהמנהל המבקש, ונדרש לפני פתיחת המשרה. דרישות נוספות של המנהל הן תנאי איכות
                בלבד (סעיף 5.6.5)
              </Text>
            </div>

            {isEdit && !requestLocked && missingRequest.length > 0 && (
              <Notice>
                {`חסר בדרישת המנהל: ${describeMissing(missingRequest)}. אפשר לשמור, אבל המשרה לא תעבור לוועדה עד שהדרישה תושלם.`}
              </Notice>
            )}

            <div className="position-form__grid">
              <InputField form={requestForm} name="managerName" label={requestLabel("managerName", true)} />
              <InputField form={requestForm} name="managerTitle" label={requestLabel("managerTitle")} />
              <InputField
                form={requestForm}
                name="requestingUnit"
                label={requestLabel("requestingUnit", true)}
                placeholder="לדוגמה: אגף מערכות מידע"
              />
              <InputField form={requestForm} name="requestDate" label={requestLabel("requestDate", true)} type="date" />
              <InputField
                form={requestForm}
                name="numberOfProviders"
                label={requestLabel("numberOfProviders", true)}
                type="number"
                min="1"
                step="1"
              />
              <SelectField
                form={requestForm}
                name="workLocation"
                label={requestLabel("workLocation", true)}
                placeholder="בחרו מקום"
                options={toOptions(WORK_LOCATION_LABELS)}
                hint={
                  workLocation === "SUPPLIER_SITE"
                    ? `באתר הספק: תוספת של ${SUPPLIER_SITE_PREMIUM} ₪ לשעה מעל התעריף המירבי`
                    : undefined
                }
              />
              <InputField
                form={requestForm}
                name="desiredStartDate"
                label={requestLabel("desiredStartDate")}
                type="date"
              />
            </div>

            <TextAreaField
              form={requestForm}
              name="needJustification"
              label={requestLabel("needJustification", true)}
              placeholder="למה נדרש נותן השירות, ומה יקרה בלעדיו"
            />
            <TextAreaField
              form={requestForm}
              name="specificTasks"
              label={requestLabel("specificTasks")}
              placeholder="המשימות שנותן השירות יבצע ביחידה"
            />
            <TextAreaField
              form={requestForm}
              name="technologicalEnvironment"
              label={requestLabel("technologicalEnvironment")}
              hint="הספק צריך אותה כדי להתאים מועמד ולתמחר"
              placeholder="שפות, מערכות, תשתיות וכלים"
            />

            <div className="position-form__grid position-form__grid--3">
              <InputField
                form={requestForm}
                name="availabilityRequirements"
                label={requestLabel("availabilityRequirements")}
              />
              <InputField
                form={requestForm}
                name="mobilityRequirements"
                label={requestLabel("mobilityRequirements")}
              />
              <InputField
                form={requestForm}
                name="securityRequirements"
                label={requestLabel("securityRequirements")}
              />
            </div>

            <TextAreaField
              form={requestForm}
              name="qualityRequirements"
              label={requestLabel("qualityRequirements")}
              hint="דרישה בכל שורה. בשלבים הן מוגדרות כקריטריונים מנוקדים עם משקל, ולא כתנאי סף"
              placeholder={"ניסיון בפרויקטים ממשלתיים\nהיכרות עם מערכות SAP"}
            />
            {suspiciousLines.length > 0 && (
              <p className="position-form__warning" role="status">
                {`נראה כמו תנאי סף: "${suspiciousLines.join('", "')}". המנהל לא רשאי להוסיף תנאי סף מעבר לתכ״ם בלי אישור מינהל הרכש (סעיף 5.6.5). אפשר לנסח כתנאי איכות שמקבל ניקוד.`}
              </p>
            )}

            {procurementRequired && (
              <InputField
                form={requestForm}
                name="procurementApprovalRef"
                label={requestLabel("procurementApprovalRef", true)}
                hint="תפקיד מיוחד: נדרש אישור מקדים של מינהל הרכש (סעיף 5.6.16)"
              />
            )}
          </fieldset>
        </Card>

        {/* ===== 2. התפקיד לפי התכ"ם ===== */}
        <Card>
          <div className="position-form__section-head">
            <Heading level={3}>התפקיד לפי הוראת התכ״ם</Heading>
            <Text>
              {isEdit
                ? "שינוי התפקיד או הרמה מחליף את תנאי הסף של הניסיון (שלב 1, תנאי סף) ושל ההשכלה (שלב 2, השכלה), גם עותקים שנערכו באותו שם. תנאי סף אחרים שהוזנו ידנית נשארים."
                : "המשרה תיפתח אוטומטית בשני שלבי ברירה (עובר / לא עובר) שנבנים מהתפקיד: 1. תנאי סף (ניסיון), 2. השכלה. התעריף המירבי נלקח מנספח יג."}
            </Text>
          </div>

          {roles.length === 0 && (
            <Notice>
              אין תפקידים פעילים בקטלוג התכ״ם, ולכן אי אפשר לבחור תפקיד. אפשר לטעון את הקטלוג במסך
              "קטלוג תכ״ם".
            </Notice>
          )}
          <TakamRolePicker
            roles={roles}
            roleCode={values.takamRoleCode}
            level={values.level}
            onChange={handleRoleChange}
            disabled={locked("takamRoleCode")}
            errors={{ roleCode: form.errors.takamRoleCode, level: form.errors.level }}
          />

          {storedIsOutdated && stored && (
            <div className="position-form__stored">
              <Notice>
                {catalogVersion
                  ? `במשרה נשמר התפקיד כפי שהיה במהדורה ${stored.edition} של הקטלוג, והקטלוג כעת במהדורה ${catalogVersion.edition}. המשרה לא משתנה מעצמה כשהקטלוג מתעדכן.`
                  : `התפקיד ${stored.code} ברמה הזו כבר לא בקטלוג הפעיל. המשרה שומרת את הנוסח שנבחר בזמנו.`}
              </Notice>
              <TakamRoleSummary snapshot={stored} />
              {catalogVersion && !locked("takamRoleCode") && (
                <Button type="button" variant="secondary" onClick={handleRefreshStored}>
                  מעבר לנוסח הנוכחי בשמירה
                </Button>
              )}
            </div>
          )}
          {refreshStored && !roleChanged && (
            <Notice>
              {`בשמירה התפקיד ותנאי הסף שלו יתעדכנו לנוסח הנוכחי בקטלוג${rateCap !== undefined ? `, והתעריף ייבדק מול התעריף המירבי בו (${rateCap} ₪${premiumNote})` : ""}.`}
            </Notice>
          )}

          {values.takamRoleCode && (
            <dl className="position-form__derived">
              <div>
                <dt>קוד אשכול</dt>
                <dd dir="ltr">{values.clusterCode || "—"}</dd>
              </div>
              <div>
                <dt>קוד תפקיד</dt>
                <dd dir="ltr">{values.roleCode || "—"}</dd>
              </div>
            </dl>
          )}

          {isLegacyWithoutRole && (
            <>
              <Notice>
                משרה שנפתחה לפני קטלוג התכ״ם: אפשר לבחור לה תפקיד למעלה, או להשאיר את הקודים הידניים. בלי
                תפקיד מהקטלוג היא לא תעבור לוועדה.
              </Notice>
              <div className="position-form__grid position-form__grid--3">
                <InputField
                  form={form}
                  name="clusterCode"
                  label="קוד אשכול"
                  dir="ltr"
                  disabled={locked("clusterCode")}
                />
                <InputField form={form} name="roleCode" label="קוד תפקיד" dir="ltr" disabled={locked("roleCode")} />
                <SelectField
                  form={form}
                  name="level"
                  label="רמה"
                  placeholder="ללא רמה"
                  options={toOptions(POSITION_LEVEL_LABELS)}
                  disabled={locked("level")}
                />
              </div>
            </>
          )}
        </Card>

        {/* ===== 3. פרטי המשרה ===== */}
        <Card>
          <div className="position-form__section-head">
            <Heading level={3}>פרטי המשרה</Heading>
          </div>

          <InputField
            form={form}
            name="title"
            label="כותרת המשרה *"
            placeholder="לדוגמה: מהנדס/ת DevOps בכיר/ה"
            hint="מתמלאת מהתפקיד והרמה אם לא הוזנה"
            disabled={locked("title")}
          />
          <SelectField
            form={form}
            name="categoryId"
            label={isEdit ? "סוג משרה" : "סוג משרה *"}
            hint={isEdit ? "שינוי סוג המשרה לא משנה את השלבים הקיימים" : "קובע את תבנית השלבים והקריטריונים"}
            placeholder={isEdit ? "ללא סוג משרה" : "בחרו סוג משרה"}
            options={categories.map((category) => ({ value: category._id, label: category.name }))}
            disabled={locked("categoryId")}
          />

          <div className="position-form__grid">
            <InputField
              form={form}
              name="monthlyHours"
              label="היקף שעות חודשי"
              hint={`עד ${MAX_MONTHLY_HOURS} שעות חודשיות`}
              type="number"
              min="1"
              max={MAX_MONTHLY_HOURS}
              disabled={locked("monthlyHours")}
            />
            <InputField
              form={form}
              name="maxHourlyRate"
              label="תעריף שעתי מרבי (₪)"
              hint={rateCap !== undefined ? `עד ${rateCap} ₪ לפי התכ״ם${premiumNote}` : undefined}
              type="number"
              min="1"
              max={rateCap}
              disabled={locked("maxHourlyRate")}
            />
            <InputField
              form={form}
              name="durationMonths"
              label="משך ההתקשרות (חודשים)"
              type="number"
              min="1"
              step="1"
              disabled={locked("durationMonths")}
            />
            <InputField
              form={form}
              name="submissionDeadline"
              label="מועד אחרון להגשה"
              type="date"
              min={todayInputValue()}
              disabled={locked("submissionDeadline")}
            />
          </div>

          <TextAreaField
            form={form}
            name="description"
            label="תיאור התפקיד"
            placeholder="תיאור התפקיד, תחומי האחריות והממשקים..."
            disabled={locked("description")}
          />
        </Card>

        {/* ===== 4. שקלול איכות ומחיר ===== */}
        <Card>
          <div className="position-form__section-head">
            <Heading level={3}>שקלול איכות ומחיר</Heading>
            <Text>
              הציון הסופי = ציון האיכות × משקל האיכות + ציון המחיר × משקל העלות. ציון המחיר הוא אחוז ההנחה
              מהתעריף המרבי.
            </Text>
          </div>

          <div className="position-form__grid">
            <InputField
              form={form}
              name="costWeightPercent"
              label={isEdit ? "משקל העלות (%)" : "משקל העלות (%) *"}
              hint="משקל האיכות = 100 פחות העלות, לכל היותר 80% (סעיף 5.6.11)"
              placeholder={String(DEFAULT_COST_WEIGHT_PERCENT)}
              type="number"
              min={MIN_COST_WEIGHT_PERCENT}
              max={MAX_COST_WEIGHT_PERCENT}
              disabled={locked("costWeightPercent")}
            />
            <InputField
              form={form}
              name="minQualityScore"
              label={isEdit ? "ציון איכות מינימלי" : "ציון איכות מינימלי *"}
              hint={`בין ${MIN_QUALITY_SCORE_FLOOR} ל-${MIN_QUALITY_SCORE_CEILING}. הצעה מתחתיו לא עוברת לשקלול המחיר (סעיף 5.6.12)`}
              placeholder={String(DEFAULT_MIN_QUALITY_SCORE)}
              type="number"
              min={MIN_QUALITY_SCORE_FLOOR}
              max={MIN_QUALITY_SCORE_CEILING}
              disabled={locked("minQualityScore")}
            />
          </div>

          {costIsValid ? (
            <div className="weight-split" aria-label={`איכות ${qualityWeight}%, עלות ${costWeight}%`}>
              <div className="weight-split__bar" aria-hidden="true">
                <span className="weight-split__quality" style={{ width: `${qualityWeight}%` }} />
                <span className="weight-split__cost" style={{ width: `${costWeight}%` }} />
              </div>
              <div className="weight-split__legend">
                <span>
                  <i className="weight-split__swatch weight-split__swatch--quality" />
                  {`איכות ${qualityWeight}%`}
                </span>
                <span>
                  <i className="weight-split__swatch weight-split__swatch--cost" />
                  {`עלות ${costWeight}%`}
                </span>
              </div>
            </div>
          ) : (
            <p className="position-form__muted">
              {`משקל העלות צריך להיות בין ${MIN_COST_WEIGHT_PERCENT} ל-${MAX_COST_WEIGHT_PERCENT}`}
            </p>
          )}
        </Card>

        <ErrorAlert message={action.error} />
        <div className="page__actions">
          {!isReadOnly && (
            <Button type="submit" disabled={action.isRunning}>
              {action.isRunning ? "שומר..." : isEdit ? "שמירת שינויים" : "יצירת משרה"}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onCancel}>
            {isReadOnly ? "חזרה" : "ביטול"}
          </Button>
        </div>
      </form>

      {positionId && (
        <section className="position-form__stages">
          <Heading level={2}>שלבים וקריטריונים</Heading>
          {/* העותק השמור ולא הבחירה בטופס: תנאי הסף נבדקים מול מה שהשרת יבדוק */}
          <StagesEditor positionId={positionId} readOnly={contentLocked} takamRole={stored} />
        </section>
      )}
    </div>
  );
}
