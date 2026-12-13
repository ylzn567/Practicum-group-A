import ExcelJS from "exceljs";
import { Types } from "mongoose";
import { PositionModel } from "../models/position.model";
import { StageModel } from "../models/stage.model";
import { CriterionModel } from "../models/criterion.model";
import {
  DEFAULT_COST_WEIGHT_PERCENT,
  DEFAULT_MIN_QUALITY_SCORE,
  WORK_LOCATION_LABELS,
} from "../constants";
import { TAKAM_EDITION } from "../data/takamCatalog.data";
import { ManagerRequest, Position, PositionLevel } from "../types";
import { MANAGER_REQUEST_LABELS } from "./managerRequest";

/**
 * יצוא מפ"ל של משרה לקובץ Excel, במבנה של קבצי המפ"ל המקוריים של המשרד:
 *   1. "מועמדים"              — בלוק המשקלים, עמודות תנאי סף וציונים, ונוסחאות השקלול
 *   2. "ניקוד ראיון מציע X"   — דף ניקוד למראיין: חלופות תנאי הסף והקריטריונים
 *   3. "רשימת ערכי החלטה"     — הערכים של עמודת ההחלטה
 *   4. "פרטי המשרה"           — תפקיד התכ"ם, השקלול, דרישת המנהל ומבנה השלבים (לא קיים במקור)
 *
 * הנוסחאות הן אלה של המשרד (מפ"ל מפתח תוכנה רמה ג/ד), רק כלליות:
 *   ציון שלב  = ממוצע משוקלל של הקריטריונים בשלב, 0-100
 *   ציון איכות = Σ משקל שלב × ציון שלב, מנורמל לאיכות (במקור "/80*100")
 *   ציון עלות  = אחוז ההנחה מהתעריף המירבי (סעיף 5.8.6)
 *   ציון כולל  = איכות × (1 − עלות) + ציון עלות × עלות (סעיף 5.8.5)
 * הייבוא (mapalImport.service.ts) מזהה קובץ שלנו לפי גיליון "פרטי המשרה" ושורת הקבוצות,
 * וקורא את תבניות הכותרות, ולכן "תנאי סף: <שם>", "ציון: <שם>. <w>%", "<שלב> (<w>%)"
 * ותוויות גיליון הפרטים לא משתנים.
 */

export const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// הערכים כפי שמופיעים בקבצים המקוריים
const DECISION_VALUES = [
  "התקבל",
  "התקבל ככשיר שני",
  "לא התקבל",
  "לא עבר תנאי סף ניסיון/השכלה",
  "לא נבחן",
  "הסיר מועמדות",
  "נפסל - הוגש ע\"י יותר מחברה אחת",
];

const CANDIDATE_ROWS = 16; // כמו בקבצים המקוריים (שורות 5-20)
const BLUE = "FFC5D9F1"; // פרטים ותנאי סף
const PINK = "FFF2DCDB"; // עמידה, ציונים וסיכום
const YELLOW = "FFFFEB9C"; // עמודות מחושבות ("ניטראלי" במקור)
const GREY = "FFBFBFBF"; // כותרות דף הניקוד

const OPTIONS_SUFFIX = " — אחת מהחלופות";
const OPTION_BULLET = "• ";

const LEVEL_LETTERS: Record<PositionLevel, string> = {
  LEVEL_A: "א'",
  LEVEL_B: "ב'",
  LEVEL_C: "ג'",
  LEVEL_D: "ד'",
};

const THIN = { style: "thin" as const };
const BORDER: Partial<ExcelJS.Borders> = {
  top: THIN,
  left: THIN,
  bottom: THIN,
  right: THIN,
};

interface MapalStage {
  _id: Types.ObjectId;
  name: string;
  order?: number;
  weightPercent?: number;
  quota?: number;
}

interface MapalCriterion {
  stageId: unknown;
  name: string;
  type: "BOOLEAN" | "SCORED";
  scoringMethod?: "RATIO" | "DIRECT";
  targetValue?: number;
  weightPercent?: number;
  maxScore?: number;
  descriptionGuide?: string;
  options?: string[];
}

/** שלב שנכנס לציון: משקל חיובי ולפחות קריטריון מנוקד אחד */
interface WeightedStage {
  stage: MapalStage;
  scored: MapalCriterion[];
}

