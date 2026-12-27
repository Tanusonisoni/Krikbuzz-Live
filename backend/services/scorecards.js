import { Ball } from '../models/ball.js';
import { Match } from '../models/match.js';
import { AppError } from './errors.js';

export function createScorecardService({ MatchModel = Match, BallModel = Ball } = {}) {
  return async function getScorecards(matchId) {
    const match = await MatchModel.findOne({ matchId }).lean();
    if (!match) throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');

    const [facts = {}] = await BallModel.aggregate([
      { $match: { matchId } },
      { $facet: {
        innings: [
          { $group: {
            _id: '$innings',
            runs: { $sum: '$runs' },
            wickets: { $sum: { $cond: [{ $ne: ['$wicket', null] }, 1, 0] } },
            legalBalls: { $sum: { $cond: ['$isLegal', 1, 0] } },
            wides: { $sum: { $ifNull: ['$extras.wide', 0] } },
            noBalls: { $sum: { $ifNull: ['$extras.noBall', 0] } },
            byes: { $sum: { $ifNull: ['$extras.bye', 0] } },
            legByes: { $sum: { $ifNull: ['$extras.legBye', 0] } },
          } },
          { $sort: { _id: 1 } },
        ],
        batters: [
          { $group: {
            _id: { innings: '$innings', name: '$batter' },
            runs: { $sum: '$batterRuns' },
            ballsFaced: { $sum: { $cond: [{ $eq: [{ $ifNull: ['$extras.wide', 0] }, 0] }, 1, 0] } },
            fours: { $sum: { $cond: [{ $eq: ['$batterRuns', 4] }, 1, 0] } },
            sixes: { $sum: { $cond: [{ $eq: ['$batterRuns', 6] }, 1, 0] } },
          } },
          { $sort: { '_id.innings': 1, runs: -1, '_id.name': 1 } },
        ],
        dismissals: [
          { $match: { wicket: { $ne: null } } },
          { $group: { _id: { innings: '$innings', name: { $ifNull: ['$dismissedBatter', '$batter'] } }, dismissal: { $first: '$wicket' } } },
        ],
        bowlers: [
          { $match: { bowler: { $type: 'string' } } },
          { $group: {
            _id: { innings: '$innings', name: '$bowler', over: '$over' },
            runs: { $sum: { $subtract: ['$runs', { $add: [{ $ifNull: ['$extras.bye', 0] }, { $ifNull: ['$extras.legBye', 0] }] }] } },
            legalBalls: { $sum: { $cond: ['$isLegal', 1, 0] } },
            wickets: { $sum: { $cond: [{ $in: ['$wicket', ['bowled', 'caught', 'lbw', 'stumped']] }, 1, 0] } },
          } },
          { $group: {
            _id: { innings: '$_id.innings', name: '$_id.name' },
            runs: { $sum: '$runs' }, legalBalls: { $sum: '$legalBalls' }, wickets: { $sum: '$wickets' },
            overs: { $push: { legalBalls: '$legalBalls', runs: '$runs' } },
          } },
          { $sort: { '_id.innings': 1, '_id.name': 1 } },
        ],
      } },
    ]);

    const inningsByNumber = new Map((match.inningsScores ?? []).map((row) => [row.innings, {
      innings: row.innings,
      battingTeam: row.team,
      runs: row.runs,
      wickets: row.wickets,
      legalBalls: row.legalBalls,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
      batters: [],
      bowlers: [],
      partnerships: [],
    }]));
    for (const row of facts.innings ?? []) {
      const innings = row._id;
      inningsByNumber.set(innings, {
        innings,
        battingTeam: innings % 2 === 1 ? match.teamA : match.teamB,
        runs: row.runs,
        wickets: row.wickets,
        legalBalls: row.legalBalls,
        extras: { wides: row.wides, noBalls: row.noBalls, byes: row.byes, legByes: row.legByes },
        batters: [],
        bowlers: [],
        partnerships: [],
      });
    }
    if (!inningsByNumber.has(match.innings)) {
      inningsByNumber.set(match.innings, {
        innings: match.innings,
        battingTeam: match.innings % 2 === 1 ? match.teamA : match.teamB,
        runs: match.runs,
        wickets: match.wickets,
        legalBalls: match.legalBalls,
        extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
        batters: [],
        bowlers: [],
        partnerships: [],
      });
    }
    for (const batter of facts.batters ?? []) {
      const innings = inningsByNumber.get(batter._id.innings);
      if (!innings) continue;
      innings.batters.push({
        name: batter._id.name,
        runs: batter.runs,
        ballsFaced: batter.ballsFaced,
        fours: batter.fours,
        sixes: batter.sixes,
        dismissal: null,
        strikeRate: batter.ballsFaced === 0 ? 0 : Math.round((batter.runs * 1000) / batter.ballsFaced) / 10,
      });
    }
    for (const dismissed of facts.dismissals ?? []) {
      const innings = inningsByNumber.get(dismissed._id.innings);
      if (!innings) continue;
      let batter = innings.batters.find((item) => item.name === dismissed._id.name);
      if (!batter) {
        batter = { name: dismissed._id.name, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: null };
        innings.batters.push(batter);
      }
      batter.dismissal = { type: dismissed.dismissal };
    }
    for (const partnership of match.partnerships ?? []) {
      const innings = inningsByNumber.get(partnership.innings);
      if (innings) innings.partnerships.push({
        batter1: partnership.batter1, batter2: partnership.batter2,
        runs: partnership.runs, balls: partnership.balls, wicket: partnership.wicket ?? null,
      });
    }
    for (const bowler of facts.bowlers ?? []) {
      const innings = inningsByNumber.get(bowler._id.innings);
      if (!innings) continue;
      innings.bowlers.push({
        name: bowler._id.name,
        overs: `${Math.floor(bowler.legalBalls / 6)}.${bowler.legalBalls % 6}`,
        maidens: bowler.overs.filter((over) => over.legalBalls === 6 && over.runs === 0).length,
        runs: bowler.runs,
        wickets: bowler.wickets,
        economy: bowler.legalBalls === 0 ? 0 : Math.round((bowler.runs * 6 * 100) / bowler.legalBalls) / 100,
      });
    }
    const scorecards = [...inningsByNumber.values()]
      .sort((left, right) => left.innings - right.innings)
      .map((innings) => ({
        ...innings,
        overs: `${Math.floor(innings.legalBalls / 6)}.${innings.legalBalls % 6}`,
      }));
    return { matchId, lastSeq: match.lastSeq, scorecards };
  };
}

export const getMatchScorecards = createScorecardService();
