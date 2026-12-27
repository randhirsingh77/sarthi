import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

// One row per user per day (Asia/Kolkata date, "YYYY-MM-DD"). Daily budgets
// are enforced against this row, and the usage endpoints read from it.
export interface UsageRecordFields {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  date: string;
  tokens: number;
  requests: number;
  costInr: number;
  createdAt: Date;
  updatedAt: Date;
}

export type UsageRecordDoc = HydratedDocument<UsageRecordFields>;

const usageRecordSchema = new Schema<UsageRecordFields>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true },
    tokens: { type: Number, default: 0 },
    requests: { type: Number, default: 0 },
    costInr: { type: Number, default: 0 },
  },
  { timestamps: true },
);

usageRecordSchema.index({ userId: 1, date: 1 }, { unique: true });

export const UsageRecord: Model<UsageRecordFields> =
  (mongoose.models.UsageRecord as Model<UsageRecordFields>) ??
  mongoose.model<UsageRecordFields>('UsageRecord', usageRecordSchema);
