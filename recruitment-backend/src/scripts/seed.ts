/**
 * מילוי מסד הנתונים בנתוני דמו לאוספים של קבוצה א׳.
 *
 * הרצה:  npm run seed -- --reset
 * הדגל --reset נדרש במפורש, כי הסקריפט מוחק את האוספים לפני שהוא כותב.
 *
 * עם --snapshot נטענים הנתונים המשותפים של הצוות (data/seedSnapshot.json) במקום נתוני הדמו:
 *   npx ts-node --transpile-only src/scripts/seed.ts --reset --snapshot
 *
 * האוספים של קבוצות ב׳ ו-ג׳ לא נוגעים בהם, וגם לא בקטלוג התכ"ם (הוא רק מסונכרן מהקובץ).
 */

import dotenv from "dotenv";
import mongoose from "mongoose";
import { connectDB } from "../config/db";
import { JobCategoryModel } from "../models/jobCategory.model";
import { PositionModel } from "../models/position.model";
import { StageModel } from "../models/stage.model";
import { CriterionModel } from "../models/criterion.model";
import { CompanyModel } from "../models/company.model";
import { clearGroupB, seedGroupB } from "../group-b/seed";
import { THRESHOLD_STAGE_NAME } from "../constants";
import snapshot from "../data/seedSnapshot.json";
import { assertManagerRequestComplete } from "../services/managerRequest";
import { copyTemplateToPosition } from "../services/position.service";
import { describeSyncResult, syncTakamCatalog } from "../services/takamCatalog.service";
import {
  applyTakamThresholds,
  assertRateWithinTakam,
  buildTakamSnapshot,
  buildTakamThresholdCriteria,
  getActiveTakamRole,
} from "../services/takamPosition.service";
import { JobCategory, Position, PositionLevel, Company } from "../types";

dotenv.config();

// ===== קטגוריות משרה (תבניות) =====
// משקלי השלבים מסתכמים ל-100, וכך גם הקריטריונים בתוך כל שלב מנוקד.
// שלב "תנאי סף" הוא שער BOOLEAN בלבד, ולכן משקלו 0. בתבנית הוא ריק: לפי סעיף 5.6.5
// תנאי הסף באים רק מהתכ"ם (applyTakamThresholds), ודרישות המנהל נכנסות כתנאי איכות.

