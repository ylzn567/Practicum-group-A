import ExcelJS from "exceljs";
import { Types } from "mongoose";
import { positionRepository } from "../models/position.model";
import { StageModel } from "../models/stage.model";
import { CriterionModel } from "../models/criterion.model";
import { TakamRoleModel } from "../models/takamRole.model";
import {
  DEFAULT_COST_WEIGHT_PERCENT,
  DEFAULT_DURATION_MONTHS,
  DEFAULT_MIN_QUALITY_SCORE,
  DEFAULT_MONTHLY_HOURS,
  MAX_COST_WEIGHT_PERCENT,
  MAX_MONTHLY_HOURS,
  MIN_COST_WEIGHT_PERCENT,
  MIN_QUALITY_SCORE_CEILING,
  MIN_QUALITY_SCORE_FLOOR,
  SUPPLIER_SITE_PREMIUM,
  THRESHOLD_STAGE_NAME,
  WORK_LOCATION_LABELS,
} from "../constants";
import { BadRequestError } from "../middleware/errorHandler";
import { MANAGER_REQUEST_LABELS, sanitizeManagerRequest } from "./managerRequest";
import { deletePositionCascade } from "./position.service";
import {
  applyTakamThresholds,
  ensureMandatoryStages,
  assertRateWithinTakam,
  buildTakamSnapshot,
  getActiveTakamRole,
  isMatchingTakamCriterion,
  matchTakamRole,
  maxAllowedRate,
  takamThresholdIssues,
} from "./takamPosition.service";
import {
  CriterionSource,
  ManagerRequest,
  Position,
  PositionLevel,
  TakamRole,
  TakamRoleSnapshot,
  WorkLocation,
} from "../types";

/**
 * יצירת משרה מקובץ מפ"ל (Excel).
 *
 * שני פורמטים נתמכים:
 *   "recruitment" — קובץ שהמערכת עצמה ייצאה. מזוהה לפי גיליון "פרטי המשרה", שבו גם
 *                   דרישת המנהל ומבנה השלבים (מכסות, שיוך תנאי סף), ולפי שורת הקבוצות
 *                   עם שמות השלבים ומשקליהם. לכן המבנה משוחזר במדויק.
 *   "office"      — קבצי המפ"ל המקוריים של המשרד. אין בהם שלבים מלבד שלושה משקלים
 *                   (ראיון / מבחן / עלות), ולכן השיוך הוא היוריסטי ומלווה באזהרות.
 *                   התפקיד והרמה מזוהים משם הקובץ מול קטלוג התכ"ם.
 */

export interface DraftCriterion {
  name: string;
  type: "BOOLEAN" | "SCORED";
  scoringMethod?: "RATIO" | "DIRECT";
  targetValue?: number;
  weightPercent?: number;
  maxScore?: number;
  descriptionGuide?: string;
  /** חלופות של תנאי סף ("תנאי סף(אחד מהם)" בגיליון השני) */
  options?: string[];
  source?: CriterionSource;
}

export interface DraftStage {
  name: string;
  order: number;
  weightPercent: number;
  quota?: number;
  criteria: DraftCriterion[];
}

/** שדות המשרה שהקובץ יכול לספק, בנוסף לכותרת ולרמה */
export interface MapalPositionFields {
  takamRoleCode?: string;
  costWeightPercent?: number;
  minQualityScore?: number;
  monthlyHours?: number;
  durationMonths?: number;
  maxHourlyRate?: number;
  description?: string;
  /** דרישת המנהל מגיליון "פרטי המשרה" (חלקית: המשרה נוצרת כטיוטה, והעריכה משלימה) */
  managerRequest?: Partial<ManagerRequest>;
}

export interface MapalDraft extends MapalPositionFields {
  format: "recruitment" | "office";
  title: string;
  level?: PositionLevel;
  stages: DraftStage[];
  warnings: string[];
}

const HEADER_SCAN_ROWS = 30;
const DEFAULT_MAX_SCORE = 10;
const INTERVIEW_STAGE = "ראיון";
const TEST_STAGE = "מבחן";
const MAX_STAGES = 20;
const MAX_CRITERIA_PER_STAGE = 60;
const MAX_OPTIONS = 30;
const LEVELS: PositionLevel[] = ["LEVEL_A", "LEVEL_B", "LEVEL_C", "LEVEL_D"];
const LEVEL_BY_LETTER: Record<string, PositionLevel> = {
  א: "LEVEL_A",
  ב: "LEVEL_B",
  ג: "LEVEL_C",
  ד: "LEVEL_D",
};

// כמו ביצוא (mapal.service.ts)
const DETAILS_SHEET = "פרטי המשרה";
const OPTIONS_SUFFIX = /\s*—\s*אחת מהחלופות\s*$/;
const OPTION_BULLET = /^•\s*/;
const STRUCTURE_SECTION = "מבנה השלבים";
const STRUCTURE_ROW = /^שלב\s+\d+$/;
const STRUCTURE_THRESHOLD = "תנאי סף:";
const STRUCTURE_SCORED = "ציון:";
const STRUCTURE_OMITTED = "לא בקובץ:";
const WORK_LOCATION_BY_LABEL = new Map(
  (Object.entries(WORK_LOCATION_LABELS) as [WorkLocation, string][]).map(([key, label]) => [label, key])
);

const DETAIL_HEADERS = ["מס הצעת מחיר", "חברה", "תז מועמד", "שם מועמד"];
// עמודות שיש בכל קובץ משרד ואין בהן מידע על המשרה, ולכן לא מזהירים עליהן
const SILENT_HEADERS = ["עמידה בציון מינימלי", "הערות"];

const EXPERIENCE_NAME = /ניסיון|נסיון/;
const isExperienceText = (text: string) => EXPERIENCE_NAME.test(text) && /שנ(ים|ות|תיים|ה)/.test(text);

// ===== עזרים =====