/** כל שלבי המשרה עם הקריטריונים שלהם, לגיליון "פרטי המשרה" */
interface StageStructure {
  stage: MapalStage;
  criteria: MapalCriterion[];
}

// שורות הקריטריונים במבנה השלבים. הייבוא (mapalImport.service.ts) קורא אותן לפי הקידומת
const STRUCTURE_THRESHOLD = "תנאי סף: ";
const STRUCTURE_SCORED = "ציון: ";
const STRUCTURE_OMITTED = "לא בקובץ: ";

function fill(color: string): ExcelJS.Fill {
  return { type: "pattern", pattern: "solid", fgColor: { argb: color } };
}

/** שם קובץ בטוח: בלי תווים שאסורים ב-Windows (למשל "/" בכותרת "מהנדס/ת") */
export function toSafeFileName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim();
  return `מפל ${cleaned || "משרה"}.xlsx`;
}

/** בלי שארית צפה (0.6000000000000001) בתאי המשקל */
const fraction = (value: number) => Math.round(value * 1e6) / 1e6;

function styleHeaderCell(cell: ExcelJS.Cell, color: string) {
  cell.fill = fill(color);
  cell.font = { name: "Calibri", size: 14 };
  cell.border = BORDER;
  cell.alignment = { vertical: "top", horizontal: "right", wrapText: true };
}

/**
 * הגבלת ערכים על טווח שלם. הגדרה לכל תא בנפרד (cell.dataValidation) גורמת ל-exceljs 4.4
 * לכתוב טווחים חופפים, ואקסל מסמן את הקובץ כפגום. ה-API קיים ב-exceljs אבל חסר בהגדרות הטיפוסים.
 */
function addValidation(sheet: ExcelJS.Worksheet, range: string, validation: ExcelJS.DataValidation) {
  const validations = (
    sheet as unknown as {
      dataValidations: { add(address: string, validation: ExcelJS.DataValidation): void };
    }
  ).dataValidations;
  validations.add(range, validation);
}

function addListValidation(sheet: ExcelJS.Worksheet, range: string, formula: string) {
  addValidation(sheet, range, { type: "list", allowBlank: true, formulae: [formula] });
}

/** ציון בין 0 למקסימום (ישיר), או לפחות 0 (יחס ליעד: מעל היעד מותר, והנוסחה חוסמת ב-1) */
function addScoreValidation(sheet: ExcelJS.Worksheet, range: string, max?: number) {
  const bounded = max !== undefined && max > 0;
  addValidation(sheet, range, {
    type: "decimal",
    operator: bounded ? "between" : "greaterThanOrEqual",
    allowBlank: true,
    formulae: bounded ? [0, max] : [0],
    showErrorMessage: true,
    errorStyle: "stop",
    errorTitle: "ציון לא תקין",
    error: bounded ? `יש להזין ציון בין 0 ל-${max}` : "יש להזין מספר שאינו שלילי",
  });
}

/** שורות רצופות לטווחים, כדי שכל הגבלה תיכתב פעם אחת */
function contiguousRuns(rows: number[]): [number, number][] {
  const runs: [number, number][] = [];
  rows.forEach((row) => {
    const last = runs[runs.length - 1];
    if (last && last[1] === row - 1) last[1] = row;
    else runs.push([row, row]);
  });
  return runs;
}

/** גובה שורת הכותרת כך שכל הטקסט יראה, גם בעמודות צרות */
function headerHeight(headers: { text: string; width: number }[]): number {
  const lines = headers.map(({ text, width }) =>
    Math.ceil(text.length / Math.max(Math.floor(width / 1.3), 1))
  );
  return Math.max(44.25, Math.max(...lines) * 19 + 6);
}

