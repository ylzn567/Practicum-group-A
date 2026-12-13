import { useState } from "react";
import type { ReactNode } from "react";
import { ErrorAlert, InputField, Notice, Options, TextAreaField } from "../../components/FormFields";
import { LoadGate } from "../../components/LoadGate";
import { Button, Card, Heading, Select, Text } from "../../design-system/components";
import { useAction } from "../../hooks/useAction";
import { formApi } from "../../hooks/useForm";
import { useLoad } from "../../hooks/useLoad";
import { takamRolesApi } from "../../services/entities";
import { POSITION_LEVEL_LABELS } from "../../types/position";
import type { PositionLevel } from "../../types/position";
import type { TakamRole } from "../../types/takam";
import { removeAt, replaceAt } from "../../utils/list";
import { LEVEL_SHORT_LABELS, POSITION_LEVELS, sortLevels } from "./takamCatalog";
import {
  EMPTY_EDUCATION_FORM,
  emptyLevelForm,
  formToPayload,
  roleToForm,
  validateRoleForm,
} from "./takamRoleForm";
import type { TakamLevelForm, TakamRoleForm } from "./takamRoleForm";
import "./TakamRoleEditorScreen.css";

type TakamRoleEditorScreenProps = {
  roleId: string;
  onSaved: () => void;
  onCancel: () => void;
};

export function TakamRoleEditorScreen({ roleId, onSaved, onCancel }: TakamRoleEditorScreenProps) {
  const load = useLoad(() => takamRolesApi.getById(roleId), [roleId]);

  return (
    <LoadGate
      load={load}
      loadingText="טוען את התפקיד..."
      errorTitle="לא הצלחנו לטעון את התפקיד"
      action={{ label: "חזרה לקטלוג", onClick: onCancel }}
    >
      {(role) => <TakamRoleEditor role={role} onSaved={onSaved} onCancel={onCancel} />}
    </LoadGate>
  );
}