function cellText(cell: ExcelJS.Cell): string {
  // cell.text זורק שגיאה על תא ממוזג שהתא הראשי שלו ריק, למשל בלוק "סיכום למציע"
  try {
    return String(cell.text ?? "").replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

/** הטקסט עם מעברי השורה (השורה הראשונה היא השם, השאר הנחיה). רווחים בתוך שורה נשמרים */
function cellLines(cell: ExcelJS.Cell): string[] {
  let raw = "";
  try {
    raw = String(cell.text ?? "");
  } catch {
    return [];
  }
  return raw.split(/\r?\n/).map((line) => line.trim());
}

/** הטקסט כפי שנכתב, כולל רווחים בתחילת שורה, לשדות שהיצוא שלנו כותב (תיאור, דרישת המנהל) */
function cellRawText(cell: ExcelJS.Cell): string | undefined {
  try {
    return String(cell.text ?? "").replace(/\r\n?/g, "\n").trim() || undefined;
  } catch {
    return undefined;
  }
}

/** תאריך מתא: Date (תא בעיצוב תאריך), מספר סידורי של אקסל, או "dd/mm/yyyy" */
function cellDate(cell: ExcelJS.Cell): Date | undefined {
  const value = cell.value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  if (typeof value === "number") return new Date(Math.round((value - 25569) * 86400000));
  const match = cellText(cell).match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  if (!match) return undefined;
  const date = new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** מספר מהתא, גם כשהוא תוצאה של נוסחה (=1-B1-B2) או טקסט מספרי */
function cellNumber(cell: ExcelJS.Cell): number | null {
  const value = cell.value;
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "result" in value) {
    const result = (value as { result?: unknown }).result;
    return typeof result === "number" ? result : null;
  }
  if (typeof value === "string" && /^\s*\d+(\.\d+)?\s*$/.test(value)) return Number(value);
  return null;
}

/** טקסט חופשי מקובץ המשרד: בלי שורות של סימני פיסוק בלבד ובלי רווחים כפולים */
function cleanFreeText(cell: ExcelJS.Cell): string {
  return cellLines(cell)
    .map((line) => line.replace(/\s+/g, " ").replace(/^[,.\s]+/, "").trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .join(" ");
}

/** מנרמל רשימת מספרים לסכום 100 בדיוק (באלפיות), בלי שארית צפה */
function normalizeTo100(values: number[]): number[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (values.length === 0) return [];
  if (total <= 0) {
    const even = Math.floor(10000 / values.length) / 100;
    const result = values.map(() => even);
    result[result.length - 1] = round2(100 - even * (values.length - 1));
    return result;
  }
  const result = values.map((value) => round2((value / total) * 100));
  const diff = round2(100 - result.reduce((sum, value) => sum + value, 0));
  const largest = result.indexOf(Math.max(...result));
  result[largest] = round2(result[largest] + diff);
  return result;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** משקל כשבר (0.2) או כאחוז (20) */
const asPercent = (value: number) => round2(value <= 1 ? value * 100 : value);

function titleFromFileName(fileName: string): string {
  const base = fileName
    .replace(/\.[^.]+$/, "")
    .replace(/^מפל\s*[-–]?\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  return base || "משרה מיובאת";
}

function levelFromTitle(title: string): PositionLevel | undefined {
  const letter = title.match(/רמה\s*([אבגד])/)?.[1];
  return letter ? LEVEL_BY_LETTER[letter] : undefined;
}

function parseScoredHeader(rest: string): { name: string; weight?: number } {
  // "התרשמות כללית בראיון טלפוני. 20%"  ->  שם + 20
  const match = rest.match(/^(.*?)[\s.]*?(\d+(?:\.\d+)?)\s*%\s*$/);
  if (!match) return { name: rest.trim() };
  return { name: match[1].trim().replace(/\.$/, "").trim(), weight: Number(match[2]) };
}

const formatSplit = (items: { name: string; weight: number }[]) =>
  items.map((item) => `${item.name} ${round2(item.weight)}%`).join(", ");

/** להשוואת טקסטים מהקובץ מול הקטלוג: בלי פיסוק ורווחים */
const comparable = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

// ===== ניתוח הגיליון =====

interface ScoredColumn {
  column: number;
  name: string;
  weight?: number;
}

interface SheetInfo {
  thresholds: string[];
  scored: ScoredColumn[];
  /** שורות "משקל X" בבלוק שמעל הכותרות, באחוזים */
  weights: { label: string; value: number }[];
  minQualityScore?: number;
  maxHourlyRate?: number;
  groups: { start: number; end: number; label: string }[];
  /** כותרות שלא זוהו (בקובץ משרד: תאריכים, ציונים מחושבים וכו') */
  ignoredHeaders: string[];
  /** "ניסיון נדרש" בבלוק שמתחת לטבלה (מפ"ל מפתח רמה א) */
  experienceNote?: string;
}

function analyzeCandidatesSheet(sheet: ExcelJS.Worksheet): SheetInfo {
  let headerRow = -1;
  const scanLimit = Math.min(sheet.rowCount, HEADER_SCAN_ROWS);
  for (let r = 1; r <= scanLimit && headerRow === -1; r += 1) {
    sheet.getRow(r).eachCell((cell) => {
      if (cellText(cell) === "שם מועמד") headerRow = r;
    });
  }
  if (headerRow === -1) {
    throw new BadRequestError(
      'לא נמצאה שורת כותרות. הקובץ צריך לכלול עמודה בשם "שם מועמד" בגיליון הראשון.'
    );
  }

  // בלוק המשקלים: "משקל הראיון | 0.6", ובקובץ שלנו גם ציון מינימלי ותעריף מירבי
  const weights: SheetInfo["weights"] = [];
  let minQualityScore: number | undefined;
  let maxHourlyRate: number | undefined;
  let groupRow = -1;
  for (let r = 1; r < headerRow; r += 1) {
    const label = cellText(sheet.getCell(r, 1));
    const value = cellNumber(sheet.getCell(r, 2));
    if (label.startsWith("משקל") && value !== null) {
      weights.push({ label: label.replace(/^משקל\s*/, "").trim(), value: asPercent(value) });
    } else if (label.startsWith("ציון איכות מינימלי") && value !== null) {
      minQualityScore = value;
    } else if (label.startsWith("תעריף מירבי") && value !== null) {
      maxHourlyRate = value;
    } else if (r === headerRow - 1) {
      groupRow = r;
    }
  }

  // שורת קבוצות (רק בקבצים שהמערכת ייצאה, או "מענה הספק / צוות בדיקה" במשרד)
  const groups: SheetInfo["groups"] = [];
  if (groupRow !== -1) {
    const lastColumn = sheet.columnCount;
    const starts: { col: number; label: string }[] = [];
    for (let c = 1; c <= lastColumn; c += 1) {
      const cell = sheet.getCell(groupRow, c);
      if (cell.isMerged && cell.master.address !== cell.address) continue;
      const label = cellText(cell);
      if (label) starts.push({ col: c, label });
    }
    starts.forEach((item, index) => {
      groups.push({
        start: item.col,
        end: index + 1 < starts.length ? starts[index + 1].col - 1 : lastColumn,
        label: item.label,
      });
    });
  }

  const thresholds: string[] = [];
  const scored: ScoredColumn[] = [];
  const ignoredHeaders: string[] = [];
  const headers = sheet.getRow(headerRow);
  for (let c = 1; c <= sheet.columnCount; c += 1) {
    const text = cellText(headers.getCell(c));
    if (!text || text.startsWith("עמידה בתנאי סף") || DETAIL_HEADERS.includes(text)) continue;

    if (text.startsWith("תנאי סף")) {
      const afterColon = text.includes(":") ? text.split(":").slice(1).join(":").trim() : "";
      thresholds.push(afterColon || text);
    } else if (text.startsWith("ציון:")) {
      const parsed = parseScoredHeader(text.slice("ציון:".length));
      if (parsed.name) scored.push({ column: c, name: parsed.name, weight: parsed.weight });
    } else {
      ignoredHeaders.push(text);
    }
  }

  // מתחת לטבלה, במפ"ל מפתח רמה א: "ניסיון נדרש | אין חובה בניסיון"
  let experienceNote: string | undefined;
  for (let r = headerRow + 1; r <= sheet.rowCount && !experienceNote; r += 1) {
    const row = sheet.getRow(r);
    for (let c = 1; c < sheet.columnCount; c += 1) {
      if (cellText(row.getCell(c)).startsWith("ניסיון נדרש")) {
        experienceNote = cellText(row.getCell(c + 1)) || undefined;
        break;
      }
    }
  }

  return {
    thresholds,
    scored,
    weights,
    minQualityScore,
    maxHourlyRate,
    groups,
    ignoredHeaders,
    experienceNote,
  };
}

interface ScoredInfo {
  method: "RATIO" | "DIRECT";
  value: number;
  guide?: string;
}

interface Sheet2Info {
  /**
   * בקובץ שלנו: שורת שם לכל תנאי סף, ואחריה שורות "• חלופה".
   * רשימה לכל שם ולא ערך אחד, כי שני תנאי סף יכולים לשאת אותו שם (למשל עותק ערוך של תנאי מהתכ"ם),
   * והם נצרכים לפי הסדר, כמו העמודות בגיליון הראשון
   */
  thresholds: Map<string, { guide?: string; options: string[] }[]>;
  /** בקובץ משרד: כל שורה בבלוק "תנאי סף(אחד מהם)" היא חלופת השכלה */
  alternatives: string[];
  /** בקובץ שלנו: שיטת ניקוד ויעד לכל קריטריון, לפי "שלב + שם" ולפי שם בלבד */
  scored: Map<string, ScoredInfo>;
  /** בקובץ משרד: שורות "קריטריונים-תנאים נוספים", טקסט חופשי בלי משקל */
  rubric: string[];
  defaultMax?: number;
}

const scoredKey = (stage: string, name: string) => `${stage}\u0001${name}`;

/** "40% מתוך מבחן מקצועי", או בפורמט הישן "מבחן מקצועי (40%)" */
function stageOfWeightCell(text: string): string | undefined {
  const current = text.match(/^\d+(?:\.\d+)?%\s*מתוך\s*(.+)$/);
  if (current) return current[1].trim();
  return text.match(/^(.*?)\s*\(\d+(?:\.\d+)?%\)$/)?.[1].trim();
}

/**
 * גיליון 2 בנוי משני בלוקים: "תנאי סף" ואחריו "קריטריונים", עד שורת 'סה"כ'.
 * בקובץ שלנו לכל קריטריון יש שיטת ניקוד ויעד; בקובץ משרד יש רק טקסט חופשי ו"(מקסימום 5)".
 */
function analyzeInterviewSheet(workbook: ExcelJS.Workbook, ours: boolean): Sheet2Info {
  const info: Sheet2Info = {
    thresholds: new Map(),
    alternatives: [],
    scored: new Map(),
    rubric: [],
  };
  const sheet = workbook.getWorksheet("ניקוד ראיון מציע X") ?? workbook.worksheets[1];
  if (!sheet) return info;

  let section: "none" | "thresholds" | "criteria" | "done" = "none";
  let currentThreshold: { guide?: string; options: string[] } | undefined;

  for (let r = 1; r <= sheet.rowCount && section !== "done"; r += 1) {
    const row = sheet.getRow(r);
    const first = cellText(row.getCell(1));
    if (!first) continue;

    // שורות כותרת. "תנאי סף השכלה" בתוך הבלוק אינו כותרת, ולכן בודקים גם את "יש/אין"
    const isThresholdHeader =
      /^תנאי\s*סף/.test(first) && (section === "none" || cellText(row.getCell(2)) === "יש/אין");
    if (isThresholdHeader) {
      section = "thresholds";
      continue;
    }
    // "קריטריונים-יתנאים נוספים", "קריטריוניםתנאים נוספים" (שגיאות הקלדה במקור)
    if (/^קריטריונים/.test(first)) {
      section = "criteria";
      const max = cellText(row.getCell(3)).match(/מקסימום\s*(\d+(?:\.\d+)?)/);
      if (max) info.defaultMax = Number(max[1]);
      continue;
    }
    if (first.startsWith('סה"כ')) {
      section = "done";
      continue;
    }

    if (section === "thresholds") {
      if (!ours) {
        if (first !== "או") info.alternatives.push(cleanFreeText(row.getCell(1)));
        continue;
      }
      if (OPTION_BULLET.test(first)) {
        // הטקסט המקורי, בלי לכווץ רווחים, כדי שהחלופה תחזור בדיוק כמו בקטלוג
        currentThreshold?.options.push(
          cellLines(row.getCell(1)).join("\n").replace(OPTION_BULLET, "").trim()
        );
        continue;
      }
      const [nameLine, ...guideLines] = cellLines(row.getCell(1));
      const name = nameLine.replace(OPTIONS_SUFFIX, "").replace(/\s+/g, " ").trim();
      currentThreshold = { guide: guideLines.join("\n").trim() || undefined, options: [] };
      info.thresholds.set(name, [...(info.thresholds.get(name) ?? []), currentThreshold]);
    } else if (section === "criteria") {
      if (!ours) {
        const text = cleanFreeText(row.getCell(1));
        if (text) info.rubric.push(text);
        continue;
      }
      const [nameLine, ...guideLines] = cellLines(row.getCell(1));
      const name = nameLine.replace(/\s+/g, " ").trim();
      const limit = cellText(row.getCell(4));
      const max = limit.match(/^מקסימום\s*(\d+(?:\.\d+)?)/);
      const target = limit.match(/^יעד\s*(\d+(?:\.\d+)?)/);
      if (!name || (!max && !target)) continue;
      const scored: ScoredInfo = {
        method: max ? "DIRECT" : "RATIO",
        value: Number((max ?? target)![1]),
        guide: guideLines.join("\n").trim() || undefined,
      };
      const stage = stageOfWeightCell(cellText(row.getCell(5)));
      if (stage) info.scored.set(scoredKey(stage, name), scored);
      if (!info.scored.has(name)) info.scored.set(name, scored);
    }
  }

  return info;
}

/** שורה במבנה השלבים: שם, משקל, מכסה, ושורות "תנאי סף: X" / "ציון: X" / "לא בקובץ: X" */
interface StructureStage {
  name: string;
  weightPercent: number;
  quota?: number;
  thresholds: string[];
  scored: string[];
  omitted: string[];
}

type DetailsInfo = MapalPositionFields & {
  title?: string;
  level?: PositionLevel;
  /** ריק בקובץ שיוצא לפני שנוסף מבנה השלבים */
  structure: StructureStage[];
};

/** גיליון "פרטי המשרה" שהיצוא שלנו מוסיף: תווית בעמודה A וערך ב-B, ומבנה השלבים בעמודות A-E */
function analyzeDetailsSheet(workbook: ExcelJS.Workbook): DetailsInfo | null {
  const sheet = workbook.getWorksheet(DETAILS_SHEET);
  if (!sheet) return null;

  const values = new Map<string, ExcelJS.Cell>();
  const structure: StructureStage[] = [];
  let inStructure = false;
  sheet.eachRow((row) => {
    const label = cellText(row.getCell(1));
    if (label === STRUCTURE_SECTION) inStructure = true;
    if (inStructure && STRUCTURE_ROW.test(label)) {
      const name = cellText(row.getCell(2));
      if (!name) return;
      const lines = (cellRawText(row.getCell(5)) ?? "").split("\n").map((line) => line.trim());
      const after = (prefix: string) =>
        lines.filter((line) => line.startsWith(prefix)).map((line) => line.slice(prefix.length).trim());
      structure.push({
        name,
        weightPercent: cellNumber(row.getCell(3)) ?? 0,
        quota: cellNumber(row.getCell(4)) ?? undefined,
        thresholds: after(STRUCTURE_THRESHOLD),
        scored: after(STRUCTURE_SCORED),
        omitted: after(STRUCTURE_OMITTED),
      });
      return;
    }
    if (label) values.set(label, row.getCell(2));
  });
  const text = (label: string) => {
    const cell = values.get(label);
    return cell ? cellLines(cell).join("\n").trim() || undefined : undefined;
  };
  const raw = (label: string) => {
    const cell = values.get(label);
    return cell ? cellRawText(cell) : undefined;
  };
  const number = (label: string) => {
    const cell = values.get(label);
    return cell ? cellNumber(cell) ?? undefined : undefined;
  };

  const cost = number("משקל עלות");
  const letter = text("רמה")?.match(/[אבגד]/)?.[0];
  return {
    title: text("כותרת"),
    level: letter ? LEVEL_BY_LETTER[letter] : undefined,
    takamRoleCode: text('תפקיד לפי התכ"ם')?.match(/^\d+\.\d+/)?.[0],
    costWeightPercent: cost === undefined ? undefined : asPercent(cost),
    minQualityScore: number("ציון איכות מינימלי"),
    monthlyHours: number("היקף שעות חודשי"),
    durationMonths: number("משך התקשרות (חודשים)"),
    maxHourlyRate: number("תעריף מירבי"),
    description: raw("תיאור"),
    managerRequest: readManagerRequest(values),
    structure,
  };
}

/**
 * דרישת המנהל מהגיליון: שורה לכל שדה בתווית של הטופס (MANAGER_REQUEST_LABELS).
 * חלקית מטבעה: המשרה נוצרת כטיוטה, והשלמות נבדקת רק במעבר לוועדה
 */
function readManagerRequest(values: Map<string, ExcelJS.Cell>): Partial<ManagerRequest> | undefined {
  const request: Record<string, unknown> = {};
  (Object.entries(MANAGER_REQUEST_LABELS) as [keyof ManagerRequest, string][]).forEach(([field, label]) => {
    const cell = values.get(label);
    if (!cell) return;
    if (field === "requestDate" || field === "desiredStartDate") {
      request[field] = cellDate(cell);
    } else if (field === "numberOfProviders") {
      request[field] = cellNumber(cell) ?? undefined;
    } else if (field === "workLocation") {
      request[field] = WORK_LOCATION_BY_LABEL.get(cellText(cell));
    } else if (field === "qualityRequirements") {
      const lines = (cellRawText(cell) ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
      request[field] = lines.length > 0 ? lines : undefined;
    } else {
      request[field] = cellRawText(cell);
    }
  });

  // יצוא ישן: "מנהל מבקש" = "שם, תפקיד" ו"יחידה" בשורות משלהן
  const legacyManager = values.get("מנהל מבקש");
  if (legacyManager && request.managerName === undefined) {
    const [name, ...titleParts] = (cellRawText(legacyManager) ?? "").split(", ");
    request.managerName = name || undefined;
    request.managerTitle = titleParts.join(", ") || undefined;
  }
  const legacyUnit = values.get("יחידה");
  if (legacyUnit && request.requestingUnit === undefined) request.requestingUnit = cellRawText(legacyUnit);

  const entries = Object.entries(request).filter(([, value]) => value !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as Partial<ManagerRequest>) : undefined;
}

/** התפקידים הפעילים בקטלוג. בלי חיבור למסד אין זיהוי, אבל הניתוח עצמו ממשיך */
async function loadActiveRoles(): Promise<TakamRole[]> {
  try {
    return await TakamRoleModel.find({ active: true }).lean<TakamRole[]>();
  } catch {
    return [];
  }
}

/** ערך בטווח, ואם לא: הגבול הקרוב ואזהרה */
function clampWithWarning(
  value: number | undefined,
  min: number,
  max: number,
  describe: (value: number, clamped: number) => string,
  warnings: string[]
): number | undefined {
  if (value === undefined) return undefined;
  const clamped = Math.min(Math.max(value, min), max);
  if (clamped !== value) warnings.push(describe(value, clamped));
  return clamped;
}

// ===== בניית הטיוטה =====

export async function parseMapalFile(
  buffer: Buffer,
  fileName: string
): Promise<MapalDraft> {
  // xlsx הוא ארכיון zip, וכל zip מתחיל ב-"PK"
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new BadRequestError("הקובץ אינו קובץ Excel בפורמט xlsx. קבצי xls ישנים יש לשמור מחדש כ-xlsx.");
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new BadRequestError("לא הצלחנו לקרוא את הקובץ. ייתכן שהוא פגום.");
  }

  const sheet = workbook.getWorksheet("מועמדים") ?? workbook.worksheets[0];
  if (!sheet) throw new BadRequestError("בקובץ אין גיליונות.");

  const info = analyzeCandidatesSheet(sheet);
  const warnings: string[] = [];

  if (info.thresholds.length === 0 && info.scored.length === 0) {
    throw new BadRequestError(
      'לא נמצאו עמודות תנאי סף או ציון. הכותרות צריכות להתחיל ב-"תנאי סף" או ב-"ציון:".'
    );
  }

  // קובץ שלנו מזוהה לפי גיליון "פרטי המשרה", שהיצוא תמיד כותב. בלעדיו (קבצים ישנים) לפי
  // קבוצת שלב "<שם> (N%)": משרה בלי שלב מנוקד (למשל רק תנאי סף מהתכ"ם) אין לה קבוצה כזו
  const stageLabel = /^(.*?)\s*\((\d+(?:\.\d+)?)%\)\s*$/;
  const details = analyzeDetailsSheet(workbook);
  const isRecruitmentFormat = details !== null || info.groups.some((group) => stageLabel.test(group.label));
  const sheet2 = analyzeInterviewSheet(workbook, isRecruitmentFormat);

  const toCriterion = (
    column: ScoredColumn,
    weight: number | undefined,
    stageName: string
  ): DraftCriterion => {
    const known = sheet2.scored.get(scoredKey(stageName, column.name)) ?? sheet2.scored.get(column.name);
    if (known?.method === "RATIO") {
      return {
        name: column.name,
        type: "SCORED",
        scoringMethod: "RATIO",
        targetValue: known.value,
        weightPercent: weight,
        descriptionGuide: known.guide,
      };
    }
    return {
      name: column.name,
      type: "SCORED",
      scoringMethod: "DIRECT",
      maxScore: known?.value ?? sheet2.defaultMax ?? DEFAULT_MAX_SCORE,
      weightPercent: weight,
      descriptionGuide: known?.guide,
    };
  };

  const thresholdCriteria: DraftCriterion[] = info.thresholds.map((name) => {
    const known = sheet2.thresholds.get(name)?.shift();
    return {
      name,
      type: "BOOLEAN",
      descriptionGuide: known?.guide,
      ...(known && known.options.length > 0 ? { options: known.options } : {}),
    };
  });

  const stages: DraftStage[] = [];
  const blockWeightOf = (label: string): number | undefined =>
    info.weights.find((item) => item.label.replace(/^ה/, "") === label)?.value;

  if (isRecruitmentFormat) {
    // ===== קובץ של המערכת: השלבים והמשקלים כתובים בשורת הקבוצות =====
    // מבנה השלבים בגיליון הפרטים מחזיר גם שלבים בלי עמודות ציון, מכסות, ואת השלב שבו כל תנאי סף נמצא
    const structure = details?.structure ?? [];
    const structured: DraftStage[] = structure.map((item) => ({
      name: item.name,
      order: 0,
      weightPercent: item.weightPercent,
      quota: item.quota,
      criteria: [],
    }));
    stages.push(...structured);

    // weight חסר = עמודה בלי קבוצת שלב, ואז לא משנים משקל קיים
    const ensureStage = (name: string, weight: number | undefined, criterionName: string): DraftStage => {
      // בשמות כפולים: השלב שהמבנה משייך אליו את הקריטריון
      const index = structure.findIndex((item) => item.name === name && item.scored.includes(criterionName));
      let stage = index >= 0 ? structured[index] : stages.find((item) => item.name === name);
      if (!stage) {
        stage = { name, order: 0, weightPercent: weight ?? 0, criteria: [] };
        stages.push(stage);
      } else if (weight !== undefined && stage.weightPercent !== weight) {
        warnings.push(
          `משקל השלב "${name}" בשורת הקבוצות (${weight}%) שונה ממבנה השלבים בגיליון הפרטים (${stage.weightPercent}%). יובא המשקל משורת הקבוצות.`
        );
        stage.weightPercent = weight;
      }
      return stage;
    };

    // תנאי סף לפי סדר העמודות, כל אחד לשלב שהמבנה רושם לו
    const unplaced = [...thresholdCriteria];
    structure.forEach((item, index) =>
      item.thresholds.forEach((name) => {
        const at = unplaced.findIndex((criterion) => criterion.name === name);
        if (at >= 0) structured[index].criteria.push(...unplaced.splice(at, 1));
      })
    );
    if (unplaced.length > 0) {
      const target =
        stages.find((stage) => stage.name === THRESHOLD_STAGE_NAME) ??
        stages.find((stage) => stage.weightPercent === 0);
      if (target) target.criteria.push(...unplaced);
      else stages.unshift({ name: THRESHOLD_STAGE_NAME, order: 0, weightPercent: 0, criteria: unplaced });
      if (structure.length > 0) {
        warnings.push(
          `תנאי הסף ${unplaced.map((criterion) => `"${criterion.name}"`).join(", ")} לא מופיעים במבנה השלבים, ולכן שויכו לשלב "${target?.name ?? THRESHOLD_STAGE_NAME}".`
        );
      }
    }

    info.scored.forEach((column) => {
      const group = info.groups.find(
        (item) => column.column >= item.start && column.column <= item.end
      );
      const match = group ? group.label.match(stageLabel) : null;
      const stage = match
        ? ensureStage(match[1].trim(), Number(match[2]), column.name)
        : ensureStage(INTERVIEW_STAGE, undefined, column.name);
      stage.criteria.push(toCriterion(column, column.weight, stage.name));
    });

    // סדר הקריטריונים בכל שלב כמו במבנה (תנאי סף ומנוקדים מעורבבים כמו במשרה)
    structure.forEach((item, index) => {
      const order = [
        ...item.thresholds.map((name) => ({ type: "BOOLEAN", name })),
        ...item.scored.map((name) => ({ type: "SCORED", name })),
      ];
      // דירוג לפי מופע ולא לפי שם: שני קריטריונים באותו שם מקבלים כל אחד את המקום שלו
      const used = new Set<number>();
      const ranks = new Map<DraftCriterion, number>();
      for (const criterion of structured[index].criteria) {
        const at = order.findIndex(
          (entry, i) => !used.has(i) && entry.type === criterion.type && entry.name === criterion.name
        );
        if (at >= 0) used.add(at);
        ranks.set(criterion, at >= 0 ? at : order.length);
      }
      structured[index].criteria.sort((a, b) => ranks.get(a)! - ranks.get(b)!);
    });

    // מה שהיצוא לא יכול לייצג: מנוקד בשלב של 0% לא נכנס לגיליונות הניקוד
    const omitted = structure.flatMap((item) => item.omitted.map((name) => `"${name}" (${item.name})`));
    if (omitted.length > 0) {
      warnings.push(
        `קריטריונים מנוקדים בשלבים של 0% לא נכללו בקובץ, כי הם לא נכנסים לציון, ולכן לא יובאו: ${omitted.join(", ")}.`
      );
    }
    const missing = structure.flatMap((item, index) => {
      const inStage = structured[index].criteria;
      return [
        ...item.thresholds.filter((name) => !inStage.some((c) => c.type === "BOOLEAN" && c.name === name)),
        ...item.scored.filter((name) => !inStage.some((c) => c.type === "SCORED" && c.name === name)),
      ].map((name) => `"${name}" (${item.name})`);
    });
    if (missing.length > 0) {
      warnings.push(`קריטריונים שרשומים במבנה השלבים ולא נמצאו בגיליון המועמדים: ${missing.join(", ")}.`);
    }

    // בלוק המשקלים (שלב × איכות) צריך להתאים לאחוזים שבשורת הקבוצות אחרי נרמול לאיכות
    const weighted = stages.filter((stage) => stage.weightPercent > 0);
    const fromBlock = weighted.map((stage) => blockWeightOf(stage.name));
    if (weighted.length > 0 && fromBlock.every((value) => value !== undefined)) {
      const normalized = normalizeTo100(fromBlock as number[]);
      const contradicts = weighted.some(
        (stage, i) => Math.abs(stage.weightPercent - normalized[i]) > 0.5
      );
      if (contradicts) {
        warnings.push(
          `משקלי השלבים בראש הגיליון (${formatSplit(weighted.map((stage, i) => ({ name: stage.name, weight: normalized[i] })))}) ` +
            `סותרים את המשקלים בשורת הקבוצות (${formatSplit(weighted.map((stage) => ({ name: stage.name, weight: stage.weightPercent })))}). ` +
            `יובאו המשקלים משורת הקבוצות.`
        );
      }
    }
  } else {
    // ===== קובץ מקורי של המשרד: שיוך לשלב לפי מילת מפתח =====
    // "ראיון" נבדק לפני "מבחן": "ראיון פרונטלי + מבחן מקצועי בע"פ" הוא ראיון
    const interview: ScoredColumn[] = [];
    const test: ScoredColumn[] = [];
    info.scored.forEach((column) => {
      const isTest = !column.name.includes("ראיון") && column.name.includes("מבחן");
      (isTest ? test : interview).push(column);
    });

    if (info.scored.length > 0) {
      warnings.push(
        `שויכו לשלב לפי מילת מפתח: קריטריונים שמכילים "ראיון" לשלב ראיון, אחרת קריטריונים שמכילים "מבחן" לשלב מבחן, וכל השאר (למשל המלצות) לשלב ראיון. מומלץ לעבור על השיוך.`
      );
    }

    const groups: { name: string; columns: ScoredColumn[] }[] = [
      { name: INTERVIEW_STAGE, columns: interview },
      { name: TEST_STAGE, columns: test },
    ].filter((group) => group.columns.length > 0);

    // משקל כל שלב: מהבלוק שבראש הגיליון, ואם חסר, לפי סכום אחוזי הקריטריונים שלו.
    // משקלי השלבים מנורמלים ל-100% של האיכות, ומשקל העלות נשמר בנפרד על המשרה
    const columnSums = groups.map((group) =>
      group.columns.reduce((sum, column) => sum + (column.weight ?? 0), 0)
    );
    const fromBlock = groups.map((group) => blockWeightOf(group.name));
    const stageWeights = normalizeTo100(
      groups.map((_, index) => fromBlock[index] ?? columnSums[index])
    );

    const allColumnsWeighted = info.scored.every((column) => column.weight !== undefined);
    if (fromBlock.some((value) => value !== undefined) && allColumnsWeighted && groups.length > 1) {
      const bySums = normalizeTo100(columnSums);
      if (groups.some((_, i) => Math.abs(stageWeights[i] - bySums[i]) > 0.5)) {
        warnings.push(
          `משקלי השלבים בראש הגיליון (${formatSplit(groups.map((group, i) => ({ name: group.name, weight: stageWeights[i] })))}) ` +
            `סותרים את סכומי האחוזים בכותרות העמודות (${formatSplit(groups.map((group, i) => ({ name: group.name, weight: bySums[i] })))}). ` +
            `יובאו המשקלים מראש הגיליון. אם הכוונה הייתה לאחוזים שבעמודות, יש לתקן את משקלי השלבים.`
        );
      }
    }

    if (thresholdCriteria.length > 0) {
      stages.push({
        name: THRESHOLD_STAGE_NAME,
        order: 0,
        weightPercent: 0,
        criteria: thresholdCriteria,
      });
    }

    groups.forEach((group, index) => {
      const allHaveWeight = group.columns.every((column) => column.weight !== undefined);
      if (!allHaveWeight && group.columns.length > 1) {
        warnings.push(`בשלב "${group.name}" חלק מהקריטריונים בלי אחוז, ולכן המשקל חולק שווה בשווה.`);
      }
      const criteriaWeights = normalizeTo100(
        group.columns.map((column) => (allHaveWeight ? column.weight! : 1))
      );
      const sumBefore = columnSums[index];
      if (allHaveWeight && Math.abs(sumBefore - 100) > 0.01 && group.columns.length > 0) {
        warnings.push(
          `בשלב "${group.name}" אחוזי הקריטריונים בקובץ מסתכמים ל-${round2(sumBefore)}%, ולכן נורמלו ל-100%.`
        );
      }

      stages.push({
        name: group.name,
        order: 0,
        weightPercent: stageWeights[index],
        criteria: group.columns.map((column, i) => toCriterion(column, criteriaWeights[i], group.name)),
      });
    });

    applyOfficeSheet2(stages, thresholdCriteria, sheet2, info, warnings);

    const ignored = info.ignoredHeaders.filter((header) => !SILENT_HEADERS.includes(header));
    if (ignored.length > 0) {
      warnings.push(
        `עמודות שממולאות לכל מועמד או מחושבות לא יובאו: ${ignored.map((header) => `"${header}"`).join(", ")}. ` +
          `המפ"ל שהמערכת מייצאת מחשב את ציון האיכות, ציון העלות והציון הכולל בנוסחאות.`
      );
    }
  }

  if (stages.length === 0) {
    throw new BadRequestError("לא נמצא בקובץ אף שלב או קריטריון לייבוא.");
  }

  stages.forEach((stage, index) => {
    stage.order = index + 1;
  });

  // בדיקות סכום בקובץ של המערכת (בקובץ משרד הנרמול כבר דאג לזה)
  if (isRecruitmentFormat) {
    const stageTotal = round2(stages.reduce((sum, stage) => sum + stage.weightPercent, 0));
    if (stageTotal !== 100) {
      warnings.push(`משקלי השלבים בקובץ מסתכמים ל-${stageTotal}% ולא ל-100%.`);
    }
    stages.forEach((stage) => {
      const scored = stage.criteria.filter((criterion) => criterion.type === "SCORED");
      const sum = round2(scored.reduce((total, criterion) => total + (criterion.weightPercent ?? 0), 0));
      if (scored.length > 0 && sum !== 100) {
        warnings.push(`בשלב "${stage.name}" משקלי הקריטריונים מסתכמים ל-${sum}% ולא ל-100%.`);
      }
    });
  }

  const missingMax =
    info.scored.length > 0 &&
    info.scored.some((column) => !sheet2.scored.has(column.name)) &&
    sheet2.defaultMax === undefined;
  if (missingMax) {
    warnings.push(
      `לא נמצא ציון מרבי בקובץ, ולכן קריטריונים מנוקדים הוגדרו כציון ישיר עם מקסימום ${DEFAULT_MAX_SCORE}.`
    );
  }

  // ===== שדות המשרה: מגיליון "פרטי המשרה" אם יש, אחרת מבלוק המשקלים ומשם הקובץ =====
  const title = details?.title || titleFromFileName(fileName);
  const level = details?.level ?? levelFromTitle(title);

  const costWeightPercent = clampWithWarning(
    details?.costWeightPercent ?? blockWeightOf("עלות"),
    MIN_COST_WEIGHT_PERCENT,
    MAX_COST_WEIGHT_PERCENT,
    (value, clamped) =>
      `משקל העלות בקובץ (${value}%) מחוץ לטווח המותר ${MIN_COST_WEIGHT_PERCENT}-${MAX_COST_WEIGHT_PERCENT}% ` +
      `(משקל האיכות לכל היותר ${100 - MIN_COST_WEIGHT_PERCENT}%, סעיף 5.6.11), ולכן נקבע ל-${clamped}%.`,
    warnings
  );
  const minQualityScore = clampWithWarning(
    details?.minQualityScore ?? info.minQualityScore,
    MIN_QUALITY_SCORE_FLOOR,
    MIN_QUALITY_SCORE_CEILING,
    (value, clamped) =>
      `ציון האיכות המינימלי בקובץ (${value}) מחוץ לטווח ${MIN_QUALITY_SCORE_FLOOR}-${MIN_QUALITY_SCORE_CEILING} (סעיף 5.6.12), ולכן נקבע ל-${clamped}.`,
    warnings
  );

  const roles = await loadActiveRoles();
  const takam = detectTakamRole(details?.takamRoleCode, title, level, roles, warnings);

  // תנאי סף שנוצרו מהקטלוג ביצוא קודם חוזרים כתנאי תכ"ם, כדי שלא יסומנו כדורשים אישור.
  // רק כשהם זהים למה שהקטלוג מייצר לתפקיד ולרמה שזוהו: שם בלבד אפשר לערוך בקובץ או להעתיק מתפקיד אחר
  if (takam.snapshot) {
    const snapshot = takam.snapshot;
    const all = stages.flatMap((stage) => stage.criteria);
    // הבדיקה רואה כל תנאי בשם של תנאי תכ"ם כמועמד, כדי שההודעה תבחין בין "חסר" ל"לא תואם"
    const issues = takamThresholdIssues(
      all.map((criterion) => ({ ...criterion, source: "TAKAM" as const })),
      snapshot
    );
    all.forEach((criterion) => {
      if (isMatchingTakamCriterion(criterion, snapshot)) criterion.source = "TAKAM";
      else delete criterion.source;
    });
    if (isRecruitmentFormat && issues.length > 0) {
      warnings.push(
        `תנאי הסף בקובץ אינם בדיוק תנאי התכ"ם לתפקיד ${snapshot.code} ברמה שזוהתה (${issues.join("; ")}), ולכן לא סומנו כתנאי תכ"ם. ` +
          `לפי סעיף 5.6.5 מומלץ להחליף אותם בתנאי התכ"ם.`
      );
    }
  }

  const maxHourlyRate = details?.maxHourlyRate ?? info.maxHourlyRate;
  const managerRequest = details?.managerRequest;
  if (takam.snapshot) {
    if (!isRecruitmentFormat) compareWithTakam(thresholdCriteria, takam.snapshot, warnings);
    // אותה תקרה שהיצירה אוכפת: באתר הספק בתוספת, לפי מקום מתן השירות שבדרישת המנהל
    const cap = maxAllowedRate(takam.snapshot, managerRequest?.workLocation);
    if (maxHourlyRate !== undefined && maxHourlyRate > cap) {
      const premium =
        managerRequest?.workLocation === "SUPPLIER_SITE" ? `, כולל תוספת ${SUPPLIER_SITE_PREMIUM} ₪ לאתר ספק` : "";
      const hint =
        managerRequest?.workLocation === undefined && maxHourlyRate <= cap + SUPPLIER_SITE_PREMIUM
          ? ` תוספת אתר ספק (${SUPPLIER_SITE_PREMIUM} ₪) מותרת רק כשמקום מתן השירות בדרישת המנהל הוא "${WORK_LOCATION_LABELS.SUPPLIER_SITE}", ולכן יש להוריד את התעריף לפני היצירה ולהעלות אותו אחרי השלמת הדרישה.`
          : " יש להוריד אותו לפני היצירה.";
      warnings.push(
        `התעריף המירבי בקובץ (${maxHourlyRate} ₪) גבוה מהתעריף המותר בתכ"ם (${cap} ₪${premium}).${hint}`
      );
    }
  }

  return {
    format: isRecruitmentFormat ? "recruitment" : "office",
    title,
    level,
    stages,
    warnings,
    takamRoleCode: takam.code,
    costWeightPercent,
    minQualityScore,
    monthlyHours: details?.monthlyHours,
    durationMonths: details?.durationMonths,
    maxHourlyRate,
    description: details?.description,
    managerRequest,
  };
}

/**
 * גיליון 2 של קובץ משרד: חלופות ההשכלה הופכות לחלופות של תנאי סף ההשכלה,
 * שורות ניסיון הופכות להנחיה של תנאי סף הניסיון, והשאר להנחיית הניקוד של הראיון.
 */
function applyOfficeSheet2(
  stages: DraftStage[],
  thresholds: DraftCriterion[],
  sheet2: Sheet2Info,
  info: SheetInfo,
  warnings: string[]
) {
  const education =
    thresholds.find((criterion) => criterion.name.includes("השכלה")) ?? thresholds[0];
  const experience = thresholds.find(
    (criterion) => criterion !== education && EXPERIENCE_NAME.test(criterion.name)
  );

  const alternatives = sheet2.alternatives.filter(Boolean);
  if (alternatives.length > 0 && education) {
    education.options = alternatives;
  } else if (alternatives.length > 0) {
    warnings.push(
      `בגיליון השני יש חלופות של תנאי סף (${alternatives.length}), אבל בגיליון הראשון אין עמודת תנאי סף, ולכן הן לא יובאו.`
    );
  }

  // שורות הניסיון נשארות גם בהנחיית הניקוד של הראיון: כשתנאי הסף מוחלפים בתנאי התכ"ם
  // ההנחיה של תנאי הניסיון נמחקת איתו, ודרישת הניסיון של המנהל היא ממילא תנאי איכות (סעיף 5.6.5)
  const experienceRows = experience ? sheet2.rubric.filter(isExperienceText) : [];
  const rubricRows = sheet2.rubric;
  const interview = stages.find((stage) => stage.name === INTERVIEW_STAGE) ??
    stages.find((stage) => stage.weightPercent > 0);
  const target = interview?.criteria.find((criterion) => criterion.type === "SCORED");
  if (experience) {
    const guide = experienceRows.length > 0 ? experienceRows.join("\n") : info.experienceNote;
    if (guide) experience.descriptionGuide = guide;
    if (experienceRows.length > 0) {
      const kept = target
        ? `ונשארו גם בהנחיית הניקוד של "${target.name}", כך שהן לא יאבדו אם תנאי הסף יוחלפו בתנאי התכ"ם. `
        : `ואין קריטריון מנוקד שישמור אותן, ולכן הן יאבדו אם תנאי הסף יוחלפו בתנאי התכ"ם. `;
      warnings.push(
        `שורות הניסיון מהגיליון השני (${experienceRows.length}) הועתקו להנחיה של "${experience.name}", ${kept}` +
          `לפי התכ"ם תנאי הניסיון נקבע לפי התפקיד והרמה; דרישת ניסיון נוספת של המנהל היא תנאי איכות בלבד (סעיף 5.6.5).`
      );
    }
  }

  if (rubricRows.length > 0) {
    if (target) {
      target.descriptionGuide = rubricRows.join("\n");
      warnings.push(
        `השורות של "קריטריונים - תנאים נוספים" מהגיליון השני (${rubricRows.length}) יובאו כהנחיית הניקוד של "${target.name}" בשלב ${interview!.name}. ` +
          `אם הן קריטריונים נפרדים עם משקל משלהם, יש לפצל אותן.`
      );
    } else {
      warnings.push(
        `השורות של "קריטריונים - תנאים נוספים" מהגיליון השני (${rubricRows.length}) לא יובאו, כי אין קריטריון מנוקד לשייך אליו.`
      );
    }
  }
}

/** תפקיד התכ"ם: מגיליון פרטי המשרה, או לפי השם שבכותרת (התאמה לשם או לכינוי בקטלוג) */
function detectTakamRole(
  codeFromFile: string | undefined,
  title: string,
  level: PositionLevel | undefined,
  roles: TakamRole[],
  warnings: string[]
): { code?: string; snapshot?: TakamRoleSnapshot } {
  if (roles.length === 0) return { code: codeFromFile };

  let role: TakamRole | undefined;
  if (codeFromFile) {
    role = roles.find((item) => item.code === codeFromFile);
    if (!role) {
      warnings.push(
        `התפקיד ${codeFromFile} שבקובץ לא קיים בהודעת התכ"ם הנוכחית. יש לבחור תפקיד אחר לפני היצירה.`
      );
      return {};
    }
  } else {
    role = matchTakamRole(title, roles);
    if (!role) {
      warnings.push(`לא זוהה תפקיד מהתכ"ם לפי הכותרת "${title}". יש לבחור תפקיד ורמה.`);
      return {};
    }
    warnings.push(`זוהה תפקיד התכ"ם ${role.code} ${role.name} לפי הכותרת. יש לוודא שזה התפקיד הנכון.`);
  }

  if (!level) {
    warnings.push(`לא זוהתה רמה בכותרת. יש לבחור רמה לתפקיד ${role.code} ${role.name}.`);
    return { code: role.code };
  }
  if (!role.levels.some((item) => item.level === level)) {
    warnings.push(
      `לתפקיד ${role.code} ${role.name} אין בתכ"ם את הרמה שזוהתה בכותרת. יש לבחור רמה אחרת.`
    );
    return { code: role.code };
  }
  return { code: role.code, snapshot: buildTakamSnapshot(role, level) };
}

/** בקבצי המשרד חלופות ההשכלה הן רשימה גנרית, ולא תמיד של התפקיד עצמו */
function compareWithTakam(
  thresholds: DraftCriterion[],
  snapshot: TakamRoleSnapshot,
  warnings: string[]
) {
  const education = thresholds.find((criterion) => criterion.name.includes("השכלה"));
  const fromFile = new Set((education?.options ?? []).map(comparable));
  const fromCatalog = new Set(snapshot.educationOptions.map(comparable));
  const missing = [...fromCatalog].filter((text) => !fromFile.has(text)).length;
  const extra = [...fromFile].filter((text) => !fromCatalog.has(text)).length;
  if (missing > 0 || extra > 0) {
    warnings.push(
      `חלופות ההשכלה בקובץ שונות מהתכ"ם לתפקיד ${snapshot.code} (בקובץ ואינן בתכ"ם: ${extra}, בתכ"ם וחסרות בקובץ: ${missing}). ` +
        `לפי סעיף 5.6.5 תנאי הסף נקבעים רק לפי התכ"ם, ולכן מומלץ להחליף את תנאי הסף בתנאי התכ"ם.`
    );
  }
}

// ===== יצירת המשרה מהטיוטה =====

export interface ImportRequest extends MapalPositionFields {
  title: string;
  categoryId?: string;
  level?: PositionLevel;
  stages: DraftStage[];
  /** תנאי סף ההשכלה והניסיון מהקובץ מוחלפים בתנאי הסף של התפקיד בקטלוג */
  replaceThresholdsWithTakam?: boolean;
}

function assertString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new BadRequestError(`יש להזין ${label}`);
  }
  return value.trim();
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new BadRequestError(`${label} חייב להיות טקסט`);
  return value.trim() || undefined;
}

function optionalNumber(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new BadRequestError(`${label} חייב להיות מספר`);
  }
  return value;
}

function numberInRange(value: unknown, label: string, min: number, max: number): number | undefined {
  const result = optionalNumber(value, label);
  if (result !== undefined && (result < min || result > max)) {
    throw new BadRequestError(`${label} חייב להיות בין ${min} ל-${max}`);
  }
  return result;
}

function sanitizeOptions(value: unknown, criterionName: string): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > MAX_OPTIONS) {
    throw new BadRequestError(`רשימת החלופות של "${criterionName}" לא תקינה`);
  }
  const options = value.map((option) => (typeof option === "string" ? option.trim() : "")).filter(Boolean);
  return options.length > 0 ? options : undefined;
}