const jobCategories: JobCategory[] = [
  {
    name: "DevOps",
    description: "תפקידי תשתית, אוטומציה וענן",
    stageTemplates: [
      {
        name: THRESHOLD_STAGE_NAME,
        order: 1,
        weightPercent: 0,
        quota: 25,
        // תנאי הסף (השכלה וניסיון) נכנסים כאן מקטלוג התכ"ם לפי התפקיד והרמה של המשרה
        criteria: [],
      },
      {
        name: "ראיון טלפוני",
        order: 2,
        weightPercent: 20,
        quota: 12,
        criteria: [
          {
            name: "ותק בתפקיד DevOps",
            type: "SCORED",
            scoringMethod: "RATIO",
            targetValue: 72,
            weightPercent: 50,
            descriptionGuide: "להזין ותק בחודשים. הציון מחושב כיחס מול ערך היעד.",
          },
          {
            name: "רושם כללי ויכולת התבטאות",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 10,
            weightPercent: 50,
            descriptionGuide: "ציון ישיר 1–10 לפי התרשמות המראיין",
          },
        ],
      },
      {
        name: "מבחן מקצועי",
        order: 3,
        weightPercent: 50,
        quota: 6,
        criteria: [
          {
            name: "Kubernetes ו-Docker",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 100,
            weightPercent: 40,
            descriptionGuide: "תרגיל מעשי: פריסת שירות ואבחון תקלה",
          },
          {
            name: "CI/CD — Jenkins / GitHub Actions",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 100,
            weightPercent: 35,
            descriptionGuide: "בניית pipeline מלא כולל בדיקות",
          },
          {
            name: "תשתית כקוד — Terraform",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 100,
            weightPercent: 25,
            descriptionGuide: "קריאת קוד קיים וזיהוי בעיות",
          },
        ],
      },
      {
        name: "ראיון עומק מול הוועדה",
        order: 4,
        weightPercent: 30,
        quota: 3,
        criteria: [
          {
            name: "ניסיון בהובלת פרויקטים",
            type: "SCORED",
            scoringMethod: "RATIO",
            targetValue: 36,
            weightPercent: 40,
            descriptionGuide: "חודשי ניסיון בהובלה, לא בהשתתפות בלבד",
          },
          {
            name: "התאמה לעבודה בסביבה ממשלתית",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 10,
            weightPercent: 35,
            descriptionGuide: "היכרות עם רגולציה ותהליכי עבודה במגזר הציבורי",
          },
          {
            name: "עבודת צוות",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 10,
            weightPercent: 25,
            descriptionGuide: "ציון ישיר 1–10",
          },
        ],
      },
    ],
  },
  {
    name: "PMO",
    description: "ניהול פרויקטים, בקרה ותכנון",
    stageTemplates: [
      {
        name: THRESHOLD_STAGE_NAME,
        order: 1,
        weightPercent: 0,
        quota: 20,
        criteria: [],
      },
      {
        name: "ראיון מקצועי",
        order: 2,
        weightPercent: 60,
        quota: 8,
        criteria: [
          {
            name: "ותק בניהול פרויקטים",
            type: "SCORED",
            scoringMethod: "RATIO",
            targetValue: 60,
            weightPercent: 45,
            descriptionGuide: "להזין ותק בחודשים",
          },
          {
            name: "שליטה בכלי בקרה ותכנון",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 100,
            weightPercent: 35,
            descriptionGuide: "MS Project, Jira, לוחות גאנט",
          },
          {
            name: "יכולת הצגה וכתיבת דוחות",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 10,
            weightPercent: 20,
            descriptionGuide: "ציון ישיר 1–10",
          },
        ],
      },
      {
        name: "ראיון ועדה",
        order: 3,
        weightPercent: 40,
        quota: 3,
        criteria: [
          {
            name: "התאמה כוללת לתפקיד",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 10,
            weightPercent: 60,
            descriptionGuide: "התרשמות הוועדה, ציון 1–10",
          },
          {
            name: "יכולת עמידה מול גורמי חוץ",
            type: "SCORED",
            scoringMethod: "DIRECT",
            maxScore: 10,
            weightPercent: 40,
            descriptionGuide: "ספקים, קבלנים ומשרדי ממשלה אחרים",
          },
        ],
      },
    ],
  },
];

// ===== חברות גיוס / ספקים =====

const companies: Company[] = [
  {
    name: "אבני דרך גיוס בע\"מ",
    companyIdNumber: "514736219",
    contactEmail: "jobs@avnei-derech.co.il",
  },
  {
    name: "טאלנט פלוס שירותי כוח אדם",
    companyIdNumber: "512908455",
    contactEmail: "recruit@talentplus.co.il",
  },
  {
    name: "הראל השמה ומיון",
    companyIdNumber: "515620334",
    contactEmail: "office@harel-hr.co.il",
  },
];

// ===== משרות =====
// categoryName מתורגם ל-categoryId אחרי שהקטגוריות נוצרות.
// takamRoleCode + level בונים את העותק מהקטלוג (takamRole), את האשכול ואת תנאי הסף.
// התעריף לא עובר את התעריף המירבי בתכ"ם לתפקיד ולרמה (נבדק ביצירה).

type PositionSeed = Omit<
  Position,
  "categoryId" | "createdBy" | "takamRole" | "clusterCode" | "roleCode" | "level"
> & {
  categoryName: string;
  takamRoleCode: string;
  level: PositionLevel;
};

