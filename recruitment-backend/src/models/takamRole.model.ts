import { Schema } from "mongoose";
import { TakamRole } from "../types";
import { defineEntity } from "./defineEntity";

const LEVELS = ["LEVEL_A", "LEVEL_B", "LEVEL_C", "LEVEL_D"];

/** תפקיד בקטלוג התכ"ם. נטען מ-data/takamCatalog.data.ts, וניתן לעריכה מהממשק בתוך אותה מהדורה */
export const { Model: TakamRoleModel, repository: takamRoleRepository } =
  defineEntity<TakamRole>("TakamRole", {
    code: { type: String, required: true, unique: true },
    clusterNumber: { type: Number, required: true },
    clusterName: { type: String, required: true },
    name: { type: String, required: true },
    aliases: [String],
    requiresProcurementApproval: { type: Boolean, default: false },
    levels: [
      new Schema(
        {
          level: { type: String, enum: LEVELS, required: true },
          description: { type: String, default: "" },
          experience: { type: String, default: "" },
          maxHourlyRate: { type: Number, required: true, min: 0 },
          ceilingHourlyRate: { type: Number, min: 0 },
        },
        { _id: false }
      ),
    ],
    educationOptions: [
      new Schema(
        {
          text: { type: String, required: true },
          levels: [{ type: String, enum: LEVELS }],
        },
        { _id: false }
      ),
    ],
    notes: [String],
    edition: { type: Number, required: true },
    active: { type: Boolean, default: true },
  });
