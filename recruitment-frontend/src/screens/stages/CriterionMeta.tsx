import "./CriterionMeta.css";

// תוספות התצוגה של קריטריון, משותפות לטבלת הקריטריונים, לעורך ולמסך פרטי המשרה

/** תג לקריטריון שנוצר מקטלוג התכ"ם: מתחלף כשמשנים את התפקיד או הרמה במשרה */
export function TakamBadge() {
  return (
    <span
      className="rf-badge takam-badge"
      title="נוצר מקטלוג התכ״ם, ויוחלף כשמשנים את התפקיד או הרמה במשרה"
    >
      תכ״ם
    </span>
  );
}

/** החלופות של תנאי סף: עמידה באחת מהן מספיקה. compact = מקופל, לטבלאות צפופות */
export function CriterionOptions({ options, compact = false }: { options?: string[]; compact?: boolean }) {
  if (!options?.length) return null;

  const list = (
    <ul className="criterion-options__list">
      {options.map((option, index) => (
        <li key={`${index}-${option}`}>{option}</li>
      ))}
    </ul>
  );

  return compact ? (
    <details className="criterion-options criterion-options--compact">
      <summary>{`אחת מ-${options.length} חלופות`}</summary>
      {list}
    </details>
  ) : (
    <div className="criterion-options">
      <span className="criterion-options__title">אחת מהחלופות:</span>
      {list}
    </div>
  );
}

/** חלופות מוצגות רק לתנאי סף. אחרי החלפת סוג למנוקד עלולות להישאר חלופות ישנות במסד */
export const thresholdOptions = (criterion: { type: string; options?: string[] }) =>
  criterion.type === "BOOLEAN" ? criterion.options : undefined;