const positions: PositionSeed[] = [
  {
    title: "מהנדס/ת DevOps בכיר/ה",
    categoryName: "DevOps",
    takamRoleCode: "2.9",
    level: "LEVEL_C",
    description:
      "אחריות על תשתיות הענן של המשרד, בניית תהליכי CI/CD והובלה מקצועית של צוות התשתיות.",
    monthlyHours: 180,
    maxHourlyRate: 280,
    durationMonths: 24,
    status: "IN_REVIEW",
    submissionDeadline: new Date("2026-10-01"),
    costWeightPercent: 20,
    minQualityScore: 60,
    managerRequest: {
      managerName: "אורית לוי",
      managerTitle: "ראש תחום תשתיות",
      requestingUnit: "אגף מערכות מידע",
      requestDate: new Date("2026-08-10"),
      needJustification:
        "מעבר מערכות הליבה של המשרד לענן הממשלתי (נימבוס) מחייב מוביל DevOps שיבנה את סביבות ההרצה ותהליכי הפריסה.",
      specificTasks:
        "הקמת סביבות Kubernetes, בניית pipelines ל-CI/CD, ניטור וטיפול בתקלות בשעות השירות.",
      numberOfProviders: 1,
      workLocation: "MINISTRY_SITE",
      desiredStartDate: new Date("2026-11-01"),
      technologicalEnvironment: "Kubernetes, Docker, GitHub Actions, Terraform, AWS",
      securityRequirements: "סיווג ביטחוני בתוקף, או נכונות לעבור תהליך סיווג",
      qualityRequirements: [
        "ניסיון בהקמת אשכולות Kubernetes בסביבת ייצור",
        "ניסיון בעבודה מול ענן ציבורי במגזר הממשלתי",
      ],
    },
  },
  {
    title: "מהנדס/ת DevOps ג׳וניור",
    categoryName: "DevOps",
    takamRoleCode: "2.9",
    level: "LEVEL_A",
    description:
      "ליווי צוות התשתיות במשימות אוטומציה, ניטור וטיפול בתקלות שוטפות.",
    monthlyHours: 160,
    maxHourlyRate: 185,
    durationMonths: 12,
    status: "DRAFT",
    submissionDeadline: new Date("2026-11-01"),
    costWeightPercent: 30,
    minQualityScore: 60,
    managerRequest: {
      managerName: "אורית לוי",
      managerTitle: "ראש תחום תשתיות",
      requestingUnit: "אגף מערכות מידע",
      requestDate: new Date("2026-09-15"),
      needJustification:
        "עומס במשימות התפעול השוטפות של צוות התשתיות, שמעכב את פרויקט המעבר לענן.",
      specificTasks: "כתיבת סקריפטים לאוטומציה, תחזוקת לוחות ניטור, טיפול בקריאות שירות.",
      numberOfProviders: 2,
      workLocation: "HYBRID",
      desiredStartDate: new Date("2026-12-01"),
      technologicalEnvironment: "Linux, Bash, Python, Prometheus, Grafana",
      qualityRequirements: ["היכרות עם Python לכתיבת סקריפטים"],
    },
  },
  {
    title: "ראש/ת תחום PMO",
    categoryName: "PMO",
    takamRoleCode: "1.6",
    level: "LEVEL_D",
    description:
      "ניהול מטה הפרויקטים של המשרד, בקרת לוחות זמנים ותקציב מול כלל היחידות.",
    monthlyHours: 182,
    maxHourlyRate: 232,
    durationMonths: 36,
    status: "PUBLISHED",
    submissionDeadline: new Date("2026-11-15"),
    costWeightPercent: 20,
    minQualityScore: 60,
    managerRequest: {
      managerName: "יוסי כהן",
      managerTitle: "סמנכ\"ל מערכות מידע",
      requestingUnit: "אגף מערכות מידע",
      requestDate: new Date("2026-09-01"),
      needJustification:
        "המשרד מנהל במקביל יותר מעשרים פרויקטים טכנולוגיים, ואין גורם אחד שמרכז את הבקרה על לוחות הזמנים והתקציב.",
      specificTasks:
        "הקמת מטה PMO, הגדרת מתודולוגיה אחידה לבקרת פרויקטים, דיווח חודשי להנהלת המשרד.",
      numberOfProviders: 1,
      workLocation: "MINISTRY_SITE",
      desiredStartDate: new Date("2027-01-01"),
      technologicalEnvironment: "MS Project, Jira, Power BI",
      availabilityRequirements: "השתתפות בישיבות הנהלה גם מחוץ לשעות השירות, עד פעמיים בחודש",
      qualityRequirements: ["ניסיון בניהול PMO בגוף ממשלתי או ציבורי"],
    },
  },
  {
    title: "מנהל/ת פרויקטי תשתית",
    categoryName: "PMO",
    takamRoleCode: "2.1",
    level: "LEVEL_C",
    description:
      "ניהול פרויקטי תשתית מקצה לקצה, כולל ממשק מול ספקים וקבלני משנה.",
    monthlyHours: 170,
    maxHourlyRate: 245,
    durationMonths: 18,
    status: "PENDING_COMMITTEE_APPROVAL",
    submissionDeadline: new Date("2026-10-22"),
    costWeightPercent: 25,
    minQualityScore: 60,
    managerRequest: {
      managerName: "מיכל אברהם",
      managerTitle: "מנהלת תחום תקשורת ותשתיות",
      requestingUnit: "אגף מערכות מידע",
      requestDate: new Date("2026-08-25"),
      needJustification:
        "החלפת תשתית התקשורת בכל סניפי המשרד דורשת מנהל פרויקט ייעודי מול הספקים וקבלני המשנה.",
      specificTasks: "תכנון הפרויקט, ניהול ספקים, מעקב אחר התקנות בסניפים ודיווח להנהלת האגף.",
      numberOfProviders: 1,
      workLocation: "MINISTRY_SITE",
      desiredStartDate: new Date("2026-12-15"),
      mobilityRequirements: "נסיעות לסניפי המשרד ברחבי הארץ, כפעם בשבוע",
      qualityRequirements: ["ניסיון בניהול פרויקטי תקשורת בפריסה ארצית"],
    },
  },
  {
    title: "רכז/ת PMO",
    categoryName: "PMO",
    takamRoleCode: "1.6",
    level: "LEVEL_B",
    description: "ריכוז נתוני פרויקטים, הפקת דוחות תקופתיים ותחזוקת לוחות הבקרה.",
    monthlyHours: 150,
    maxHourlyRate: 151,
    durationMonths: 12,
    status: "CLOSED",
    submissionDeadline: new Date("2026-08-20"),
    costWeightPercent: 30,
    minQualityScore: 60,
    managerRequest: {
      managerName: "יוסי כהן",
      managerTitle: "סמנכ\"ל מערכות מידע",
      requestingUnit: "אגף מערכות מידע",
      requestDate: new Date("2026-06-20"),
      needJustification: "ריכוז הדיווחים מהפרויקטים נעשה היום ידנית ובאיחור, ונדרש רכז קבוע.",
      numberOfProviders: 1,
      workLocation: "MINISTRY_SITE",
      technologicalEnvironment: "Excel, Power BI, Jira",
    },
  },
];

