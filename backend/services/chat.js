import { Chat } from '../models/chat.js';
import { Match } from '../models/match.js';
import { AppError } from './errors.js';
import { matchEvents } from './matchEvents.js';
import { moderateChat } from './moderation.js';

export function createChatService({
  MatchModel = Match,
  ChatModel = Chat,
  rateLimiter,
  moderator = moderateChat,
  eventBus = matchEvents,
}) {
  return async function sendChat({ userId, name, matchId, text }) {
    if (typeof matchId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(matchId)) {
      throw new AppError(400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    }
    if (typeof text !== 'string' || text.trim().length < 1 || text.trim().length > 280) {
      throw new AppError(422, 'INVALID_CHAT', 'Chat text must contain 1 to 280 characters');
    }

    await rateLimiter.consume(userId);
    const normalizedText = text.trim();
    const moderation = await moderator(normalizedText);
    if (!moderation.allowed) throw new AppError(422, 'CHAT_MODERATION_REJECTED', 'This message cannot be posted');
    const match = await MatchModel.findOne({ matchId }).lean();
    if (!match) throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');

    const created = await ChatModel.create({ userId, matchId, text: normalizedText });
    const stored = created.toObject ? created.toObject() : created;
    const chat = {
      id: String(stored._id || stored.id),
      userId: String(userId),
      name,
      matchId,
      text: stored.text,
      createdAt: stored.createdAt || new Date(),
    };
    eventBus.publish(matchId, { type: 'chat', chat });
    return chat;
  };
}
