// נתוני דמו של קבוצה ב׳ (מועמדים, הגשות והערכות), ל-npm run seed -- --reset.
// רץ אחרי שהמשרות, החברות, השלבים והקריטריונים של קבוצה א׳ כבר נוצרו.
import { Types } from "mongoose";
import { PositionModel } from "../models/position.model";
import { CompanyModel } from "../models/company.model";
import Candidate = require("./models/candidate.model");
import Application = require("./models/application.model");
import EvaluationScore = require("./models/evaluation-score.model");
import TenderSummary = require("./models/tender-summary.model");
import scoring = require("./validation/scoring");
import { groupAIntegration, PLACEHOLDER_USER_ID } from "./integrations/group-a";

/** מוחק את כל האוספים של קבוצה ב׳, כדי שלא יישארו הגשות שמפנות למשרות שנמחקו */
export async function clearGroupB(): Promise<void> {
  await Promise.all([
    TenderSummary.deleteMany({}),
    EvaluationScore.deleteMany({}),
    Application.deleteMany({}),
    Candidate.deleteMany({}),
  ]);
}

const candidates = [
  { fullName: "נועה כהן", idNumber: "000000018", phone: "0501234567", email: "noa.cohen@example.com" },
  { fullName: "אורי לוי", idNumber: "000000026", phone: "0522345678", email: "uri.levi@example.com" },
  { fullName: "מיכל אברהם", idNumber: "000000034", phone: "0543456789", email: "michal.avraham@example.com" },
  { fullName: "דניאל מזרחי", idNumber: "000000042", phone: "0534567890", email: "daniel.mizrahi@example.com" },
  { fullName: "שירה פרץ", idNumber: "000000059", phone: "0505678901", email: "shira.peretz@example.com" },
  { fullName: "יונתן ביטון", idNumber: "000000067", phone: "0526789012", email: "yonatan.biton@example.com" },
];

/** ערך הערכה באמצע הסולם, כדי שבטבלאות יופיעו ציונים */
function sampleValue(criterion: scoring.CriterionReference, index: number): number | boolean {
  if (criterion.type === "BOOLEAN") return true;
  if (criterion.scoringMethod === "RATIO") return (criterion.targetValue ?? 1) * (0.6 + 0.1 * (index % 4));
  return Math.max(1, Math.round((criterion.maxScore ?? 5) * (0.6 + 0.1 * (index % 4))));
}

/**
 * מועמדים והגשות למשרות שפורסמו או בבדיקה. במשרה שבבדיקה (IN_REVIEW) חלק מההגשות כבר עברו את
 * תנאי הסף, ולהגשה הראשונה יש גם ציונים בשלב הבא, כדי שמסכי ההערכה והמפ"ל יציגו נתונים.
 */
export async function seedGroupB(): Promise<{ candidates: number; applications: number; evaluations: number }> {
  const integration = groupAIntegration();
  const createdCandidates = await Candidate.insertMany(candidates);
  const companies = await CompanyModel.find().sort({ _id: 1 }).lean();
  const positions = await PositionModel.find({ status: { $in: ["PUBLISHED", "IN_REVIEW"] } }).sort({ _id: 1 }).lean();
  let applications = 0;
  let evaluations = 0;

  for (const [p, position] of positions.entries()) {
    const applicants = createdCandidates.filter((_, i) => (i + p) % 3 !== 0); // לכל משרה קבוצה קצת שונה
    const stages = await integration.loadStages(String(position._id));
    const criteria = await integration.loadCriteria(String(position._id));
    const firstStage = stages[0]?._id;

    for (const [i, candidate] of applicants.entries()) {
      const company = companies[i % companies.length];
      const application = await Application.create({
        positionId: position._id,
        candidateId: candidate._id,
        ...(company ? { companyId: company._id } : {}),
        hourlyRateBid: Math.round((position.maxHourlyRate ?? 200) * (0.8 + 0.05 * i)),
        resumeUrl: `https://example.com/cv/${candidate.idNumber}.pdf`,
      });
      applications++;
      if (position.status !== "IN_REVIEW" || i > 1) continue;

      // תנאי סף לשתי ההגשות הראשונות, ולראשונה גם כל השלבים שאחרי תנאי הסף
      const evaluated = criteria.filter((c) => i === 0 || c.stageId === firstStage || c.type === "BOOLEAN");
      for (const [c, criterion] of evaluated.entries()) {
        const actualValue = sampleValue(criterion, c);
        const computedScore = scoring.calculateScore(criterion, actualValue);
        await EvaluationScore.create({
          applicationId: application._id,
          criterionId: new Types.ObjectId(criterion._id),
          interviewerId: new Types.ObjectId(PLACEHOLDER_USER_ID),
          actualValue,
          ...(computedScore !== undefined ? { computedScore } : {}),
          evaluatedAt: new Date(),
        });
        evaluations++;
      }
      await Application.updateOne({ _id: application._id }, { passedThreshold: true });
    }
  }
  return { candidates: createdCandidates.length, applications, evaluations };
}