export async function buildMapalWorkbook(
  positionId: string
): Promise<{ buffer: Buffer; fileName: string } | null> {
  const position = await PositionModel.findById(positionId).lean<Position>();
  if (!position) return null;

  const stages = (await StageModel.find({ positionId })
    .sort({ order: 1 })
    .lean()) as unknown as MapalStage[];

  const criteria = (await CriterionModel.find({
    stageId: { $in: stages.map((stage) => stage._id) },
  })
    .sort({ _id: 1 })
    .lean()) as unknown as MapalCriterion[];

  const criteriaOf = (stage: MapalStage) =>
    criteria.filter((criterion) => String(criterion.stageId) === String(stage._id));

  const thresholds = stages.flatMap((stage) =>
    criteriaOf(stage).filter((criterion) => criterion.type === "BOOLEAN")
  );

  // קריטריון מנוקד בשלב של 0% לעולם לא נכנס לציון, ולכן לא מופיע בגיליונות הניקוד.
  // הוא נרשם במבנה השלבים שבגיליון "פרטי המשרה", כדי שהייבוא יזהיר שהוא חסר
  const structure: StageStructure[] = stages.map((stage) => ({ stage, criteria: criteriaOf(stage) }));
  const weighted: WeightedStage[] = structure
    .filter(({ stage }) => (stage.weightPercent ?? 0) > 0)
    .map(({ stage, criteria: items }) => ({
      stage,
      scored: items.filter((criterion) => criterion.type === "SCORED"),
    }))
    .filter((item) => item.scored.length > 0);

  // שלב עם משקל ובלי קריטריון מנוקד לא נכנס לנוסחת האיכות. כותבים את זה בגלוי בקובץ
  const unscoredStages = structure
    .filter(({ stage, criteria: items }) =>
      (stage.weightPercent ?? 0) > 0 && !items.some((criterion) => criterion.type === "SCORED")
    )
    .map(({ stage }) => stage);
  const exportNotes = [
    ...unscoredStages.map(
      (stage) =>
        `השלב "${stage.name}" (${stage.weightPercent}%) בלי קריטריונים מנוקדים, ולכן לא נכנס לנוסחת האיכות. ` +
        `ציון האיכות מחושב לפי משקלי השלבים שבקובץ בלבד.`
    ),
    ...structure.flatMap(({ stage, criteria: items }) =>
      (stage.weightPercent ?? 0) > 0
        ? []
        : items
            .filter((criterion) => criterion.type === "SCORED")
            .map(
              (criterion) =>
                `הקריטריון המנוקד "${criterion.name}" בשלב "${stage.name}" (0%) לא נכנס לציון, ולכן לא מופיע בגיליונות הניקוד.`
            )
    ),
  ];

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "מערכת הגיוס";
  workbook.created = new Date();
  // לנוסחאות אין ערך שמור, ולכן אקסל מחשב הכול בפתיחה
  workbook.calcProperties.fullCalcOnLoad = true;

  // סדר הגיליונות כמו במקור, וגיליון פרטי המשרה בסוף כדי לא לשבור קוראים ותיקים
  buildCandidatesSheet(workbook, position, weighted, thresholds, unscoredStages);
  buildInterviewSheet(workbook, weighted, thresholds);
  buildDecisionsSheet(workbook);
  buildDetailsSheet(workbook, position, structure, exportNotes);

  const arrayBuffer = await workbook.xlsx.writeBuffer();

  return {
    buffer: Buffer.from(arrayBuffer),
    fileName: toSafeFileName(position.title),
  };
}

// ===== גיליון 1: מועמדים =====

