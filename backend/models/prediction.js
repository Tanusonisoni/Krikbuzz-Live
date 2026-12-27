import mongoose from 'mongoose';

const predictionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  matchId: { type: String, required: true, index: true },
  innings: { type: Number, required: true, min: 1 },
  over: { type: Number, required: true, min: 1 },
  bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
  points: { type: Number, min: 0, default: 0, required: true },
  actualRuns: { type: Number, min: 0, default: null },
  scoredAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

predictionSchema.index({ userId: 1, matchId: 1, innings: 1, over: 1 }, { unique: true });
predictionSchema.index({ matchId: 1, innings: 1, over: 1, scoredAt: 1 });

export const Prediction = mongoose.models.Prediction || mongoose.model('Prediction', predictionSchema);
