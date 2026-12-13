import { Request, Router } from "express";
import { BadRequestError } from "../middleware/errorHandler";
import { QueryFilter, Repository } from "../repositories/generic.repository";

export interface GenericRouterOptions<T> {
  /** שדות שמותר לסנן לפיהם ב-query string. כל השאר מתעלמים מהם (מונע הזרקת $ne / $gt) */
  filterableFields?: string[];
  /** שדות שמותר להרחיב ב-?populate=a,b: ObjectId מוחלף באובייקט המלא */
  populatableFields?: string[];
  /** דורס את היצירה הגנרית, כשיצירה כוללת לוגיקה נוספת */
  create?: (body: Partial<T>) => Promise<T>;
  /** דורס את העדכון הגנרי, למשל כשמותר לעדכן רק בסטטוסים מסוימים. null = לא נמצא */
  update?: (id: string, body: Partial<T>) => Promise<T | null>;
  /** דורס את המחיקה הגנרית, למשל מחיקה מדורגת */
  remove?: (id: string) => Promise<unknown>;
}

const NOT_FOUND = { error: "Not found" };
const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

// מפתח שמתחיל ב-$ הוא אופרטור של mongo, ומפתח עם נקודה הוא נתיב לשדה פנימי ("takamRole.maxHourlyRate").
// שניהם עוקפים את השירותים, שבודקים נעילה ומעברים לפי שמות השדות עצמם
const isUnsafeKey = (key: string) => key.startsWith("$") || key.includes(".");

function findUnsafeKey(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findUnsafeKey(item);
      if (found) return found;
    }
    return undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  for (const [key, child] of Object.entries(value)) {
    if (isUnsafeKey(key)) return key;
    const found = findUnsafeKey(child);
    if (found) return found;
  }
  return undefined;
}

/** גוף יצירה/עדכון: אובייקט של שדות בלבד. בלי גוף = אובייקט ריק */
function bodyOf(req: Request) {
  const body = req.body ?? {};
  if (typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestError("גוף הבקשה חייב להיות אובייקט של שדות");
  }
  const unsafe = findUnsafeKey(body);
  if (unsafe) throw new BadRequestError(`שם שדה לא תקין: "${unsafe}"`);
  return body;
}

/** CRUD מלא לכל אוסף. שגיאות מטופלות ב-errorHandler, ולכן אין כאן try/catch */
export function createGenericRouter<T>(
  repository: Repository<T>,
  {
    filterableFields = [],
    populatableFields = [],
    create = (body) => repository.add(body),
    update = (id, body) => repository.update(id, body),
    remove = (id) => repository.remove(id),
  }: GenericRouterOptions<T> = {}
): Router {
  const router = Router();
  const id = (req: Request) => String(req.params.id);

  const filterOf = (query: Request["query"]): QueryFilter =>
    Object.fromEntries(
      filterableFields.flatMap((field) => {
        const value = text(query[field]);
        return value ? [[field, value]] : [];
      })
    );

  const populateOf = (query: Request["query"]) =>
    (text(query.populate)?.split(",") ?? [])
      .map((field) => field.trim())
      .filter((field) => populatableFields.includes(field));

  router.get("/", async (req, res) => {
    res.json(await repository.getAll(filterOf(req.query), populateOf(req.query)));
  });

  router.get("/:id", async (req, res) => {
    const item = await repository.getById(id(req), populateOf(req.query));
    item ? res.json(item) : res.status(404).json(NOT_FOUND);
  });

  router.post("/", async (req, res) => {
    res.status(201).json(await create(bodyOf(req)));
  });

  router.put("/:id", async (req, res) => {
    const updated = await update(id(req), bodyOf(req));
    updated ? res.json(updated) : res.status(404).json(NOT_FOUND);
  });

  router.delete("/:id", async (req, res) => {
    await remove(id(req));
    res.status(204).send();
  });

  return router;
}
