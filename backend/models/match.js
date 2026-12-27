import mongoose from 'mongoose';

const matchSchema = new mongoose.Schema({
  matchId: { type: String, required: true, unique: true, trim: true },
  teamA: { type: String, required: true, trim: true },
  teamB: { type: String, required: true, trim: true },
  status: { type: String, enum: ['live', 'complete'], default: 'live', required: true },
  innings: { type: Number, min: 1, default: 1, required: true },
  runs: { type: Number, min: 0, default: 0, required: true },
  wickets: { type: Number, min: 0, max: 10, default: 0, required: true },
  legalBalls: { type: Number, min: 0, default: 0, required: true },
  currentOverRuns: { type: Number, min: 0, default: 0, required: true },
  lastSeq: { type: Number, min: 0, default: 0, required: true },
  lockedInnings: { type: Number, min: 1, default: null },
  lockedOver: { type: Number, min: 1, default: null },
  predictionRevision: { type: Number, min: 0, default: 0, required: true },
  oversLimit: { type: Number, min: 1, default: 20, required: true },
}, { timestamps: true });

export const Match = mongoose.models.Match || mongoose.model('Match', matchSchema);
