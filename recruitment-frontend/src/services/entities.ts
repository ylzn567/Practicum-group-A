import type { Company } from "../types/company";
import type { JobCategory } from "../types/jobCategory";
import type { MapalDraft, MapalImportRequest } from "../types/mapalImport";
import type { Position, PositionInput } from "../types/position";
import type { TakamCatalogInfo, TakamRole, TakamSyncResult } from "../types/takam";
import type { Criterion, Stage } from "../types/stage";
import { apiRequest, downloadFile, uploadFile } from "./api";
import { createCrudService } from "./crud";

// ===== CRUD לכל אוסף של קבוצה א׳ =====
export const positionsApi = createCrudService<Position>("/positions");
export const stagesApi = createCrudService<Stage>("/stages");
export const criteriaApi = createCrudService<Criterion>("/criteria");
export const categoriesApi = createCrudService<JobCategory>("/job-categories");
export const companiesApi = createCrudService<Company>("/companies");
export const takamRolesApi = createCrudService<TakamRole>("/takam-roles");

/** יצירה או עדכון של משרה. נפרד מ-positionsApi כי הגוף כולל takamRoleCode, שאינו שדה של המשרה */
export const savePosition = (positionId: string | undefined, data: PositionInput) =>
  positionId
    ? apiRequest<Position>(`/positions/${positionId}`, { method: "PUT", body: data })
    : apiRequest<Position>("/positions", { method: "POST", body: data });

/** יוצר מחדש את תנאי הסף של המשרה מהעותק שנשמר עליה (למשל אחרי שנמחקו). רק לפני הפרסום */
export const restoreTakamThresholds = (positionId: string) =>
  apiRequest<void>(`/positions/${positionId}/takam-thresholds`, { method: "POST" });

// ===== קטלוג התכ"ם =====

/** המהדורה שבשרת ומספר התפקידים */
export const getTakamInfo = () => apiRequest<TakamCatalogInfo>("/takam-roles/info");

/** תפקידים פעילים, ממוינים לפי מס"ד (2.3 לפני 2.11) */
export async function getActiveTakamRoles(): Promise<TakamRole[]> {
  const roles = await takamRolesApi.getAll({ active: "true" });
  return [...roles].sort(compareTakamCodes);
}

export const compareTakamCodes = (a: { code: string }, b: { code: string }) => {
  const [aCluster, aRole] = a.code.split(".").map(Number);
  const [bCluster, bRole] = b.code.split(".").map(Number);
  return aCluster - bCluster || aRole - bRole;
};

/** טוען מחדש את הקטלוג מקובץ הנתונים בשרת. force = גם תפקידים שנערכו ידנית באותה מהדורה */
export const syncTakamCatalog = (force: boolean) =>
  apiRequest<TakamSyncResult>("/takam-roles/sync", { method: "POST", body: { force } });

/** מחזיר תפקיד אחד לנוסח שבהודעת התכ"ם (מבטל עריכה ידנית) */
export const resetTakamRole = (roleId: string) =>
  apiRequest<TakamRole>(`/takam-roles/${roleId}/reset`, { method: "POST" });

// ===== מפ"ל =====

/** מוריד את קובץ המפ"ל (Excel) של המשרה */
export const downloadMapal = (positionId: string, fileName: string) =>
  downloadFile(`/positions/${positionId}/mapal`, fileName);

/** שלב 1 של ייבוא: מנתח את הקובץ ומחזיר טיוטה, בלי ליצור כלום */
export const parseMapalFile = (file: File) =>
  uploadFile<MapalDraft>("/positions/import-mapal/parse", file);

/** שלב 2: יוצר משרה, שלבים וקריטריונים מהטיוטה שאושרה */
export const createPositionFromMapal = (data: MapalImportRequest) =>
  apiRequest<Position>("/positions/import-mapal", { method: "POST", body: data });

/** שלבי המשרה לפי סדר, והקריטריונים של כל שלב. העץ שמסכי המשרה והשלבים צריכים */
export async function getStageTree(positionId: string) {
  const stages = (await stagesApi.getAll({ positionId })).sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0)
  );
  const lists = await Promise.all(stages.map((stage) => criteriaApi.getAll({ stageId: stage._id })));
  const criteriaByStage: Record<string, Criterion[]> = Object.fromEntries(
    stages.map((stage, index) => [stage._id, lists[index]])
  );
  return { stages, criteriaByStage };
}
