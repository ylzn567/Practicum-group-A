import { ErrorAlert } from "../../components/FormFields";
import { Button } from "../../design-system/components";
import { useAction } from "../../hooks/useAction";
import { restoreTakamThresholds } from "../../services/entities";
import "./CriterionMeta.css";

/**
 * יוצר מחדש את תנאי הסף של התכ"ם מהעותק של התפקיד שעל המשרה, למשל אחרי שנמחקו או נערכו.
 * שמירת המשרה מחזירה רק תנאי סף שחסרים לגמרי. עותק ערוך (אותו שם) מוחלף רק כאן, במפורש,
 * כדי שעריכה לא תיעלם בשקט בשמירה הבאה.
 * השרת דוחה אחרי הפרסום, ולכן מציגים אותו רק כשהתוכן פתוח לעריכה.
 */
export function RestoreTakamButton({ positionId, onRestored }: { positionId: string; onRestored: () => void }) {
  const action = useAction();

  const handleRestore = () =>
    action.run(async () => {
      await restoreTakamThresholds(positionId);
      onRestored();
    }, "ליצור מחדש את תנאי הסף מהתכ״ם? שלבי החובה ייבנו אם חסרים, ו\"תנאי סף ניסיון\" (שלב 1, תנאי סף) ו\"תנאי סף השכלה\" (שלב 2, השכלה) יוחלפו בנוסח של התפקיד והרמה שנשמרו על המשרה, כולל עותקים שנערכו או הוזנו ידנית באותו שם. תנאי סף אחרים יישארו כמו שהם.");

  return (
    <div className="takam-restore">
      <Button type="button" variant="secondary" onClick={handleRestore} disabled={action.isRunning}>
        {action.isRunning ? "משחזר..." : "שחזור תנאי הסף מהתכ״ם"}
      </Button>
      <ErrorAlert message={action.error} />
    </div>
  );
}