function buildCandidatesSheet(
  workbook: ExcelJS.Workbook,
  position: Position,
  weighted: WeightedStage[],
  thresholds: MapalCriterion[],
  unscoredStages: MapalStage[]
) {
  const sheet = workbook.addWorksheet("מועמדים", {
    views: [{ rightToLeft: true, zoomScale: 115 }],
  });

  // בלוק המשקלים, בסמנטיקה של המשרד: משקל כל שלב מתוך הציון הכולל (כולל עלות),
  // כך ש"משקל הראיון 0.6, משקל המבחן 0.2, משקל עלות 0.2" מסתכמים ל-1.
  // שלב תנאי הסף (משקל 0) הוא שער ולא נכנס לציון, ולכן לא מופיע כאן
  const cost = position.costWeightPercent ?? DEFAULT_COST_WEIGHT_PERCENT;
  let blockRow = 1;
  const blockCell = (label: string, value: number | null) => {
    sheet.getCell(blockRow, 1).value = label;
    sheet.getCell(blockRow, 2).value = value;
    const address = `$B$${blockRow}`;
    blockRow += 1;
    return address;
  };

  const stageWeightCells = weighted.map(({ stage }) =>
    blockCell(`משקל ${stage.name}`, fraction(((stage.weightPercent ?? 0) * (100 - cost)) / 10000))
  );
  const costCell = blockCell("משקל עלות", fraction(cost / 100));
  const minScoreCell = blockCell(
    "ציון איכות מינימלי",
    position.minQualityScore ?? DEFAULT_MIN_QUALITY_SCORE
  );
  const maxRateCell = blockCell("תעריף מירבי", position.maxHourlyRate ?? null);

  const groupRow = blockRow;
  const headerRow = groupRow + 1;
  const firstRow = headerRow + 1;
  const lastRow = headerRow + CANDIDATE_ROWS;

  const headers: { text: string; width: number }[] = [];
  let col = 1;

  const addColumn = (text: string, width: number, color: string): string => {
    sheet.getColumn(col).width = width;
    const cell = sheet.getCell(headerRow, col);
    cell.value = text;
    styleHeaderCell(cell, color);
    headers.push({ text, width });
    const letter = sheet.getColumn(col).letter;
    col += 1;
    return letter;
  };

  const group = (from: number, to: number, label: string, color: string) => {
    if (to > from) sheet.mergeCells(groupRow, from, groupRow, to);
    const cell = sheet.getCell(groupRow, from);
    cell.value = label;
    styleHeaderCell(cell, color);
    cell.font = { name: "Calibri", size: 14, bold: true };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    for (let c = from + 1; c <= to; c += 1) {
      sheet.getCell(groupRow, c).fill = fill(color);
      sheet.getCell(groupRow, c).border = BORDER;
    }
  };

  // נוסחה לכל שורת מועמד. הנוסחה מקבלת את מספר השורה ומחזירה טקסט בלי "="
  const formulas: { letter: string; build: (row: number) => string; numFmt?: string }[] = [];
  const formulaColumn = (
    text: string,
    width: number,
    build: (row: number) => string,
    numFmt?: string
  ) => {
    const letter = addColumn(text, width, YELLOW);
    formulas.push({ letter, build, numFmt });
    return letter;
  };

  // פרטי המועמד
  const detailsStart = col;
  addColumn("מס הצעת מחיר", 16, BLUE);
  addColumn("חברה", 27, BLUE);
  addColumn("תז מועמד", 13, BLUE);
  addColumn("שם מועמד", 20, BLUE);
  group(detailsStart, col - 1, "פרטי המועמד", BLUE);

  // תנאי סף: מה יש למועמד. ואחריהם עמידה בכל תנאי וסיכום "האם עבר"
  const thresholdStart = col;
  thresholds.forEach((criterion) => addColumn(`תנאי סף: ${criterion.name}`, 20, BLUE));
  if (thresholds.length > 0) group(thresholdStart, col - 1, "תנאי סף", BLUE);

  let passRange: { from: string; to: string } | null = null;
  if (thresholds.length > 0) {
    const passStart = col;
    const letters = thresholds.map((criterion) =>
      addColumn(`עמידה בתנאי סף: ${criterion.name}`, 20, PINK)
    );
    const from = letters[0];
    const to = letters[letters.length - 1];
    passRange = { from, to };
    // "לא" אחד מספיק לפסילה, ו"כן" רק כשכל התנאים סומנו
    formulaColumn("האם עבר תנאי סף", 16, (r) => {
      const range = `${from}${r}:${to}${r}`;
      return `IF(COUNTIF(${range},"לא")>0,"לא",IF(COUNTIF(${range},"כן")=${letters.length},"כן",""))`;
    });
    group(passStart, col - 1, "עמידה בתנאי סף", PINK);
  }

  // ציונים לפי שלב: עמודה לכל קריטריון ועמודת ציון השלב (0-100)
  const stageScoreLetters: string[] = [];
  const scoreColumns: { letter: string; max?: number }[] = [];
  weighted.forEach(({ stage, scored }) => {
    const stageStart = col;
    const cells = scored.map((criterion) => ({
      criterion,
      letter: addColumn(`ציון: ${criterion.name}. ${criterion.weightPercent ?? 0}%`, 22, PINK),
    }));
    cells.forEach(({ criterion, letter }) =>
      scoreColumns.push({
        letter,
        max: criterion.scoringMethod === "RATIO" ? undefined : criterion.maxScore,
      })
    );

    // קריטריון בלי מקסימום / יעד לא ניתן לחישוב, ולכן לא נכנס לנוסחה
    const terms = cells
      .map(({ criterion, letter }) => {
        const isRatio = criterion.scoringMethod === "RATIO";
        const divisor = isRatio ? criterion.targetValue : criterion.maxScore;
        if (!divisor || divisor <= 0) return null;
        return { weight: criterion.weightPercent ?? 0, letter, divisor, isRatio };
      })
      .filter((term) => term !== null);
    const totalWeight = terms.reduce((sum, term) => sum + term.weight, 0);
    const equal = totalWeight <= 0; // בלי משקלים, כל הקריטריונים שווים

    const first = cells[0].letter;
    const last = cells[cells.length - 1].letter;
    const letter = formulaColumn(
      `ציון ${stage.name}`,
      16,
      (r) => {
        if (terms.length === 0) return `""`;
        // גם ציון ישיר נחסם ב-0..מקסימום: ציון 12 מתוך 10 לא ידחוף את השלב מעל 100
        const parts = terms.map((term) => {
          const ratio = `MIN(MAX(${term.letter}${r},0)/${term.divisor},1)`;
          return equal ? ratio : `${term.weight}*${ratio}`;
        });
        // משקלים באחוזים שמסתכמים ל-100 נותנים ציון 0-100 בלי חילוק נוסף
        const scale = equal ? `*100/${terms.length}` : totalWeight === 100 ? "" : `/${totalWeight}*100`;
        return `IF(COUNT(${first}${r}:${last}${r})=0,"",(${parts.join("+")})${scale})`;
      },
      "0.00"
    );
    stageScoreLetters.push(letter);
    group(stageStart, col - 1, `${stage.name} (${stage.weightPercent ?? 0}%)`, PINK);
  });

  // איכות: כמו "/80*100" במקור, רק בלי 80 קבוע: מחלקים בסכום משקלי השלבים שבקובץ.
  // כשכל השלבים בקובץ זה בדיוק משקל האיכות (1 − עלות); כששלב בלי קריטריון מנוקד נשמט,
  // החילוק בסכום עצמו שומר על סולם 0-100 במקום לחסום את האיכות מתחת ל-100
  const qualityStart = col;
  const quality = formulaColumn(
    "ציון איכות",
    14,
    (r) => {
      if (stageScoreLetters.length === 0) return `""`;
      const cells = stageScoreLetters.map((letter) => `${letter}${r}`);
      const sum = cells.map((cell, i) => `${stageWeightCells[i]}*N(${cell})`).join("+");
      return `IF(COUNT(${cells.join(",")})=0,"",(${sum})/(${stageWeightCells.join("+")}))`;
    },
    "0.00"
  );
  formulaColumn(
    "עמידה בציון מינימלי",
    16,
    (r) => `IF(${quality}${r}="","",IF(${quality}${r}>=${minScoreCell},"כן","לא"))`
  );
  group(qualityStart, col - 1, "איכות", YELLOW);

  // עלות: ציון המחיר הוא אחוז ההנחה מהתעריף המירבי
  const costStart = col;
  const rate = addColumn('תעריף (ללא מע"מ)', 14, BLUE);
  const price = formulaColumn(
    "ציון עלות",
    14,
    (r) =>
      `IF(OR(${rate}${r}="",${maxRateCell}=""),"",MAX(0,(${maxRateCell}-${rate}${r})/${maxRateCell}*100))`,
    "0.00"
  );
  group(costStart, col - 1, "עלות", BLUE);

  // סיכום
  const summaryStart = col;
  formulaColumn(
    "ציון כולל עלות",
    14,
    (r) =>
      `IF(OR(${quality}${r}="",${price}${r}=""),"",${quality}${r}*(1-${costCell})+${price}${r}*${costCell})`,
    "0.00"
  );
  const decision = addColumn("החלטה", 24, PINK);
  addColumn("הערות", 38, PINK);
  group(summaryStart, col - 1, "סיכום", PINK);

  sheet.getRow(headerRow).height = headerHeight(headers);
  sheet.getRow(groupRow).height = 24;

  // שורות ריקות למילוי, עם נוסחאות
  const totalColumns = col - 1;
  for (let rowIndex = firstRow; rowIndex <= lastRow; rowIndex += 1) {
    sheet.getRow(rowIndex).height = 15;
    for (let c = 1; c <= totalColumns; c += 1) {
      sheet.getCell(rowIndex, c).border = BORDER;
    }
    formulas.forEach(({ letter, build, numFmt }) => {
      const cell = sheet.getCell(`${letter}${rowIndex}`);
      cell.value = { formula: build(rowIndex) };
      if (numFmt) cell.numFmt = numFmt;
    });
  }

  // הגבלת ערכים: פעם אחת לכל טווח (ראו addListValidation)
  if (passRange) {
    addListValidation(
      sheet,
      `${passRange.from}${firstRow}:${passRange.to}${lastRow}`,
      '"כן,לא"'
    );
  }
  addListValidation(
    sheet,
    `${decision}${firstRow}:${decision}${lastRow}`,
    `'רשימת ערכי החלטה'!$A$1:$A$${DECISION_VALUES.length}`
  );
  scoreColumns.forEach(({ letter, max }) =>
    addScoreValidation(sheet, `${letter}${firstRow}:${letter}${lastRow}`, max)
  );

  // הערה גלויה מתחת לטבלה: שלב עם משקל שאין לו עמודות ציון
  unscoredStages.forEach((stage, index) => {
    const cell = sheet.getCell(lastRow + 2 + index, 1);
    cell.value =
      `שימו לב: השלב "${stage.name}" (${stage.weightPercent}%) בלי קריטריונים מנוקדים ולכן לא נכנס לציון האיכות. ` +
      `ציון האיכות מחושב לפי משקלי השלבים שבקובץ בלבד.`;
    cell.font = { name: "Calibri", size: 12, bold: true, color: { argb: "FFC00000" } };
  });
}

