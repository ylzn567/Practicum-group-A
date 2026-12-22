import { InputField, Notice, SelectField, TextAreaField, toOptions } from "../../components/FormFields";
import type { FormApi } from "../../hooks/useForm";
import { SCORING_METHOD_LABELS } from "../../types/stage";
import { TakamBadge } from "./CriterionMeta";
import type { CriterionFormValues } from "./stageForms";

const TYPE_OPTIONS = [
  { value: "SCORED", label: "מנוקד" },
  { value: "BOOLEAN", label: "תנאי סף (עובר / לא עובר)" },
];
// ציון ישיר ראשון: זו ברירת המחדל, ולכן הסדר הנפוץ לפני יחס מול יעד
const METHOD_OPTIONS = toOptions({
  DIRECT: SCORING_METHOD_LABELS.DIRECT,
  RATIO: SCORING_METHOD_LABELS.RATIO,
});

/**
 * שדות קריטריון: משותפים לעורך הקריטריון של שלב ולעורך התבנית של קטגוריה.
 * תנאי סף הוא שער עובר/לא עובר, ולכן שדות הניקוד מוצגים רק לקריטריון מנוקד,
 * ובין ערך יעד (RATIO) לציון מרבי (DIRECT) מוצג תמיד רק אחד.
 */
export function CriterionFields({
  form,
  autoFocus,
  booleanOnly = false,
}: {
  form: FormApi<CriterionFormValues>;
  autoFocus?: boolean;
  /** בשלב ברירה (תנאי סף / השכלה) אפשר רק תנאי סף: הסוג נעול */
  booleanOnly?: boolean;
}) {
  const isScored = form.values.type === "SCORED";
  const isRatio = form.values.scoringMethod === "RATIO";
  const isTakam = form.values.source === "TAKAM";

  return (
    <>
      {isTakam && (
        <Notice>
          <TakamBadge /> תנאי הסף הזה נוצר מקטלוג התכ״ם לפי התפקיד והרמה של המשרה, ויוחלף
          אוטומטית כשמשנים אותם. השם והסוג נעולים, כי לפיהם נבדק שבמשרה יש את תנאי הסף של התכ״ם.
          שינוי בחלופות או בהנחיה מסיר ממנו את סימון התכ״ם: הוא יישמר כתנאי סף רגיל, והמשרה לא
          תעבור לוועדה עד שתנאי הסף ישוחזרו בכפתור "שחזור תנאי הסף מהתכ״ם".
        </Notice>
      )}

      <InputField
        form={form}
        name="name"
        label="שם הקריטריון *"
        placeholder="לדוגמה: ותק בתפקיד"
        autoFocus={autoFocus && !isTakam}
        // בשרת תנאי סף של התכ"ם מזוהה לפי השם והסוג, ושינוי שלהם היה שובר את הבדיקה בלי שרואים
        disabled={isTakam}
      />

      <div className="criterion-editor__grid">
        <SelectField
          form={form}
          name="type"
          label="סוג"
          options={TYPE_OPTIONS}
          disabled={isTakam || booleanOnly}
          // סעיף 5.6.5: דרישה נוספת של המנהל היא תנאי איכות. תנאי סף מעבר לקטלוג דורש אישור
          hint={
            booleanOnly && !isTakam
              ? "שלב ברירה: רק תנאי סף (עובר / לא עובר), בלי ניקוד"
              : !isScored && !isTakam
              ? "תנאי סף שאינו מהקטלוג דורש אישור מינהל הרכש (סעיף 5.6.5). דרישה נוספת של המנהל מגדירים כקריטריון מנוקד."
              : undefined
          }
        />

        {isScored && (
          <SelectField form={form} name="scoringMethod" label="שיטת ניקוד" options={METHOD_OPTIONS} />
        )}

        {isScored && isRatio && (
          <InputField
            form={form}
            name="targetValue"
            label="ערך יעד *"
            hint="הציון = הערך בפועל ÷ ערך היעד"
            type="number"
            min="1"
          />
        )}

        {isScored && !isRatio && (
          <InputField form={form} name="maxScore" label="ציון מרבי *" type="number" min="1" />
        )}

        {isScored && (
          <InputField
            form={form}
            name="weightPercent"
            label="משקל בשלב (%) *"
            type="number"
            min="1"
            max="100"
          />
        )}
      </div>

      {!isScored && (
        <TextAreaField
          form={form}
          name="options"
          label="חלופות (עמידה באחת מהן מספיקה)"
          hint="חלופה בכל שורה, למשל מסלולי השכלה שונים. ריק = תנאי אחד בלי חלופות."
          rows={4}
        />
      )}

      <TextAreaField
        form={form}
        name="descriptionGuide"
        label="הנחיה למראיין"
        hint="הטקסט שהמראיין יראה במסך הניקוד"
      />
    </>
  );
}
