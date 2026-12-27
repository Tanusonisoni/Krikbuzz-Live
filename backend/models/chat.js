import mongoose from 'mongoose';

const chatSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  matchId: { type: String, required: true, index: true },
  text: { type: String, required: true, trim: true, minlength: 1, maxlength: 280 },
}, { timestamps: { createdAt: true, updatedAt: false } });

chatSchema.index({ matchId: 1, createdAt: -1 });

export const Chat = mongoose.models.Chat || mongoose.model('Chat', chatSchema);
