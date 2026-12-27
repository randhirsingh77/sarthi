import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

// A saved Resume-vs-JD analysis. score is null when the provider reply could
// not be parsed as JSON (the raw text is kept in summary in that case).
export interface AnalysisFields {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  role: string;
  resumeText: string;
  jobDescription: string;
  score: number | null;
  matchedSkills: string[];
  missingSkills: string[];
  fixes: string[];
  summary: string;
  model: string;
  costInr: number;
  createdAt: Date;
  updatedAt: Date;
}

export type AnalysisDoc = HydratedDocument<AnalysisFields>;

const analysisSchema = new Schema<AnalysisFields>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, default: '' },
    resumeText: { type: String, required: true },
    jobDescription: { type: String, required: true },
    score: { type: Number, default: null },
    matchedSkills: { type: [String], default: [] },
    missingSkills: { type: [String], default: [] },
    fixes: { type: [String], default: [] },
    summary: { type: String, default: '' },
    model: { type: String, default: '' },
    costInr: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const Analysis: Model<AnalysisFields> =
  (mongoose.models.Analysis as Model<AnalysisFields>) ??
  mongoose.model<AnalysisFields>('Analysis', analysisSchema);
