import mongoose from 'mongoose';

const extrasSchema = new mongoose.Schema({
  wide: { type: Number, min: 0, default: 0 },
  noBall: { type: Number, min: 0, default: 0 },
  bye: { type: Number, min: 0, default: 0 },
  legBye: { type: Number, min: 0, default: 0 },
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
  extras: { type: extrasSchema, default: () => ({}) },
  isLegal: { type: Boolean, required: true },
  wicket: { type: String, default: null },
  commentary: { type: String, required: true, trim: true, minlength: 1 },
}, { timestamps: { createdAt: true, updatedAt: false } });

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, innings: 1, seq: 1 });

export const Ball = mongoose.models.Ball || mongoose.model('Ball', ballSchema);