/** טוען את ה-snapshot כמו שהוא, כולל מזהים ותאריכים. ישירות לאוסף, כדי ש-mongoose לא ישנה אותם */
async function insertSnapshot(): Promise<void> {
  const data = mongoose.mongo.BSON.EJSON.deserialize(snapshot);
  const targets = [
    { label: "סוגי משרה", collection: JobCategoryModel.collection, docs: data.jobcategories },
    { label: "חברות", collection: CompanyModel.collection, docs: data.companies },
    { label: "משרות", collection: PositionModel.collection, docs: data.positions },
    { label: "שלבים", collection: StageModel.collection, docs: data.stages },
    { label: "קריטריונים", collection: CriterionModel.collection, docs: data.criterions },
  ];
  for (const { label, collection, docs } of targets) {
    await collection.insertMany(docs);
    console.log(`נטענו ${docs.length} ${label}`);
  }
}

/** נתוני הדמו של קבוצה ב׳, אחרי שהמשרות והשלבים קיימים */
async function logGroupBSeed(): Promise<void> {
  const created = await seedGroupB();
  console.log(`נוצרו ${created.candidates} מועמדים, ${created.applications} הגשות ו-${created.evaluations} הערכות`);
}

async function seed(): Promise<void> {
  if (!process.argv.includes("--reset")) {
    console.error(
      "הסקריפט מוחק את האוספים של קבוצות א׳ ו-ב׳ לפני הכתיבה.\n" +
        "להרצה מכוונת:  npm run seed -- --reset"
    );
    process.exit(1);
  }

  await connectDB();

  // קטלוג התכ"ם לא נמחק: הוא לא נתוני דמו, ועריכות ידניות בו צריכות לשרוד
  await Promise.all([
    CriterionModel.deleteMany({}),
    StageModel.deleteMany({}),
    PositionModel.deleteMany({}),
    JobCategoryModel.deleteMany({}),
    CompanyModel.deleteMany({}),
    // מועמדים, הגשות והערכות של קבוצה ב׳: בלי זה נשארות הגשות שמפנות למשרות שנמחקו
    clearGroupB(),
  ]);
  console.log("האוספים של קבוצות א׳ ו-ב׳ נוקו");

  // המשרות נבנות מהקטלוג, ולכן הוא חייב להיות במסד לפניהן (גם במסד חדש שהשרת עוד לא עלה עליו)
  console.log(describeSyncResult(await syncTakamCatalog()));

  if (process.argv.includes("--snapshot")) {
    await insertSnapshot();
    await logGroupBSeed();
    await mongoose.disconnect();
    console.log("הסתיים בהצלחה");
    return;
  }

  const createdCategories = await JobCategoryModel.insertMany(jobCategories);
  const categoryIdByName = new Map(
    createdCategories.map((category) => [category.name, category._id])
  );
  console.log(`נוצרו ${createdCategories.length} סוגי משרה`);

  const createdCompanies = await CompanyModel.insertMany(companies);
  console.log(`נוצרו ${createdCompanies.length} חברות`);

  let stagesTotal = 0;
  let criteriaTotal = 0;

  for (const { categoryName, takamRoleCode, ...positionData } of positions) {
    const category = jobCategories.find((c) => c.name === categoryName);
    if (!category) throw new Error(`סוג משרה לא נמצא: ${categoryName}`);

    const role = await getActiveTakamRole(takamRoleCode);
    const takamRole = buildTakamSnapshot(role, positionData.level);
    assertRateWithinTakam(positionData.maxHourlyRate, takamRole, positionData.managerRequest?.workLocation);
    assertManagerRequestComplete(positionData.managerRequest, takamRole);

    const position = await PositionModel.create({
      ...positionData,
      categoryId: categoryIdByName.get(categoryName),
      clusterCode: String(role.clusterNumber),
      roleCode: role.code,
      takamRole,
    });

    const copied = await copyTemplateToPosition(position._id, category);
    // שלב תנאי הסף בתבנית ריק, וכאן הוא מתמלא בהשכלה ובניסיון של התפקיד
    await applyTakamThresholds(position._id, takamRole);
    stagesTotal += copied.stagesCreated;
    criteriaTotal += copied.criteriaCreated + buildTakamThresholdCriteria(takamRole).length;
  }

  console.log(`נוצרו ${positions.length} משרות`);
  console.log(`נוצרו ${stagesTotal} שלבים ו-${criteriaTotal} קריטריונים`);
  await logGroupBSeed();

  await mongoose.disconnect();
  console.log("הסתיים בהצלחה");
}

seed().catch(async (error) => {
  console.error("שגיאה במילוי הנתונים:", error);
  await mongoose.disconnect();
  process.exit(1);
});
