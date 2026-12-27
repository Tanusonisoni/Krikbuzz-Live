import mongoose from 'mongoose';

const summarySchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  innings: { type: Number, required: true, min: 1 },
  summary: { type: String, required: true, trim: true, maxlength: 500 },
  highlights: {
    type: [{ type: String, trim: true, maxlength: 240 }],
    required: true,
    validate: { validator: (items) => items.length === 3, message: 'Exactly three highlights are required' },
  },
}, { timestamps: { createdAt: true, updatedAt: false } });

summarySchema.index({ matchId: 1, innings: 1 }, { unique: true });

export const Summary = mongoose.models.Summary || mongoose.model('Summary', summarySchema);
