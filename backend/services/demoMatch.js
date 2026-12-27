import { Match } from '../models/match.js';

export async function ensureDemoMatch(MatchModel = Match) {
  return MatchModel.findOneAndUpdate(
    { matchId: 'demo' },
    {
      // Keep the demo perpetual and never revive a match explicitly marked complete.
      $set: {
        inningsLimit: 0,
        teamAId: 'chennai-comets',
        teamBId: 'mumbai-meteors',
      },
      $setOnInsert: {
        matchId: 'demo',
        teamA: 'Chennai Comets',
        teamB: 'Mumbai Meteors',
        teamAId: 'chennai-comets',
        teamBId: 'mumbai-meteors',
        battingTeam: 'Chennai Comets',
        bowlingTeam: 'Mumbai Meteors',
        target: null,
        innings: 1,
        inningsLimit: 0,
        inningsScores: [],
        result: null,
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
