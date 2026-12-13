import type { CriterionTemplate } from "../../types/jobCategory";
import type { PositionLevel } from "../../types/position";
import type { TakamRoleSnapshot } from "../../types/takam";

/**
 * תנאי הסף שנגזרים מהתפקיד בתכ"ם, והבדיקה אם תנאי הסף של המשרה הם באמת שלו.
 * עותק מדויק של services/takamPosition.service.ts בשרת (buildTakamThresholdCriteria,
 * isMatchingTakamCriterion, takamThresholdIssues): השרת חוסם לפיו את המעבר לוועדה,
 * ולכן כל שינוי בטקסט או בכלל חייב להיעשות בשני המקומות, אחרת הבדיקה כאן תעבור והשרת ידחה.
 */

/** שמות הקריטריונים שנוצרים מהקטלוג. אותם ערכים בשרת (constants.ts) */
export const TAKAM_EDUCATION_CRITERION = "תנאי סף השכלה";
export const TAKAM_EXPERIENCE_CRITERION = "תנאי סף ניסיון";

// כמו בשרת, עם גרש רגיל: הטקסט נכנס להנחיה של הקריטריון ומושווה תו בתו
const LEVEL_LETTERS: Record<PositionLevel, string> = {
  LEVEL_A: "א'",
  LEVEL_B: "ב'",
  LEVEL_C: "ג'",
  LEVEL_D: "ד'",
};

type ThresholdLike = Pick<CriterionTemplate, "name" | "type" | "options" | "descriptionGuide" | "source">;

/** מה שהשרת מייצר לתפקיד ולרמה (applyTakamThresholds) */
export function buildTakamThresholdCriteria(snapshot: TakamRoleSnapshot): CriterionTemplate[] {
  const where = `תכ"ם ${snapshot.code} ${snapshot.name}, רמה ${LEVEL_LETTERS[snapshot.level]} (מהדורה ${snapshot.edition})`;
  return [
    {
      name: TAKAM_EDUCATION_CRITERION,
      type: "BOOLEAN",
      options: snapshot.educationOptions,
      descriptionGuide: `עמידה באחת מחלופות ההשכלה. ${where}`,
      source: "TAKAM",
    },
    {
      name: TAKAM_EXPERIENCE_CRITERION,
      type: "BOOLEAN",
      descriptionGuide: `${snapshot.experience}. ${where}`,
      source: "TAKAM",
    },
  ];
}

const sameList = (a: string[] = [], b: string[] = []) =>
  a.length === b.length && a.every((item, index) => item.trim() === b[index].trim());

/** קריטריון נחשב "מהתכ"ם" רק אם הוא זהה למה שהקטלוג מייצר לתפקיד ולרמה של המשרה */
export function isMatchingTakamCriterion(criterion: ThresholdLike, snapshot: TakamRoleSnapshot): boolean {
  if (criterion.type !== "BOOLEAN") return false;
  const expected = buildTakamThresholdCriteria(snapshot).find((item) => item.name === criterion.name);
  if (!expected) return false;
  return (
    sameList(criterion.options, expected.options) &&
    (criterion.descriptionGuide ?? "").trim() === (expected.descriptionGuide ?? "").trim()
  );
}

/** מה חסר או לא תואם בתנאי הסף של המשרה (כל השלבים) מול התפקיד. רשימה ריקה = תקין */
export function takamThresholdIssues(criteria: ThresholdLike[], snapshot: TakamRoleSnapshot): string[] {
  return buildTakamThresholdCriteria(snapshot).flatMap((expected) => {
    const tagged = criteria.filter((criterion) => criterion.source === "TAKAM" && criterion.name === expected.name);
    if (tagged.length === 0) {
      const edited = criteria.some((criterion) => criterion.type === "BOOLEAN" && criterion.name === expected.name);
      return [
        edited
          ? `"${expected.name}" נערך ואינו תואם לתפקיד ${snapshot.code}; יש לשחזר אותו מהתכ"ם`
          : `חסר "${expected.name}"`,
      ];
    }
    if (!tagged.some((criterion) => isMatchingTakamCriterion(criterion, snapshot))) {
      return [`"${expected.name}" לא תואם לתפקיד ${snapshot.code} ברמה שנבחרה`];
    }
    return [];
  });
}
