import { Match } from '../models/match.js';

export async function ensureDemoMatch(MatchModel = Match) {
  return MatchModel.findOneAndUpdate(
    { matchId: 'demo' },
    {
      $set: { status: 'live' },
      $setOnInsert: {
        matchId: 'demo',
        teamA: 'Chennai Comets',
        teamB: 'Mumbai Meteors',
        status: 'live',
        innings: 1,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        currentOverRuns: 0,
        lastSeq: 0,
        lockedInnings: null,
        lockedOver: null,
        predictionRevision: 0,
        oversLimit: 20,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
}