// ===== גיליון 2: דף ניקוד למראיין =====

/** "שם\nהנחיה": שם הקריטריון מודגש, וההנחיה בשורה שמתחתיו */
function nameWithGuide(name: string, guide?: string): ExcelJS.CellValue {
  if (!guide) return { richText: [{ text: name, font: { bold: true } }] };
  return { richText: [{ text: name, font: { bold: true } }, { text: `\n${guide}` }] };
}

function buildInterviewSheet(
  workbook: ExcelJS.Workbook,
  weighted: WeightedStage[],
  thresholds: MapalCriterion[]
) {
  const sheet = workbook.addWorksheet("ניקוד ראיון מציע X", {
    views: [{ rightToLeft: true, zoomScale: 115 }],
  });
  sheet.getColumn(1).width = 60;
  sheet.getColumn(2).width = 22;
  sheet.getColumn(3).width = 18;
  sheet.getColumn(4).width = 18;
  sheet.getColumn(5).width = 26;

  const header = (rowIndex: number, labels: string[]) => {
    labels.forEach((label, i) => {
      const cell = sheet.getCell(rowIndex, i + 1);
      cell.value = label;
      styleHeaderCell(cell, GREY);
      cell.font = { name: "Calibri", size: 12, bold: true };
    });
  };

  const body = (rowIndex: number, values: ExcelJS.CellValue[]) => {
    values.forEach((value, i) => {
      const cell = sheet.getCell(rowIndex, i + 1);
      cell.value = value ?? "";
      cell.border = BORDER;
      cell.alignment = { vertical: "top", horizontal: "right", wrapText: true };
    });
  };

  let row = 1;

  // תנאי סף. תנאי עם חלופות ("תנאי סף(אחד מהם)" במקור) נכתב כשורת שם ואחריה שורה לכל חלופה,
  // ו"יש/אין" מסומן ליד כל חלופה. תנאי בלי חלופות מסומן בשורה שלו
  header(row, ["תנאי סף", "יש/אין", "הערה"]);
  row += 1;
  const answerRows: number[] = [];
  thresholds.forEach((criterion) => {
    const options = criterion.options ?? [];
    if (options.length === 0) {
      body(row, [nameWithGuide(criterion.name, criterion.descriptionGuide), "", ""]);
      answerRows.push(row);
      row += 1;
      return;
    }
    body(row, [nameWithGuide(`${criterion.name}${OPTIONS_SUFFIX}`, criterion.descriptionGuide), "", ""]);
    row += 1;
    options.forEach((option) => {
      body(row, [`${OPTION_BULLET}${option}`, "", ""]);
      answerRows.push(row);
      row += 1;
    });
  });
  if (thresholds.length === 0) {
    body(row, ["אין תנאי סף במשרה הזו", "", ""]);
    row += 1;
  }
  contiguousRuns(answerRows).forEach(([from, to]) =>
    addListValidation(sheet, `B${from}:B${to}`, '"יש,אין"')
  );

  row += 1;

  // קריטריונים מנוקדים. כשלכל הציונים הישירים אותו מקסימום, הוא נכתב בכותרת כמו במקור
  const scored = weighted.flatMap(({ stage, scored: items }) =>
    items.map((criterion) => ({ stage, criterion }))
  );
  const maxes = new Set(
    scored
      .filter(({ criterion }) => criterion.scoringMethod !== "RATIO")
      .map(({ criterion }) => criterion.maxScore)
  );
  const sharedMax =
    maxes.size === 1 && scored.every(({ criterion }) => criterion.scoringMethod !== "RATIO")
      ? [...maxes][0]
      : undefined;

  header(row, [
    "קריטריונים",
    "תשובות",
    sharedMax !== undefined ? `ציון (מקסימום ${sharedMax})` : "ציון",
    "מקסימום / יעד",
    "משקל בשלב",
  ]);
  row += 1;
  scored.forEach(({ stage, criterion }) => {
    const limit =
      criterion.scoringMethod === "RATIO"
        ? `יעד ${criterion.targetValue ?? ""}`
        : `מקסימום ${criterion.maxScore ?? ""}`;
    body(row, [
      nameWithGuide(criterion.name, criterion.descriptionGuide),
      "",
      "",
      limit,
      // המשקל של הקריטריון בתוך השלב, ושם השלב כדי להבחין בין קריטריונים באותו שם
      `${criterion.weightPercent ?? 0}% מתוך ${stage.name}`,
    ]);
    row += 1;
  });
  if (scored.length === 0) {
    body(row, ["אין קריטריונים מנוקדים במשרה הזו", "", "", "", ""]);
    row += 1;
  }

  body(row, ['סה"כ', "", "", "", ""]);
  sheet.getCell(row, 1).font = { name: "Calibri", size: 11, bold: true };
  row += 3;

  const summary = sheet.getCell(row, 1);
  summary.value = "סיכום למציע:";
  summary.font = { name: "Calibri", size: 11, bold: true };
}

