import mongoose from 'mongoose';
import { Ball } from '../models/ball.js';
import { Match } from '../models/match.js';
import { AppError } from './errors.js';
import { matchEvents } from './matchEvents.js';
import {
  applyDelivery,
  deliveryCoordinates,
  deliveryTotal,
  isLegalDelivery,
  scoreSnapshot,
} from './scoring.js';

const extrasKeys = ['wide', 'noBall', 'bye', 'legBye'];

export function normalizeDelivery(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Delivery data is required');
  }
  const extras = Object.fromEntries(extrasKeys.map((key) => [key, input.extras?.[key] ?? 0]));
  let runs;
  try {
    runs = deliveryTotal(input.batterRuns, extras);
  } catch (error) {
    throw new AppError(422, 'INVALID_DELIVERY', error.message);
  }
  if (typeof input.batter !== 'string' || input.batter.trim().length < 1 || input.batter.trim().length > 80) {
    throw new AppError(422, 'INVALID_DELIVERY', 'A batter name of 1 to 80 characters is required');
  }
  if (input.wicket !== null && input.wicket !== undefined && (typeof input.wicket !== 'string' || input.wicket.trim().length < 1 || input.wicket.trim().length > 40)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Wicket must be null or a wicket description of at most 40 characters');
  }
  if (typeof input.commentary !== 'string' || input.commentary.trim().length < 1 || input.commentary.trim().length > 240) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Commentary of 1 to 240 characters is required');
  }
  return {
    runs,
    batterRuns: input.batterRuns,
    batter: input.batter.trim(),
    extras,
    isLegal: isLegalDelivery(extras),
    wicket: input.wicket?.trim() || null,
    commentary: input.commentary.trim(),
  };
}

export function createDeliveryService({
  MatchModel = Match,
  BallModel = Ball,
  eventBus = matchEvents,
  startSession = () => mongoose.startSession(),
} = {}) {
  return async function recordDelivery(matchId, input) {
    if (typeof matchId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(matchId)) {
      throw new AppError(400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    }
    const delivery = normalizeDelivery(input);
    const session = await startSession();
    let recorded;

    try {
      await session.withTransaction(async () => {
        const match = await MatchModel.findOne({ matchId }).session(session).lean();
        if (!match) throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
        if (match.status !== 'live') throw new AppError(409, 'MATCH_NOT_LIVE', 'Match is not live');

        const { over, ball } = deliveryCoordinates(match.legalBalls);
        const next = applyDelivery(match, delivery);
        const updated = await MatchModel.findOneAndUpdate(
          { matchId, lastSeq: match.lastSeq },
          {
            $inc: { lastSeq: 1 },
            $set: { innings: next.innings, runs: next.runs, wickets: next.wickets, legalBalls: next.legalBalls },
          },
          { new: true, session, runValidators: true },
        );
        if (!updated) throw new AppError(409, 'SEQUENCE_CONFLICT', 'Another delivery updated this match; retry the request');

        const score = scoreSnapshot(updated);
        const ballDocument = {
          matchId,
          seq: updated.lastSeq,
          innings: match.innings,
          over,
          ball,
          ...delivery,
          score,
        };
        const [savedBall] = await BallModel.create([ballDocument], { session });
        recorded = { ball: savedBall.toObject ? savedBall.toObject() : savedBall, score };
      });
      eventBus.publish(matchId, { type: 'ball', ...recorded.ball, score: recorded.score });
      return recorded;
    } catch (error) {
      if (error?.code === 11000) throw new AppError(409, 'SEQUENCE_CONFLICT', 'A delivery already uses this sequence number');
      throw error;
    } finally {
      await session.endSession();
    }
  };
}

export const recordDelivery = createDeliveryService();
