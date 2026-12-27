import mongoose from 'mongoose';

const extrasSchema = new mongoose.Schema({
  wide: { type: Number, min: 0, default: 0 },
  noBall: { type: Number, min: 0, default: 0 },
  bye: { type: Number, min: 0, default: 0 },
  legBye: { type: Number, min: 0, default: 0 },
}, { _id: false });

const scoreSchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  teamA: { type: String, required: true },
  teamB: { type: String, required: true },
  teamAId: { type: String, default: null },
  teamBId: { type: String, default: null },
  battingTeam: { type: String, default: null },
  bowlingTeam: { type: String, default: null },
  status: { type: String, enum: ['live', 'complete'], required: true },
  result: { type: String, default: null },
  target: { type: Number, default: null },
  innings: { type: Number, required: true },
  runs: { type: Number, required: true },
  wickets: { type: Number, required: true },
  legalBalls: { type: Number, required: true },
  overs: { type: String, required: true },
  runRate: { type: Number, required: true },
  lastSeq: { type: Number, required: true },
}, { _id: false });

const ballSchema = new mongoose.Schema({
  matchId: { type: String, required: true, index: true },
  seq: { type: Number, required: true, min: 1 },
  innings: { type: Number, required: true, min: 1 },
  over: { type: Number, required: true, min: 1 },
  ball: { type: Number, required: true, min: 1, max: 6 },
  runs: { type: Number, required: true, min: 0 },
  batterRuns: { type: Number, required: true, min: 0 },
  batter: { type: String, required: true, trim: true },
  bowler: { type: String, default: null, trim: true },
  extras: { type: extrasSchema, default: () => ({}) },
  isLegal: { type: Boolean, required: true },
  wicket: { type: String, default: null },
  dismissedBatter: { type: String, default: null, trim: true },
  commentary: { type: String, required: true, trim: true, minlength: 1 },
  score: { type: scoreSchema, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, innings: 1, seq: 1 });

export const Ball = mongoose.models.Ball || mongoose.model('Ball', ballSchema);
