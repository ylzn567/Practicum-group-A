import { useState } from "react";
import { Badge, Select } from "../design-system/components";
import { POSITION_LEVEL_LABELS } from "../types/position";
import type { PositionLevel, WorkLocation } from "../types/position";
import { SUPPLIER_SITE_PREMIUM } from "../types/takam";
import type { TakamRole, TakamRoleSnapshot } from "../types/takam";
import { formatCurrency } from "../utils/format";
import { FormField } from "./FormFields";
import "./TakamRolePicker.css";

/**
 * בחירת תפקיד ורמה מקטלוג התכ"ם (הודעה 16.2.11, נספח ב ונספח יג).
 * הבחירה עצמה (roleCode + level) נשמרת אצל ההורה; השרת בונה ממנה את העותק שנשמר על המשרה.
 */

/** העותק שהשרת ישמור על המשרה (buildTakamSnapshot), כדי להציג אותו ולבדוק תעריף לפני השמירה */
export function snapshotFromRole(role: TakamRole, level: PositionLevel): TakamRoleSnapshot | null {
  const roleLevel = role.levels.find((item) => item.level === level);
  if (!roleLevel) return null;
  return {
    code: role.code,
    name: role.name,
    clusterNumber: role.clusterNumber,
    clusterName: role.clusterName,
    level,
    edition: role.edition,
    description: roleLevel.description,
    experience: roleLevel.experience,
    educationOptions: role.educationOptions
      .filter((option) => option.levels.includes(level))
      .map((option) => option.text),
    maxHourlyRate: roleLevel.maxHourlyRate,
    requiresProcurementApproval: role.requiresProcurementApproval,
    notes: [...role.notes],
  };
}

/** התעריף שספק רשאי להציע לכל היותר: התעריף המירבי, ובאתר הספק בתוספת (נספח א, סעיף 3). כמו בשרת */
export const maxAllowedRate = (
  snapshot: Pick<TakamRoleSnapshot, "maxHourlyRate">,
  workLocation?: WorkLocation | ""
) => snapshot.maxHourlyRate + (workLocation === "SUPPLIER_SITE" ? SUPPLIER_SITE_PREMIUM : 0);

const roleLabel = (role: { code: string; name: string }) => `${role.code} · ${role.name}`;
const clusterLabel = (role: { clusterNumber: number; clusterName: string }) =>
  `${role.clusterNumber}. ${role.clusterName}`;

/** האשכולות לפי הסדר שבו הם מופיעים ברשימה (שכבר ממוינת לפי מס"ד) */
function groupByCluster(roles: TakamRole[]) {
  const groups = new Map<number, { label: string; roles: TakamRole[] }>();
  for (const role of roles) {
    const group = groups.get(role.clusterNumber) ?? { label: clusterLabel(role), roles: [] };
    group.roles.push(role);
    groups.set(role.clusterNumber, group);
  }
  return [...groups.entries()].map(([clusterNumber, group]) => ({ clusterNumber, ...group }));
}

type Selection = { roleCode: string; level: string };