const Check = ({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) => (
  <label className="takam-editor__check">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    {children}
  </label>
);

// נפרד מהטעינה, כדי שהטופס יתחיל מהנתונים שנטענו בלי סנכרון מתוך effect
function TakamRoleEditor({
  role,
  onSaved,
  onCancel,
}: Omit<TakamRoleEditorScreenProps, "roleId"> & { role: TakamRole }) {
  const [form, setForm] = useState<TakamRoleForm>(() => roleToForm(role));
  const [problems, setProblems] = useState<string[]>([]);
  const [levelToAdd, setLevelToAdd] = useState("");
  const action = useAction();

  const update = (change: Partial<TakamRoleForm>) => setForm((previous) => ({ ...previous, ...change }));
  const missingLevels = POSITION_LEVELS.filter((level) => !form.levels.some((l) => l.level === level));

  const updateLevel = (index: number, field: keyof TakamLevelForm, value: string) =>
    setForm((previous) => ({
      ...previous,
      levels: replaceAt(previous.levels, index, { ...previous.levels[index], [field]: value }),
    }));

  const addLevel = (level: PositionLevel) => {
    setForm((previous) => ({
      ...previous,
      levels: [...previous.levels, emptyLevelForm(level)].sort(
        (a, b) => POSITION_LEVELS.indexOf(a.level) - POSITION_LEVELS.indexOf(b.level)
      ),
    }));
    setLevelToAdd("");
  };

  // הרמה יורדת גם מחלופות ההשכלה, אחרת הן היו מצביעות על רמה שאין בתפקיד
  const removeLevel = (index: number) => {
    const { level } = form.levels[index];
    if (!window.confirm(`להסיר את ${POSITION_LEVEL_LABELS[level]} מהתפקיד?`)) return;
    setForm((previous) => ({
      ...previous,
      levels: removeAt(previous.levels, index),
      educationOptions: previous.educationOptions.map((option) => ({
        ...option,
        levels: option.levels.filter((l) => l !== level),
      })),
    }));
  };

  const updateOption = (index: number, change: Partial<TakamRoleForm["educationOptions"][number]>) =>
    setForm((previous) => ({
      ...previous,
      educationOptions: replaceAt(previous.educationOptions, index, {
        ...previous.educationOptions[index],
        ...change,
      }),
    }));

  const toggleOptionLevel = (index: number, level: PositionLevel, checked: boolean) => {
    const current = form.educationOptions[index].levels;
    updateOption(index, {
      levels: sortLevels(checked ? [...current, level] : current.filter((l) => l !== level)),
    });
  };

  const handleSave = () => {
    const found = validateRoleForm(form);
    setProblems(found);
    if (found.length > 0) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    action.run(async () => {
      await takamRolesApi.update(role._id, formToPayload(form));
      onSaved();
    });
  };

  const details = formApi({ name: form.name, aliases: form.aliases, notes: form.notes }, (field, value) =>
    setForm((previous) => ({ ...previous, [field]: value }))
  );
  // כל הרמות מסומנות כברירת מחדל בחלופה חדשה: ברוב התפקידים החלופות זהות בכל הרמות
  const newOption = () => ({ ...EMPTY_EDUCATION_FORM, levels: form.levels.map((l) => l.level) });

  return (
    <div className="page">
      <header className="page__header">
        <div>
          <Heading level={1}>
            עריכת תפקיד {role.code} · {role.name}
          </Heading>
          <Text>
            אשכול {role.clusterNumber} · {role.clusterName} · מהדורה {role.edition}
          </Text>
        </div>
        <div className="page__actions">
          <Button onClick={handleSave} disabled={action.isRunning}>
            {action.isRunning ? "שומר..." : "שמירת התפקיד"}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            ביטול
          </Button>
        </div>
      </header>

      <Notice>
        העריכה משפיעה רק על משרות חדשות: משרה קיימת שומרת את התנאים שלפיהם נפתחה. מהדורה חדשה של הוראת
        התכ״ם תחליף את העריכה בסנכרון, ו״שחזור לנוסח התכ״ם״ במסך הקטלוג מבטל אותה.
      </Notice>

      <ErrorAlert message={action.error} />

      {problems.length > 0 && (
        <div className="takam-editor__problems" role="alert">
          <strong>{problems.length} דברים לתקן לפני שמירה:</strong>
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="takam-editor__block">
        <Card>
          <InputField form={details} name="name" label="שם התפקיד *" />
          <InputField
            form={details}
            name="aliases"
            label="כינויים"
            hint="מופרדים בפסיק. משמשים לזיהוי התפקיד בשם של קובץ מפ״ל מיובא, למשל DevOps"
          />
          <div className="takam-editor__flags">
            <Check
              checked={form.requiresProcurementApproval}
              onChange={(checked) => update({ requiresProcurementApproval: checked })}
            >
              דורש אישור מינהל הרכש (סעיף 5.6.16)
            </Check>
            <Check checked={form.active} onChange={(checked) => update({ active: checked })}>
              פעיל — תפקיד לא פעיל לא מוצע בפתיחת משרה חדשה
            </Check>
          </div>
        </Card>
      </div>

      <div className="takam-editor__block">
        <Card>
          <div className="takam-editor__section-header">
            <Heading level={3}>רמות ותעריפים</Heading>
            {missingLevels.length > 0 && (
              <div className="takam-editor__add-level">
                <Select value={levelToAdd} onChange={(e) => setLevelToAdd(e.target.value)} aria-label="רמה להוספה">
                  <Options
                    options={missingLevels.map((level) => ({ value: level, label: POSITION_LEVEL_LABELS[level] }))}
                    placeholder="בחירת רמה"
                  />
                </Select>
                <Button
                  variant="secondary"
                  disabled={!levelToAdd}
                  onClick={() => addLevel(levelToAdd as PositionLevel)}
                >
                  הוספת רמה
                </Button>
              </div>
            )}
          </div>

          {form.levels.length === 0 && <Text>אין רמות בתפקיד. בלי רמה אי אפשר לפתוח לפיו משרה.</Text>}

          {form.levels.map((level, index) => {
            const levelForm = formApi(level, (field, value) => updateLevel(index, field, value));
            return (
              <div className="takam-editor__item" key={level.level}>
                <div className="takam-editor__item-header">
                  <Heading level={3}>{POSITION_LEVEL_LABELS[level.level]}</Heading>
                  <Button variant="danger" onClick={() => removeLevel(index)}>
                    הסרת הרמה
                  </Button>
                </div>
                <div className="takam-editor__rates">
                  <InputField
                    form={levelForm}
                    name="maxHourlyRate"
                    label="תעריף מירבי לשעה (₪) *"
                    hint="נספח יג, טבלה 1: ספק לא יכול להציע מעליו"
                    type="number"
                    min="0"
                  />
                  <InputField
                    form={levelForm}
                    name="ceilingHourlyRate"
                    label="תעריף גג לשעה (₪)"
                    hint="נספח יג, טבלה 2"
                    type="number"
                    min="0"
                  />
                </div>
                <TextAreaField form={levelForm} name="description" label="תיאור התפקיד ברמה" rows={3} />
                <TextAreaField
                  form={levelForm}
                  name="experience"
                  label="ניסיון נדרש (תנאי סף)"
                  rows={2}
                />
              </div>
            );
          })}
        </Card>
      </div>

      <div className="takam-editor__block">
        <Card>
          <div className="takam-editor__section-header">
            <div>
              <Heading level={3}>השכלה — חלופות</Heading>
              <Text>מועמד עומד בתנאי הסף של ההשכלה אם הוא עומד באחת מהחלופות של הרמה.</Text>
            </div>
          </div>

          {form.educationOptions.length === 0 && <Text>אין חלופות השכלה בתפקיד.</Text>}

          {form.educationOptions.map((option, index) => (
            <div className="takam-editor__item" key={index}>
              <TextAreaField
                form={formApi({ text: option.text }, (_field, value) => updateOption(index, { text: value }))}
                name="text"
                label={`חלופה ${index + 1} *`}
                rows={2}
              />
              <div className="takam-editor__option-footer">
                <div className="takam-editor__levels" role="group" aria-label={`הרמות של חלופה ${index + 1}`}>
                  <span className="rf-label">חלה על רמות:</span>
                  {form.levels.map(({ level }) => (
                    <Check
                      key={level}
                      checked={option.levels.includes(level)}
                      onChange={(checked) => toggleOptionLevel(index, level, checked)}
                    >
                      {LEVEL_SHORT_LABELS[level]}
                    </Check>
                  ))}
                </div>
                <Button
                  variant="danger"
                  onClick={() => update({ educationOptions: removeAt(form.educationOptions, index) })}
                >
                  הסרת החלופה
                </Button>
              </div>
            </div>
          ))}

          <div className="page__actions">
            <Button
              variant="secondary"
              onClick={() => update({ educationOptions: [...form.educationOptions, newOption()] })}
            >
              הוספת חלופת השכלה
            </Button>
          </div>
        </Card>
      </div>

      <div className="takam-editor__block">
        <Card>
          <TextAreaField
            form={details}
            name="notes"
            label="הערות"
            hint="הערה בכל שורה, כמו בנספח ב"
            rows={4}
          />
        </Card>
      </div>

      <div className="page__actions">
        <Button onClick={handleSave} disabled={action.isRunning}>
          {action.isRunning ? "שומר..." : "שמירת התפקיד"}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          ביטול
        </Button>
      </div>
    </div>
  );
}
