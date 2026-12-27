import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

// User-created presets only. Built-in presets live in services/prompts.ts and
// are never stored, which is also why they cannot be edited or deleted.
export interface PresetFields {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  name: string;
  description: string;
  systemPrompt: string;
  model: string;
  createdAt: Date;
  updatedAt: Date;
}

export type PresetDoc = HydratedDocument<PresetFields>;

const presetSchema = new Schema<PresetFields>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    systemPrompt: { type: String, required: true },
    model: { type: String, default: 'auto' },
  },
  { timestamps: true },
);

export const Preset: Model<PresetFields> =
  (mongoose.models.Preset as Model<PresetFields>) ??
  mongoose.model<PresetFields>('Preset', presetSchema);
