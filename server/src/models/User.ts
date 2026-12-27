import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

export interface UserFields {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDoc = HydratedDocument<UserFields>;

const userSchema = new Schema<UserFields>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
  },
  { timestamps: true },
);

export const User: Model<UserFields> =
  (mongoose.models.User as Model<UserFields>) ?? mongoose.model<UserFields>('User', userSchema);
