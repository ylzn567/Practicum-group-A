import { POSITION_LEVEL_LABELS } from "../../types/position";
import type { PositionLevel } from "../../types/position";
import type { TakamCatalogEdition, TakamRole, TakamSyncResult } from "../../types/takam";

// עזרים לתצוגת קטלוג התכ"ם: משותפים למסך הקטלוג ולעורך התפקיד

/** הרמות לפי הסדר, כדי שעמודות הטבלה ורשימות הרמות יופיעו תמיד א׳ עד ד׳ */
export const POSITION_LEVELS = Object.keys(POSITION_LEVEL_LABELS) as PositionLevel[];

/** תווית קצרה לכותרות עמודה ולתגיות, כשהמילה "רמה" כבר ברורה מההקשר */
export const LEVEL_SHORT_LABELS: Record<PositionLevel, string> = {
  LEVEL_A: "א׳",
  LEVEL_B: "ב׳",
  LEVEL_C: "ג׳",
  LEVEL_D: "ד׳",
};

export const sortLevels = (levels: PositionLevel[]) =>
  [...levels].sort((a, b) => POSITION_LEVELS.indexOf(a) - POSITION_LEVELS.indexOf(b));

/** "2026-09-24" -> "24.09.2026". בלי Date, כדי שאזור הזמן לא יזיז את היום */
export function formatCatalogDay(value: string): string {
  const [year, month, day] = value.slice(0, 10).split("-");
  return year && month && day ? `${day}.${month}.${year}` : value;
}

export const describeEdition = (edition: TakamCatalogEdition) =>
  `הודעת תכ״ם ${edition.notice}, מהדורה ${edition.edition}, בתוקף ${formatCatalogDay(
    edition.validFrom
  )}–${formatCatalogDay(edition.validTo)}, מכרז ${edition.tender}`;

export const describeSyncResult = (result: TakamSyncResult) =>
  `נוספו ${result.inserted} · הוחלפו ${result.replaced} · סומנו כלא פעילים ${result.deactivated} · ללא שינוי ${result.unchanged}`;

export interface TakamCluster {
  number: number;
  name: string;
}

/** האשכולות נגזרים מהתפקידים עצמם, כדי שמהדורה שמוסיפה אשכול לא תדרוש שינוי קוד */
export function clustersOf(roles: TakamRole[]): TakamCluster[] {
  const byNumber = new Map<number, string>();
  roles.forEach((role) => byNumber.set(role.clusterNumber, role.clusterName));
  return [...byNumber.entries()]
    .sort(([a], [b]) => a - b)
    .map(([number, name]) => ({ number, name }));
}

export const clusterLabel = (cluster: TakamCluster) => `${cluster.number} · ${cluster.name}`;

/** חיפוש חופשי במס"ד, בשם ובכינויים (למשל "DevOps") */
export function matchesSearch(role: TakamRole, term: string): boolean {
  const needle = term.trim().toLowerCase();
  if (!needle) return true;
  return [role.code, role.name, ...(role.aliases ?? [])].some((value) =>
    value.toLowerCase().includes(needle)
  );
}
