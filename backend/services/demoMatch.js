import { Match } from '../models/match.js';
import { Ball } from '../models/ball.js';

export async function ensureDemoMatch(MatchModel = Match, BallModel = Ball) {
  const match = await MatchModel.findOneAndUpdate(
    { matchId: 'demo' },
    {
      // Keep the demo perpetual and never revive a match explicitly marked complete.
      $set: {
        inningsLimit: 0,
      },
      $setOnInsert: {
        matchId: 'demo',
        teamA: 'Australia',
        teamB: 'India',
        teamAId: 'australia',
        teamBId: 'india',
        battingTeam: 'Australia',
        bowlingTeam: 'India',
        target: null,
        innings: 1,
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

  // Only backfill the legacy sample fixture. Never replace an admin lineup.
  if (match.status !== 'live' || match.teamA !== 'Chennai Comets' || match.teamB !== 'Mumbai Meteors'
    || match.inningsRosters?.length || match.battingOrder?.length || match.bowlingOrder?.length
    || match.striker || match.nonStriker || match.activeBowler) return match;

  const chennai = ['S. Iyer', 'D. Singh', 'N. Das', 'J. Roy', 'T. Kumar', 'P. Sen',
    'V. Anand', 'R. Das', 'B. Lal', 'A. Nair', 'K. Shah'];
  const mumbai = ['R. Patel', 'K. Rao', 'A. Sharma', 'M. Khan', 'P. Jain', 'S. Mehta',
    'N. Joshi', 'V. Gupta', 'A. Ali', 'T. Verma', 'H. Desai'];
  // The perpetual simulator reuses these for odd and even innings.
  const inningsRosters = [
    { innings: 1, battingOrder: chennai, bowlingOrder: mumbai.slice(-5) },
    { innings: 2, battingOrder: mumbai, bowlingOrder: chennai.slice(-5) },
  ];
  const fields = { inningsRosters };
  if (match.wickets && !match.dismissedBatters?.length) {
    const wickets = await BallModel.find({
      matchId: 'demo', innings: match.innings, wicket: { $ne: null },
    }).select('dismissedBatter batter').lean();
    const out = [...new Set(wickets.map(ball => ball.dismissedBatter || ball.batter).filter(Boolean))];
    if (out.length !== match.wickets) return match;
    fields.dismissedBatters = out;
  }

  // Guard against a concurrent admin save, simulator tick, or second instance.
  return (await MatchModel.findOneAndUpdate({
    matchId: 'demo', status: 'live', teamA: match.teamA, teamB: match.teamB,
    innings: match.innings, lastSeq: match.lastSeq, updatedAt: match.updatedAt,
    'inningsRosters.0': { $exists: false },
    'battingOrder.0': { $exists: false },
    'bowlingOrder.0': { $exists: false },
  }, { $set: fields }, { new: true, runValidators: true })) ?? match;
}
