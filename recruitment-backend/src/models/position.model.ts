import { Schema } from "mongoose";
import {
  MAX_COST_WEIGHT_PERCENT,
  MAX_MONTHLY_HOURS,
  MIN_COST_WEIGHT_PERCENT,
  MIN_QUALITY_SCORE_CEILING,
  MIN_QUALITY_SCORE_FLOOR,
  POSITION_STATUS_LABELS,
  WORK_LOCATION_LABELS,
} from "../constants";
import { Position } from "../types";
import { defineEntity } from "./defineEntity";

const LEVELS = ["LEVEL_A", "LEVEL_B", "LEVEL_C", "LEVEL_D"];

// עותק התפקיד מהקטלוג ברגע הבחירה. בלי _id, כי הוא חלק מהמשרה ולא ישות
const takamRoleSnapshotSchema = new Schema(
  {
    code: { type: String, required: true },
    name: { type: String, required: true },
    clusterNumber: { type: Number, required: true },
    clusterName: String,
    level: { type: String, enum: LEVELS, required: true },
    edition: { type: Number, required: true },
    description: String,
    experience: String,
    educationOptions: [String],
    maxHourlyRate: { type: Number, required: true },
    requiresProcurementApproval: Boolean,
    notes: [String],
  },
  { _id: false }
);

// השלמות הדרישה נבדקות בשירות (managerRequest.ts) ולא כאן, כדי לתת הודעה אחת עם כל מה שחסר
const managerRequestSchema = new Schema(
  {
    managerName: String,
    managerTitle: String,
    requestingUnit: String,
    requestDate: Date,
    needJustification: String,
    specificTasks: String,
    numberOfProviders: { type: Number, min: [1, "מספר נותני השירות חייב להיות לפחות 1"] },
    workLocation: { type: String, enum: Object.keys(WORK_LOCATION_LABELS) },
    desiredStartDate: Date,
    technologicalEnvironment: String,
    availabilityRequirements: String,
    mobilityRequirements: String,
    securityRequirements: String,
    qualityRequirements: { type: [String], default: undefined },
    procurementApprovalRef: String,
  },
  { _id: false }
);

export const { Model: PositionModel, repository: positionRepository } =
  defineEntity<Position>("Position", {
    title: { type: String, required: true },
    categoryId: { type: Schema.Types.ObjectId, ref: "JobCategory" },
    clusterCode: String,
    roleCode: String,
    level: { type: String, enum: LEVELS },
    description: String,
    monthlyHours: {
      type: Number,
      max: [MAX_MONTHLY_HOURS, `היקף שעות חודשי לא יכול לעלות על ${MAX_MONTHLY_HOURS}`],
    },
    maxHourlyRate: Number,
    durationMonths: Number,
    status: {
      type: String,
      enum: Object.keys(POSITION_STATUS_LABELS),
      default: "DRAFT",
    },
    submissionDeadline: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    takamRole: takamRoleSnapshotSchema,
    managerRequest: managerRequestSchema,
    costWeightPercent: {
      type: Number,
      min: [MIN_COST_WEIGHT_PERCENT, `משקל העלות לפחות ${MIN_COST_WEIGHT_PERCENT}% (משקל האיכות עד ${100 - MIN_COST_WEIGHT_PERCENT}%)`],
      max: [MAX_COST_WEIGHT_PERCENT, `משקל העלות עד ${MAX_COST_WEIGHT_PERCENT}%`],
    },
    minQualityScore: {
      type: Number,
      min: [MIN_QUALITY_SCORE_FLOOR, `ציון האיכות המינימלי לפחות ${MIN_QUALITY_SCORE_FLOOR}`],
      max: [MIN_QUALITY_SCORE_CEILING, `ציון האיכות המינימלי לכל היותר ${MIN_QUALITY_SCORE_CEILING}`],
    },
  });
