import { Router } from 'express';
import { requireRole } from '../middleware/authenticate.js';
import { sendError } from '../services/errors.js';
import { Prediction } from '../models/prediction.js';
import { User } from '../models/user.js';
import { buildLeaderboard, placePrediction as savePrediction } from '../services/predictions.js';
import { Chat } from '../models/chat.js';
import { createChatService } from '../services/chat.js';
import { sharedChatRateLimiter } from '../services/chatRateLimiter.js';
import { createAskMatchService } from '../services/askMatch.js';
import { runRate, teamIdentifier } from '../services/scoring.js';
import { createScorecardService } from '../services/scorecards.js';

const matchIdPattern = /^[a-zA-Z0-9_-]{1,64}$/;

export function createMatchesRouter({
  MatchModel,
  BallModel,
  PredictionModel = Prediction,
  ChatModel = Chat,
  UserModel = User,
  authenticate,
  simulateDelivery,
  placePrediction = savePrediction,
  leaderboardBuilder = buildLeaderboard,
  chatRateLimiter = sharedChatRateLimiter,
  moderator,
  chatSender = createChatService({ MatchModel, ChatModel, rateLimiter: chatRateLimiter, moderator }),
  askMatch = createAskMatchService({ MatchModel, BallModel }),
  scorecardBuilder = createScorecardService({ MatchModel, BallModel }),
}) {
  const router = Router();

  router.get('/', async (_request, response, next) => {
    try {
      const matches = await MatchModel.find({}).sort({ createdAt: 1 }).lean();
      return response.json(matches.map((match) => {
        const battingFirst = match.innings % 2 === 1;
        const firstInningsRuns = (match.inningsScores ?? []).find((score) => score.innings === 1)?.runs;
        return {
          ...match,
          runRate: runRate(match.runs, match.legalBalls),
          teamAId: match.teamAId ?? teamIdentifier(match.teamA),
          teamBId: match.teamBId ?? teamIdentifier(match.teamB),
          battingTeam: battingFirst ? match.teamA : match.teamB,
          bowlingTeam: battingFirst ? match.teamB : match.teamA,
          target: match.target ?? (match.innings === 2 && firstInningsRuns !== undefined ? firstInningsRuns + 1 : null),
        };
      }));
    } catch (error) {
      return next(error);
    }
  });

  router.get('/:id/balls', async (request, response, next) => {
    const { id } = request.params;
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');

    let since = 0;
    if (request.query.since !== undefined) {
      const value = request.query.since;
      if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        return sendError(response, 400, 'INVALID_SINCE', 'since must be a non-negative safe integer');
      }
      since = Number(value);
    }

    let limit;
    if (request.query.limit !== undefined) {
      const value = request.query.limit;
      if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 500) {
        return sendError(response, 400, 'INVALID_LIMIT', 'limit must be an integer from 1 to 500');
      }
      limit = Number(value);
    }

    try {
      const match = await MatchModel.findOne({ matchId: id }).lean();
      if (!match) return sendError(response, 404, 'MATCH_NOT_FOUND', 'Match not found');
      let query = BallModel.find({ matchId: id, seq: { $gt: since } }).sort({ seq: 1 });
      if (limit !== undefined) query = query.limit(limit);
      const balls = await query.lean();
      return response.json({ balls });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/:id/scorecard', async (request, response, next) => {
    const { id } = request.params;
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    try {
      return response.json(await scorecardBuilder(id));
    } catch (error) {
      return next(error);
    }
  });

  router.post('/:id/simulate', authenticate, requireRole('admin'), async (request, response, next) => {
    const { id } = request.params;
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    try {
      const result = await simulateDelivery(id);
      return response.status(201).json(result);
    } catch (error) {
      return next(error);
    }
  });

  router.put('/:id/teams', authenticate, requireRole('admin'), async (request, response, next) => {
    const { id } = request.params;
    const teamA = typeof request.body?.teamA === 'string' ? request.body.teamA.trim() : '';
    const teamB = typeof request.body?.teamB === 'string' ? request.body.teamB.trim() : '';
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    if (!teamA || !teamB || teamA.length > 80 || teamB.length > 80 || teamA.toLowerCase() === teamB.toLowerCase()) {
      return sendError(response, 422, 'INVALID_TEAMS', 'Provide two different team names of 1 to 80 characters');
    }
    try {
      const match = await MatchModel.findOne({ matchId: id }).lean();
      if (!match) return sendError(response, 404, 'MATCH_NOT_FOUND', 'Match not found');
      if (match.status !== 'live' || match.innings !== 1 || match.lastSeq !== 0 || match.runs !== 0 || match.wickets !== 0 || match.legalBalls !== 0 || (match.inningsScores?.length ?? 0) > 0) {
        return sendError(response, 409, 'MATCH_HAS_HISTORY', 'Team names can only change before the first delivery; existing match history was preserved');
      }
      const updated = await MatchModel.findOneAndUpdate(
        { matchId: id, status: 'live', innings: 1, lastSeq: 0, runs: 0, wickets: 0, legalBalls: 0 },
        { $set: { teamA, teamB, teamAId: teamIdentifier(teamA), teamBId: teamIdentifier(teamB), battingTeam: teamA, bowlingTeam: teamB } },
        { new: true, runValidators: true },
      ).lean();
      if (!updated) return sendError(response, 409, 'MATCH_HAS_HISTORY', 'Match state changed; team names were not changed');
      return response.json({ matchId: id, teamA: updated.teamA, teamB: updated.teamB });
    } catch (error) { return next(error); }
  });

  router.put('/:id/lineup/:innings', authenticate, requireRole('admin'), async (request, response, next) => {
    const { id } = request.params;
    const innings = Number(request.params.innings);
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    if (!Number.isSafeInteger(innings) || innings < 1) return sendError(response, 400, 'INVALID_INNINGS', 'innings must be a positive integer');
    const cleanOrder = (value, min) => Array.isArray(value) && value.length >= min && value.length <= 11
      && value.every((name) => typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 80)
      && new Set(value.map((name) => name.trim().toLowerCase())).size === value.length
      ? value.map((name) => name.trim()) : null;
    const battingOrder = cleanOrder(request.body?.battingOrder, 2);
    const proposedBowlingOrder = cleanOrder(request.body?.bowlingOrder, 1);
    if (!battingOrder || !proposedBowlingOrder) return sendError(response, 422, 'INVALID_LINEUP', 'Provide 2 to 11 unique batters and 1 to 11 unique bowlers by name');
    try {
      const match = await MatchModel.findOne({ matchId: id }).lean();
      if (!match) return sendError(response, 404, 'MATCH_NOT_FOUND', 'Match not found');
      if (match.status !== 'live' || innings < match.innings || innings > match.innings + 1) {
        return sendError(response, 409, 'LINEUP_LOCKED', 'A lineup can only be set for the current or next live innings');
      }
      const oversLimit = match.oversLimit ?? 20;
      const minimumBowlers = oversLimit === 20 ? 5 : (oversLimit > 1 ? 2 : 1);
      if (proposedBowlingOrder.length < minimumBowlers) return sendError(response, 422, 'INVALID_LINEUP', `This innings requires at least ${minimumBowlers} unique bowlers`);
      const bowlingOrder = proposedBowlingOrder;
      if (innings === match.innings && ((match.striker && !battingOrder.includes(match.striker)) || (match.nonStriker && !battingOrder.includes(match.nonStriker))
        || (match.activeBowler && !bowlingOrder.includes(match.activeBowler))
        || (match.dismissedBatters ?? []).some((name) => !battingOrder.includes(name)))) {
        return sendError(response, 409, 'LINEUP_CONFLICT', 'The lineup must preserve all current and dismissed player state');
      }
      const inningsRosters = [...(match.inningsRosters ?? []).filter((item) => item.innings !== innings), { innings, battingOrder, bowlingOrder }];
      const updated = await MatchModel.findOneAndUpdate(
        { matchId: id, innings: match.innings, status: 'live', lastSeq: match.lastSeq },
        { $set: { inningsRosters } },
        { new: true, runValidators: true },
      ).lean();
      if (!updated) return sendError(response, 409, 'LINEUP_CONFLICT', 'Match state changed; reload and retry');
      return response.json({ matchId: id, innings, battingOrder, bowlingOrder });
    } catch (error) { return next(error); }
  });

  router.post('/:id/predictions', authenticate, requireRole('fan'), async (request, response, next) => {
    const { id } = request.params;
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) {
      return sendError(response, 422, 'INVALID_PREDICTION', 'Prediction data is required');
    }
    try {
      const prediction = await placePrediction({
        userId: request.user.id,
        matchId: id,
        innings: request.body.innings,
        over: request.body.over,
        bucket: request.body.bucket,
      });
      return response.status(201).json(prediction);
    } catch (error) {
      return next(error);
    }
  });

  router.get('/:id/predictions/me', authenticate, requireRole('fan'), async (request, response, next) => {
    const { id } = request.params;
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    try {
      const match = await MatchModel.findOne({ matchId: id }).lean();
      if (!match) return sendError(response, 404, 'MATCH_NOT_FOUND', 'Match not found');
      const stored = await PredictionModel.find({ matchId: id, userId: request.user.id })
        .sort({ innings: 1, over: 1 })
        .lean();
      const predictions = stored.map((prediction) => ({
        id: String(prediction._id),
        matchId: prediction.matchId,
        innings: prediction.innings,
        over: prediction.over,
        bucket: prediction.bucket,
        points: prediction.points,
        actualRuns: prediction.actualRuns ?? null,
        scoredAt: prediction.scoredAt ?? null,
        createdAt: prediction.createdAt,
      }));
      return response.json({ predictions });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/:id/leaderboard', async (request, response, next) => {
    const { id } = request.params;
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    try {
      const match = await MatchModel.findOne({ matchId: id }).lean();
      if (!match) return sendError(response, 404, 'MATCH_NOT_FOUND', 'Match not found');
      const leaderboard = await leaderboardBuilder({ PredictionModel, UserModel, matchId: id });
      return response.json({ leaderboard });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/:id/chat', async (request, response, next) => {
    const { id } = request.params;
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    let limit = 40;
    if (request.query.limit !== undefined) {
      const value = request.query.limit;
      if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 100) {
        return sendError(response, 400, 'INVALID_LIMIT', 'limit must be an integer from 1 to 100');
      }
      limit = Number(value);
    }
    try {
      const match = await MatchModel.findOne({ matchId: id }).lean();
      if (!match) return sendError(response, 404, 'MATCH_NOT_FOUND', 'Match not found');
      const stored = await ChatModel.find({ matchId: id })
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate('userId', 'name')
        .lean();
      const chats = stored.reverse().map((chat) => ({
        id: String(chat._id),
        userId: String(chat.userId?._id || chat.userId),
        name: chat.userId?.name || 'Fan',
        matchId: chat.matchId,
        text: chat.text,
        createdAt: chat.createdAt,
      }));
      return response.json({ chats });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/:id/chat', authenticate, requireRole('fan'), async (request, response, next) => {
    const { id } = request.params;
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    try {
      const chat = await chatSender({
        userId: request.user.id,
        name: request.user.name,
        matchId: id,
        text: request.body?.text,
      });
      return response.status(201).json({ chat });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/:id/ask', async (request, response, next) => {
    const { id } = request.params;
    if (!matchIdPattern.test(id)) return sendError(response, 400, 'INVALID_MATCH_ID', 'matchId must be 1 to 64 letters, digits, underscores, or hyphens');
    try {
      const result = await askMatch({ matchId: id, question: request.body?.question });
      return response.json({ answer: result.answer });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