// תנאי הסף שהתכ"ם מגדיר. ממילא יוחלפו בתנאים מהקטלוג
const TAKAM_THRESHOLD_NAME = /השכלה|ניסיון|נסיון/;

export async function createPositionFromDraft(
  input: ImportRequest
): Promise<Position> {
  const title = assertString(input?.title, "כותרת המשרה");
  if (!Array.isArray(input.stages) || input.stages.length === 0) {
    throw new BadRequestError("אין שלבים ליצירה");
  }
  if (input.stages.length > MAX_STAGES) {
    throw new BadRequestError(`מספר השלבים חורג מ-${MAX_STAGES}`);
  }
  if (input.level !== undefined && !LEVELS.includes(input.level)) {
    throw new BadRequestError("רמה לא תקינה");
  }

  // תפקיד מהקטלוג: העותק נבנה בשרת, והתעריף נבדק מולו
  const takamRoleCode = optionalString(input.takamRoleCode, 'קוד תפקיד התכ"ם');
  let snapshot: TakamRoleSnapshot | undefined;
  if (takamRoleCode) {
    snapshot = buildTakamSnapshot(await getActiveTakamRole(takamRoleCode), input.level);
  }
  const replaceThresholds = input.replaceThresholdsWithTakam === true;
  if (replaceThresholds && !snapshot) {
    throw new BadRequestError('כדי להחליף את תנאי הסף בתנאי התכ"ם יש לבחור תפקיד ורמה');
  }

  const costWeightPercent =
    numberInRange(input.costWeightPercent, "משקל העלות", MIN_COST_WEIGHT_PERCENT, MAX_COST_WEIGHT_PERCENT) ??
    DEFAULT_COST_WEIGHT_PERCENT;
  const minQualityScore =
    numberInRange(input.minQualityScore, "ציון האיכות המינימלי", MIN_QUALITY_SCORE_FLOOR, MIN_QUALITY_SCORE_CEILING) ??
    DEFAULT_MIN_QUALITY_SCORE;
  const monthlyHours = numberInRange(input.monthlyHours, "היקף שעות חודשי", 1, MAX_MONTHLY_HOURS);
  const durationMonths = numberInRange(input.durationMonths, "משך ההתקשרות", 1, 120);
  // דרישת המנהל מגיליון "פרטי המשרה" (קובץ שלנו). חלקית זה בסדר: המשרה נוצרת כטיוטה,
  // והשלמות נבדקת במעבר לוועדה. מקום מתן השירות קובע את תוספת אתר הספק בתקרת התעריף
  const managerRequest =
    input.managerRequest === undefined || input.managerRequest === null
      ? {}
      : sanitizeManagerRequest(input.managerRequest);
  let maxHourlyRate = optionalNumber(input.maxHourlyRate, "התעריף המירבי");
  if (snapshot) {
    maxHourlyRate ??= snapshot.maxHourlyRate;
    assertRateWithinTakam(maxHourlyRate, snapshot, managerRequest.workLocation);
  }
  const description = optionalString(input.description, "התיאור");

  // ולידציה מלאה לפני שנוגעים במסד, כדי שרוב הכשלים לא ידרשו rollback
  const stages = input.stages.map((stage, index) => {
    const name = assertString(stage.name, `שם שלב ${index + 1}`);
    if (!Array.isArray(stage.criteria) || stage.criteria.length > MAX_CRITERIA_PER_STAGE) {
      throw new BadRequestError(`רשימת הקריטריונים בשלב "${name}" לא תקינה`);
    }
    return {
      name,
      order: index + 1,
      weightPercent: optionalNumber(stage.weightPercent, `משקל השלב "${name}"`) ?? 0,
      quota: optionalNumber(stage.quota, `מכסת השלב "${name}"`),
      criteria: stage.criteria
        .map((criterion) => {
          if (!criterion || typeof criterion !== "object") {
            throw new BadRequestError(`קריטריון לא תקין בשלב "${name}"`);
          }
          if (criterion.type !== "BOOLEAN" && criterion.type !== "SCORED") {
            throw new BadRequestError(`סוג קריטריון לא תקין בשלב "${name}"`);
          }
          if (
            criterion.scoringMethod !== undefined &&
            criterion.scoringMethod !== "RATIO" &&
            criterion.scoringMethod !== "DIRECT"
          ) {
            throw new BadRequestError(`שיטת ניקוד לא תקינה בשלב "${name}"`);
          }
          const criterionName = assertString(criterion.name, `שם קריטריון בשלב "${name}"`);
          const sanitized = {
            name: criterionName,
            type: criterion.type,
            scoringMethod: criterion.scoringMethod,
            targetValue: optionalNumber(criterion.targetValue, "ערך יעד"),
            weightPercent: optionalNumber(criterion.weightPercent, "משקל קריטריון"),
            maxScore: optionalNumber(criterion.maxScore, "ציון מרבי"),
            descriptionGuide:
              typeof criterion.descriptionGuide === "string" ? criterion.descriptionGuide : undefined,
            options:
              criterion.type === "BOOLEAN" ? sanitizeOptions(criterion.options, criterionName) : undefined,
          };
          // לא סומכים על source מהלקוח: "TAKAM" נשאר רק כשהתנאי זהה למה שהקטלוג מייצר לתפקיד
          // ולרמה שנבחרו. אחרת (תפקיד אחר, חלופות שנערכו) זה תנאי סף ידני שדורש אישור, וצריך להיראות ככזה
          const isTakam =
            snapshot !== undefined && criterion.source === "TAKAM" && isMatchingTakamCriterion(sanitized, snapshot);
          return { ...sanitized, source: isTakam ? ("TAKAM" as const) : undefined };
        })
        .filter(
          (criterion) =>
            !(replaceThresholds && criterion.type === "BOOLEAN" && TAKAM_THRESHOLD_NAME.test(criterion.name))
        ),
    };
  });

  if (input.categoryId && !Types.ObjectId.isValid(input.categoryId)) {
    throw new BadRequestError("סוג המשרה לא תקין");
  }

  // דרישת המנהל לא חייבת להיות שלמה כאן: המשרה נוצרת כטיוטה, ומסך העריכה נפתח כדי להשלים אותה
  const position = await positionRepository.add({
    title,
    categoryId: input.categoryId ? new Types.ObjectId(input.categoryId) : undefined,
    level: input.level,
    clusterCode: snapshot ? String(snapshot.clusterNumber) : undefined,
    roleCode: snapshot?.code,
    takamRole: snapshot,
    description,
    // קובץ משרד לא מכיל שעות ומשך התקשרות, ולכן מתחילים מברירות המחדל כמו בטופס
    monthlyHours: monthlyHours ?? DEFAULT_MONTHLY_HOURS,
    durationMonths: durationMonths ?? DEFAULT_DURATION_MONTHS,
    maxHourlyRate,
    costWeightPercent,
    minQualityScore,
    managerRequest:
      Object.keys(managerRequest).length > 0 ? (managerRequest as ManagerRequest) : undefined,
    status: "DRAFT",
  });
  const positionId = (position as Position & { _id: Types.ObjectId })._id;

  try {
    for (const stage of stages) {
      const created = await StageModel.create({
        positionId,
        name: stage.name,
        order: stage.order,
        weightPercent: stage.weightPercent,
        quota: stage.quota,
      });
      if (stage.criteria.length > 0) {
        await CriterionModel.insertMany(
          stage.criteria.map((criterion) => ({ ...criterion, stageId: created._id }))
        );
      }
    }
    if (replaceThresholds && snapshot) await applyTakamThresholds(positionId, snapshot);
    // כל משרה מתחילה בשלבי החובה: תנאי סף, ואז השכלה
    else await ensureMandatoryStages(positionId);
  } catch (err) {
    // אין טרנזקציות ב-Mongo המקומי, ולכן מנקים ידנית כדי לא להשאיר משרה חצי-יצורה
    await deletePositionCascade(String(positionId));
    throw err;
  }

  return position;
}