export function TakamRolePicker({
  roles,
  roleCode,
  level,
  onChange,
  disabled,
  errors,
}: {
  roles: TakamRole[];
  roleCode: string;
  level: string;
  onChange: (next: Selection) => void;
  disabled?: boolean;
  errors?: { roleCode?: string; level?: string };
}) {
  const role = roles.find((item) => item.code === roleCode);
  // הסינון לפי אשכול הוא רק עזר לחיפוש ברשימה הארוכה, ולכן הוא מצב מקומי ולא חלק מהבחירה
  const [cluster, setCluster] = useState(role ? String(role.clusterNumber) : "");
  const clusters = groupByCluster(roles);
  // בחירה שהגיעה מבחוץ (למשל זיהוי מקובץ מפ"ל) מאשכול אחר גוברת על הסינון, אחרת לא הייתה נראית
  const activeCluster = role && cluster && String(role.clusterNumber) !== cluster ? "" : cluster;
  const visible = activeCluster
    ? clusters.filter((group) => String(group.clusterNumber) === activeCluster)
    : clusters;
  const snapshot = role && level ? snapshotFromRole(role, level as PositionLevel) : null;

  const changeCluster = (next: string) => {
    setCluster(next);
    // תפקיד שלא באשכול שנבחר היה נעלם מהרשימה ונשאר בחור בלי שרואים אותו
    if (role && next && String(role.clusterNumber) !== next) onChange({ roleCode: "", level: "" });
  };

  const changeRole = (nextCode: string) => {
    const nextRole = roles.find((item) => item.code === nextCode);
    const keepsLevel = nextRole?.levels.some((item) => item.level === level);
    // תפקיד עם רמה אחת בלבד: אין מה לבחור
    const onlyLevel = nextRole?.levels.length === 1 ? nextRole.levels[0].level : "";
    onChange({ roleCode: nextCode, level: keepsLevel ? level : onlyLevel });
  };

  return (
    <div className="takam-picker">
      <div className="takam-picker__selects">
        <FormField label="אשכול" hint="סינון הרשימה בלבד">
          <Select value={activeCluster} disabled={disabled} onChange={(e) => changeCluster(e.target.value)}>
            <option value="">כל האשכולות</option>
            {clusters.map((group) => (
              <option key={group.clusterNumber} value={String(group.clusterNumber)}>
                {group.label}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField label="תפקיד *" error={errors?.roleCode}>
          <Select
            value={roleCode}
            disabled={disabled}
            aria-invalid={Boolean(errors?.roleCode)}
            onChange={(e) => changeRole(e.target.value)}
          >
            <option value="">בחרו תפקיד</option>
            {/* קוד שכבר לא בקטלוג הפעיל (משרה ישנה): נשאר כאפשרות כדי שהבחירה תוצג נכון */}
            {roleCode && !role && <option value={roleCode}>{`${roleCode} · לא בקטלוג הפעיל`}</option>}
            {visible.map((group) => (
              <optgroup key={group.clusterNumber} label={group.label}>
                {group.roles.map((item) => (
                  <option key={item.code} value={item.code}>
                    {roleLabel(item)}
                    {item.requiresProcurementApproval ? " (באישור מינהל הרכש)" : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </FormField>

        <FormField
          label="רמה *"
          error={errors?.level}
          hint={role ? "התעריף המירבי לפי נספח יג" : "בחרו תפקיד קודם"}
        >
          <Select
            value={role ? level : ""}
            disabled={disabled || !role}
            aria-invalid={Boolean(errors?.level)}
            onChange={(e) => onChange({ roleCode, level: e.target.value })}
          >
            <option value="">בחרו רמה</option>
            {role?.levels.map((item) => (
              <option key={item.level} value={item.level}>
                {`${POSITION_LEVEL_LABELS[item.level]} · עד ${formatCurrency(item.maxHourlyRate)}`}
              </option>
            ))}
          </Select>
        </FormField>
      </div>

      {snapshot && <TakamRoleSummary snapshot={snapshot} />}
    </div>
  );
}

/** תיאור התפקיד ברמה שנבחרה, כפי שיופיע במשרה. לקריאה בלבד */
export function TakamRoleSummary({ snapshot }: { snapshot: TakamRoleSnapshot }) {
  return (
    <section className="takam-summary" aria-label="התפקיד לפי התכ״ם">
      <header className="takam-summary__header">
        <div>
          <p className="takam-summary__title">{roleLabel(snapshot)}</p>
          <p className="takam-summary__cluster">{`אשכול ${clusterLabel(snapshot)}`}</p>
        </div>
        <div className="takam-summary__badges">
          <Badge tone="published">{POSITION_LEVEL_LABELS[snapshot.level]}</Badge>
          <Badge tone="draft">{`מהדורה ${snapshot.edition}`}</Badge>
          {snapshot.requiresProcurementApproval && <Badge tone="pending">דורש אישור מינהל הרכש</Badge>}
        </div>
      </header>

      <dl className="takam-summary__body">
        {snapshot.description && (
          <div className="takam-summary__item takam-summary__item--wide">
            <dt>תיאור התפקיד</dt>
            <dd>{snapshot.description}</dd>
          </div>
        )}
        <div className="takam-summary__item">
          <dt>ניסיון נדרש (תנאי סף)</dt>
          <dd>{snapshot.experience || "—"}</dd>
        </div>
        <div className="takam-summary__item">
          <dt>תעריף שעתי מירבי</dt>
          <dd className="takam-summary__rate">{formatCurrency(snapshot.maxHourlyRate)}</dd>
        </div>
        <div className="takam-summary__item takam-summary__item--wide">
          <dt>השכלה — אחת מהחלופות</dt>
          <dd>
            {snapshot.educationOptions.length > 0 ? (
              <ul className="takam-summary__list">
                {snapshot.educationOptions.map((option) => (
                  <li key={option}>{option}</li>
                ))}
              </ul>
            ) : (
              "—"
            )}
          </dd>
        </div>
        {snapshot.notes.length > 0 && (
          <div className="takam-summary__item takam-summary__item--wide">
            <dt>הערות</dt>
            <dd>
              <ul className="takam-summary__list">
                {snapshot.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
