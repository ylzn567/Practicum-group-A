import { InputField } from "../../components/FormFields";
import type { FormApi } from "../../hooks/useForm";
import type { StageFormValues } from "./stageForms";

/** שדות שלב: משותפים לכרטיס השלב של משרה ולעורך התבנית של קטגוריה */
/** weightLocked: שלב ברירה (שלב חובה), שמשקלו תמיד 0 */
export function StageFields({ form, weightLocked = false }: { form: FormApi<StageFormValues>; weightLocked?: boolean }) {
  return (
    <div className="stage-card__grid">
      <InputField form={form} name="name" label="שם השלב *" />
      <InputField
        form={form}
        name="weightPercent"
        label="משקל במשרה (%) *"
        hint={weightLocked ? "שלב ברירה (עובר / לא עובר): המשקל תמיד 0" : "0 לשלב של תנאי סף"}
        type="number"
        min="0"
        max="100"
        disabled={weightLocked}
      />
      <InputField
        form={form}
        name="quota"
        label="מכסת מעבר"
        hint="כמה מועמדים ממשיכים לשלב הבא"
        type="number"
        min="0"
        step="1"
      />
    </div>
  );
}