// ===== גיליון 3: ערכי החלטה =====

function buildDecisionsSheet(workbook: ExcelJS.Workbook) {
  const sheet = workbook.addWorksheet("רשימת ערכי החלטה", {
    views: [{ rightToLeft: true }],
  });
  sheet.getColumn(1).width = 40;
  DECISION_VALUES.forEach((value, index) => {
    sheet.getCell(index + 1, 1).value = value;
  });
}

// ===== גיליון 4: פרטי המשרה =====

/**
 * מה שקבצי המשרד מחזיקים רק במכתב התיחור ובשם הקובץ: תפקיד, רמה, תעריף, שקלול ודרישת המנהל,
 * ומבנה השלבים שהגיליונות האחרים לא יכולים לייצג (מכסות, שיוך תנאי סף לשלב).
 * הייבוא קורא מכאן את הכותרת המדויקת (עם "/"), את השדות ואת המבנה, במקום לנחש.
 */
function buildDetailsSheet(
  workbook: ExcelJS.Workbook,
  position: Position,
  structure: StageStructure[],
  exportNotes: string[]
) {
  const sheet = workbook.addWorksheet("פרטי המשרה", {
    views: [{ rightToLeft: true }],
  });
  sheet.getColumn(1).width = 34;
  sheet.getColumn(2).width = 80;
  sheet.getColumn(3).width = 12;
  sheet.getColumn(4).width = 10;
  sheet.getColumn(5).width = 60;

  let row = 1;
  const valueCell = (column: number, value: ExcelJS.CellValue, numFmt?: string) => {
    const cell = sheet.getCell(row, column);
    cell.value = value ?? null;
    cell.border = BORDER;
    cell.alignment = { vertical: "top", horizontal: "right", wrapText: true };
    if (numFmt) cell.numFmt = numFmt;
  };
  const labelCell = (column: number, label: string) => {
    const cell = sheet.getCell(row, column);
    cell.value = label;
    cell.font = { name: "Calibri", size: 11, bold: true };
    cell.fill = fill(BLUE);
    cell.border = BORDER;
    cell.alignment = { vertical: "top", horizontal: "right" };
  };
  const line = (label: string, value: ExcelJS.CellValue, numFmt?: string) => {
    labelCell(1, label);
    valueCell(2, value, numFmt);
    row += 1;
  };
  const section = (title: string) => {
    row += 1;
    const cell = sheet.getCell(row, 1);
    cell.value = title;
    cell.font = { name: "Calibri", size: 12, bold: true };
    row += 1;
  };

  const role = position.takamRole;
  const edition = role
    ? role.edition === TAKAM_EDITION.edition
      ? `מהדורה ${role.edition} (הודעה ${TAKAM_EDITION.notice}, מכרז ${TAKAM_EDITION.tender})`
      : `מהדורה ${role.edition}`
    : null;

  line("כותרת", position.title);
  line('תפקיד לפי התכ"ם', role ? `${role.code} · ${role.name}` : null);
  line("אשכול", role ? `${role.clusterNumber} · ${role.clusterName}` : position.clusterCode ?? null);
  line("רמה", position.level ? LEVEL_LETTERS[position.level] : null);
  line('מהדורת התכ"ם', edition);
  line("תעריף מירבי", position.maxHourlyRate ?? null);
  line("היקף שעות חודשי", position.monthlyHours ?? null);
  line("משך התקשרות (חודשים)", position.durationMonths ?? null);
  line(
    "משקל עלות",
    fraction((position.costWeightPercent ?? DEFAULT_COST_WEIGHT_PERCENT) / 100),
    "0%"
  );
  line("ציון איכות מינימלי", position.minQualityScore ?? DEFAULT_MIN_QUALITY_SCORE);
  line("תיאור", position.description ?? null);

  // כל שדה בשורה משלו ובתווית של הטופס, כדי שהייבוא יחזיר את הדרישה בדיוק כפי שהייתה
  const request: Partial<ManagerRequest> = position.managerRequest ?? {};
  section("דרישת המנהל");
  (Object.keys(MANAGER_REQUEST_LABELS) as (keyof ManagerRequest)[]).forEach((field) => {
    const label = MANAGER_REQUEST_LABELS[field];
    const value = request[field];
    if (field === "requestDate" || field === "desiredStartDate") {
      line(label, value ? new Date(value as Date) : null, "dd/mm/yyyy");
    } else if (field === "workLocation") {
      line(label, request.workLocation ? WORK_LOCATION_LABELS[request.workLocation] : null);
    } else if (field === "qualityRequirements") {
      line(label, request.qualityRequirements?.join("\n") || null);
    } else {
      line(label, (value as string | number | undefined) ?? null);
    }
  });

  // שורה לכל שלב: שם, משקל, מכסה, והקריטריונים שלו (כולל תנאי סף בשלב עם משקל)
  section("מבנה השלבים");
  ["שלב", "שם השלב", "משקל (%)", "מכסה", "קריטריונים"].forEach((label, i) => labelCell(i + 1, label));
  row += 1;
  structure.forEach(({ stage, criteria }, index) => {
    const zeroWeight = (stage.weightPercent ?? 0) === 0;
    const criterionLines = criteria.map((criterion) => {
      if (criterion.type === "BOOLEAN") return `${STRUCTURE_THRESHOLD}${criterion.name}`;
      return `${zeroWeight ? STRUCTURE_OMITTED : STRUCTURE_SCORED}${criterion.name}`;
    });
    labelCell(1, `שלב ${index + 1}`);
    valueCell(2, stage.name);
    valueCell(3, stage.weightPercent ?? 0);
    valueCell(4, stage.quota ?? null);
    valueCell(5, criterionLines.join("\n") || null);
    row += 1;
  });
  if (exportNotes.length > 0) line("הערות היצוא", exportNotes.join("\n"));
}
