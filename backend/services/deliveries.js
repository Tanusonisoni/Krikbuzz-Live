import mongoose from 'mongoose';
import { Ball } from '../models/ball.js';
import { Match } from '../models/match.js';
import { Prediction } from '../models/prediction.js';
import { User } from '../models/user.js';
import { AppError } from './errors.js';
import { matchEvents } from './matchEvents.js';
import { buildLeaderboard, scoreCompletedOver } from './predictions.js';
import { commentaryQueue } from './commentary.js';
import { inningsSummaryQueue } from './inningsSummary.js';
import {
  applyDelivery,
  deliveryCoordinates,
  deliveryTotal,
  isLegalDelivery,
  scoreSnapshot,
  advancePlayerState,
} from './scoring.js';

const extrasKeys = ['wide', 'noBall', 'bye', 'legBye'];

export function normalizeDelivery(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Delivery data is required');
  }
  if (input.extras !== undefined && (!input.extras || typeof input.extras !== 'object' || Array.isArray(input.extras))) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Extras must be an object');
  }
  if (input.extras && Object.keys(input.extras).some((key) => !extrasKeys.includes(key))) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Extras contain an unsupported type');
  }
  const extras = Object.fromEntries(extrasKeys.map((key) => [key, input.extras?.[key] ?? 0]));
  let runs;
  try {
    runs = deliveryTotal(input.batterRuns, extras);
  } catch (error) {
    throw new AppError(422, 'INVALID_DELIVERY', error.message);
  }
  if (input.batter !== undefined && (typeof input.batter !== 'string' || input.batter.trim().length < 1 || input.batter.trim().length > 80)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'A batter name of 1 to 80 characters is required');
  }
  if (input.wicket !== null && input.wicket !== undefined && (typeof input.wicket !== 'string' || input.wicket.trim().length < 1 || input.wicket.trim().length > 40)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Wicket must be null or a wicket description of at most 40 characters');
  }
  if (input.dismissedBatter !== undefined && (typeof input.dismissedBatter !== 'string' || input.dismissedBatter.trim().length < 1 || input.dismissedBatter.trim().length > 80)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Dismissed batter must be a name of 1 to 80 characters');
  }
  const wicket = input.wicket?.trim().toLowerCase() || null;
  const dismissedBatter = typeof input.dismissedBatter === 'string' && input.dismissedBatter.trim()
    ? input.dismissedBatter.trim()
    : undefined;
  const hasWide = extras.wide > 0;
  const hasNoBall = extras.noBall > 0;
  if (hasWide && (input.batterRuns !== 0 || hasNoBall || extras.bye > 0 || extras.legBye > 0)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'A wide cannot include batter runs, no-ball, bye, or leg-bye runs');
  }
  if (extras.bye > 0 && extras.legBye > 0) {
    throw new AppError(422, 'INVALID_DELIVERY', 'A delivery cannot include both byes and leg-byes');
  }
  if ((extras.bye > 0 || extras.legBye > 0) && input.batterRuns !== 0) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Bye and leg-bye runs cannot also be batter runs');
  }
  const dismissals = new Set(['bowled', 'caught', 'lbw', 'run out', 'stumped']);
  if (wicket && !dismissals.has(wicket)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Wicket must be a supported dismissal type');
  }
  if (hasNoBall && wicket && wicket !== 'run out') {
    throw new AppError(422, 'INVALID_DELIVERY', 'Only run out dismissals are accepted on a no-ball');
  }
  if (hasWide && wicket && !['run out', 'stumped'].includes(wicket)) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Only run out or stumped dismissals are accepted on a wide');
  }
  if (typeof input.commentary !== 'string' || input.commentary.trim().length < 1 || input.commentary.trim().length > 240) {
    throw new AppError(422, 'INVALID_DELIVERY', 'Commentary of 1 to 240 characters is required');
  }
  return {
    runs,
    batterRuns: input.batterRuns,
    ...(typeof input.batter === 'string' ? { batter: input.batter.trim() } : {}),
    ...(typeof input.bowler === 'string' && input.bowler.trim() ? { bowler: input.bowler.trim() } : {}),
    extras,
    isLegal: isLegalDelivery(extras),
    wicket,
    ...(wicket && dismissedBatter ? { dismissedBatter } : {}),
    commentary: input.commentary.trim(),
  };
}

