import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

export interface ConversationFields {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  title: string;
  model: string;
  // String, not ObjectId: it may hold a built-in preset id ("study-tutor")
  // or the id of a user-created Preset document.
  presetId: string | null;
  messageCount: number;
  totalCostInr: number;
  createdAt: Date;
  updatedAt: Date;
}

export type ConversationDoc = HydratedDocument<ConversationFields>;

const conversationSchema = new Schema<ConversationFields>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, default: 'New chat' },
    model: { type: String, default: 'auto' },
    presetId: { type: String, default: null },
    messageCount: { type: Number, default: 0 },
    totalCostInr: { type: Number, default: 0 },
  },
  { timestamps: true },
);

conversationSchema.index({ userId: 1, updatedAt: -1 });

export const Conversation: Model<ConversationFields> =
  (mongoose.models.Conversation as Model<ConversationFields>) ??
  mongoose.model<ConversationFields>('Conversation', conversationSchema);
