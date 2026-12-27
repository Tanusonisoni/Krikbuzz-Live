import mongoose from 'mongoose';
import { Match } from '../models/match.js';
import { Ball } from '../models/ball.js';
import { Prediction } from '../models/prediction.js';
import { User } from '../models/user.js';
import { AppError } from './errors.js';

const buckets = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs) {
  if (!Number.isSafeInteger(runs) || runs < 0) throw new TypeError('Over runs must be a non-negative integer');
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function predictionPoints(predictedBucket, actualRuns) {
  const actual = bucketForRuns(actualRuns);
  const difference = Math.abs(buckets.indexOf(predictedBucket) - buckets.indexOf(actual));
  return difference === 0 ? 10 : difference === 1 ? 3 : 0;
}

export async function scoreCompletedOver({ PredictionModel = Prediction, matchId, innings, over, runs, session, now = () => new Date() }) {
  const open = await PredictionModel.find({ matchId, innings, over, scoredAt: null }).session(session).lean();
  for (const prediction of open) {
    await PredictionModel.updateOne(
      { _id: prediction._id, scoredAt: null },
      { $set: { points: predictionPoints(prediction.bucket, runs), actualRuns: runs, scoredAt: now() } },
      { session },
    );
  }
  return open.length;
}

export function createPredictionService({
  MatchModel = Match,
  BallModel = Ball,
  PredictionModel = Prediction,
  startSession = () => mongoose.startSession(),
} = {}) {
  return async function placePrediction({ userId, matchId, innings, over, bucket }) {
    if (!buckets.includes(bucket)) throw new AppError(422, 'INVALID_PREDICTION', 'bucket must be 0-5, 6-10, or 11+');
    if (!Number.isSafeInteger(innings) || innings < 1 || !Number.isSafeInteger(over) || over < 1) {
      throw new AppError(422, 'INVALID_PREDICTION', 'innings and over must be positive integers');
    }

    const session = await startSession();
    try {
      let prediction;
      await session.withTransaction(async () => {
        const match = await MatchModel.findOne({ matchId }).session(session).lean();
        if (!match) throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
        if (match.status !== 'live') throw new AppError(409, 'MATCH_NOT_LIVE', 'Predictions are closed for this match');
        const nextOver = Math.floor(match.legalBalls / 6) + 1;
        if (innings !== match.innings || over !== nextOver) {
          throw new AppError(409, 'PREDICTION_CLOSED', 'Only the next not-yet-started over is open');
        }
        let alreadyStarted = match.lockedInnings === innings && match.lockedOver === over;
        if (!alreadyStarted && match.lockedInnings == null && match.lockedOver == null) {
          alreadyStarted = Boolean(await BallModel.exists({ matchId, innings, over }).session(session));
        }
        if (alreadyStarted) {
          throw new AppError(409, 'PREDICTION_CLOSED', 'This over has already started');
        }

        const revision = match.predictionRevision ?? 0;
        const updated = await MatchModel.findOneAndUpdate(
          {
            matchId,
            lastSeq: match.lastSeq,
            $or: [{ predictionRevision: revision }, { predictionRevision: { $exists: false } }],
            $nor: [{ lockedInnings: innings, lockedOver: over }],
          },
          { $inc: { predictionRevision: 1 } },
          { new: true, session },
        );
        if (!updated) throw new AppError(409, 'PREDICTION_CLOSED', 'This over started before the prediction could be saved');

        const [created] = await PredictionModel.create([{
          userId,
          matchId,
          innings,
          over,
          bucket,
          points: 0,
          scoredAt: null,
        }], { session });
        prediction = created.toObject ? created.toObject() : created;
      });
      return prediction;
    } catch (error) {
      if (error?.code === 11000) throw new AppError(409, 'PREDICTION_EXISTS', 'You already predicted this over');
      throw error;
    } finally {
      await session.endSession();
    }
  };
}

export const placePrediction = createPredictionService();

export async function buildLeaderboard({ PredictionModel = Prediction, UserModel = User, matchId }) {
  const rows = await PredictionModel.aggregate([
    { $match: { matchId } },
    { $group: {
      _id: '$userId',
      points: { $sum: '$points' },
      totalPredictions: { $sum: 1 },
      completedPredictions: {
        $sum: { $cond: [{ $ne: [{ $ifNull: ['$scoredAt', null] }, null] }, 1, 0] },
      },
      correctPredictions: {
        $sum: {
          $cond: [
            { $and: [
              { $ne: [{ $ifNull: ['$scoredAt', null] }, null] },
              { $eq: ['$points', 10] },
            ] },
            1,
            0,
          ],
        },
      },
    } },
    { $lookup: { from: UserModel.collection.name, localField: '_id', foreignField: '_id', as: 'user' } },
    { $unwind: '$user' },
    { $project: { _id: 0, name: '$user.name', points: 1, totalPredictions: 1, completedPredictions: 1, correctPredictions: 1 } },
    { $sort: { points: -1, name: 1 } },
  ]);
  let previousPoints;
  let previousRank;
  return rows.map((row, index) => {
    const rank = row.points === previousPoints ? previousRank : index + 1;
    previousPoints = row.points;
    previousRank = rank;
    return {
      rank,
      name: row.name,
      points: row.points,
      totalPredictions: row.totalPredictions,
      completedPredictions: row.completedPredictions,
      correctPredictions: row.correctPredictions,
      accuracy: row.completedPredictions > 0
        ? Number(((row.correctPredictions / row.completedPredictions) * 100).toFixed(1))
        : null,
    };
  });
}