export function createDeliveryService({
  MatchModel = Match,
  BallModel = Ball,
  PredictionModel = Prediction,
  UserModel = User,
  eventBus = matchEvents,
  leaderboardBuilder = buildLeaderboard,
  commentaryJobs = commentaryQueue,
  summaryJobs = inningsSummaryQueue,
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
        const roster = match.inningsRosters?.find((item) => item.innings === match.innings) ?? match;
        const stateMatch = { ...match, battingOrder: roster.battingOrder, bowlingOrder: roster.bowlingOrder };
        const availableBatters = (roster.battingOrder ?? []).filter((name) => !(match.dismissedBatters ?? []).includes(name));
        if (!match.striker && (match.dismissedBatters?.length ?? 0) > 0 && availableBatters.length === 0) {
          throw new AppError(409, 'BATTING_ROSTER_EXHAUSTED', 'No configured batter is available to enter');
        }
        if (!match.striker && !availableBatters[0] && !delivery.batter) {
          throw new AppError(409, 'BATTER_UNAVAILABLE', 'A real striker or configured batting order is required');
        }

        const { over, ball } = deliveryCoordinates(match.legalBalls);
        let savedOverRuns = match.currentOverRuns;
        if (!Number.isSafeInteger(savedOverRuns) || savedOverRuns < 0) {
          const priorBalls = await BallModel.find({ matchId, innings: match.innings, over }).session(session).lean();
          savedOverRuns = priorBalls.reduce((total, priorBall) => total + priorBall.runs, 0);
        }
        const resolvedDelivery = {
          ...delivery,
          batter: match.striker ?? availableBatters[0] ?? delivery.batter,
          bowler: match.activeBowler ?? roster.bowlingOrder?.[match.bowlingIndex ?? 0] ?? delivery.bowler ?? null,
        };
        if (resolvedDelivery.wicket) resolvedDelivery.dismissedBatter = delivery.dismissedBatter ?? resolvedDelivery.batter;
        const overRuns = savedOverRuns + resolvedDelivery.runs;
        const next = applyDelivery(match, resolvedDelivery);
        const inningsEnded = next.completedInnings !== null;
        const overCompleted = inningsEnded || (resolvedDelivery.isLegal && (match.legalBalls + 1) % 6 === 0);
        let playerState = advancePlayerState(stateMatch, resolvedDelivery, { overCompleted });
        if (next.innings !== match.innings) {
          playerState = {
            striker: null, nonStriker: null, dismissedBatters: [], nextBatterIndex: 0,
            activeBowler: null, bowlingIndex: 0,
            currentPartnership: { striker: null, nonStriker: null, runs: 0, balls: 0 },
            partnerships: playerState.partnerships,
          };
        }
        const updated = await MatchModel.findOneAndUpdate(
          { matchId, status: 'live', lastSeq: match.lastSeq },
          {
            $inc: { lastSeq: 1 },
            $set: {
              teamAId: next.teamAId,
              teamBId: next.teamBId,
              battingTeam: next.battingTeam,
              bowlingTeam: next.bowlingTeam,
              target: next.target,
              status: next.status ?? match.status,
              innings: next.innings,
              runs: next.runs,
              wickets: next.wickets,
              legalBalls: next.legalBalls,
              currentOverRuns: overCompleted ? 0 : overRuns,
              inningsScores: next.inningsScores ?? match.inningsScores ?? [],
              result: next.result ?? match.result ?? null,
              ...playerState,
              lockedInnings: match.innings,
              lockedOver: over,
            },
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
          ...resolvedDelivery,
          score,
        };
        const [savedBall] = await BallModel.create([ballDocument], { session });
        let completedOver;
        if (overCompleted) {
          const scoredPredictions = await scoreCompletedOver({
            PredictionModel,
            matchId,
            innings: match.innings,
            over,
            runs: overRuns,
            session,
          });
          completedOver = { innings: match.innings, over, runs: overRuns, scoredPredictions };
        }
        recorded = {
          ball: savedBall.toObject ? savedBall.toObject() : savedBall,
          score,
          completedOver,
          completedInnings: inningsEnded ? next.completedInnings : null,
        };
      });
      eventBus.publish(matchId, { type: 'ball', ...recorded.ball, score: recorded.score });
      if (process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL) commentaryJobs.enqueue(recorded.ball);
      if (recorded.completedInnings !== null) summaryJobs.enqueue(matchId, recorded.completedInnings);
      if (recorded.completedOver) {
        try {
          const leaderboard = await leaderboardBuilder({ PredictionModel, UserModel, matchId });
          eventBus.publish(matchId, { type: 'leaderboard', leaderboard });
        } catch (error) {
          console.error('Leaderboard update could not be broadcast:', error);
        }
      }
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
