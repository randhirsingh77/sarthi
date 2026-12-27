import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

export type MessageRole = 'user' | 'assistant';

export interface MessageFields {
  _id: mongoose.Types.ObjectId;
  conversationId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  role: MessageRole;
  content: string;
  model: string | null;
  provider: string | null;
  promptTokens: number;
  completionTokens: number;
  costInr: number;
  stopped: boolean;
  mode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type MessageDoc = HydratedDocument<MessageFields>;

const messageSchema = new Schema<MessageFields>(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    model: { type: String, default: null },
    provider: { type: String, default: null },
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    costInr: { type: Number, default: 0 },
    stopped: { type: Boolean, default: false },
    mode: { type: String, default: null },
  },
  { timestamps: true },
);

messageSchema.index({ conversationId: 1, createdAt: 1 });
// Text index supports conversation search over message content.
messageSchema.index({ content: 'text' });

export const Message: Model<MessageFields> =
  (mongoose.models.Message as Model<MessageFields>) ??
  mongoose.model<MessageFields>('Message', messageSchema);
