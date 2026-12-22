import mongoose = require("mongoose");
import process = require("node:process");

async function connectDatabase(): Promise<void> {
  // הבדיקות לא קוראות את recruitment-backend/.env, כדי שלא ירוצו בטעות מול מסד הפרויקט
  const uri = process.env.MONGODB_URI?.trim() || "mongodb://127.0.0.1:27017/group_b_tests";

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
  });
}

export = connectDatabase;
