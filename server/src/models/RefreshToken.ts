import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

// Only the SHA-256 hash of a refresh token is stored. Rotated-out tokens are
// kept (marked revoked) instead of deleted so that presenting one again can
// be detected as reuse and revoke every session for that user.
export interface RefreshTokenFields {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type RefreshTokenDoc = HydratedDocument<RefreshTokenFields>;

const refreshTokenSchema = new Schema<RefreshTokenFields>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const RefreshToken: Model<RefreshTokenFields> =
  (mongoose.models.RefreshToken as Model<RefreshTokenFields>) ??
  mongoose.model<RefreshTokenFields>('RefreshToken', refreshTokenSchema);
