import mongoose from 'mongoose';

const matchSchema = new mongoose.Schema({
  matchId: { type: String, required: true, unique: true, trim: true },
  teamA: { type: String, required: true, trim: true },
  teamB: { type: String, required: true, trim: true },
  teamAId: { type: String, trim: true, default: null },
  teamBId: { type: String, trim: true, default: null },
  battingTeam: { type: String, trim: true, default: null },
  bowlingTeam: { type: String, trim: true, default: null },
  target: { type: Number, min: 1, default: null },
  status: { type: String, enum: ['live', 'complete'], default: 'live', required: true },
  innings: { type: Number, min: 1, default: 1, required: true },
  // Zero is reserved for the perpetual demo match; regular matches default to two innings.
  inningsLimit: { type: Number, min: 0, default: 2, required: true },
  inningsScores: [{
    innings: { type: Number, min: 1, required: true },
    team: { type: String, required: true },
    runs: { type: Number, min: 0, required: true },
    wickets: { type: Number, min: 0, max: 10, required: true },
    legalBalls: { type: Number, min: 0, required: true },
  }],
  result: { type: String, default: null },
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
