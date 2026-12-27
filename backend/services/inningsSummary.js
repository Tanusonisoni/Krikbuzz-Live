import { Ball } from '../models/ball.js';
import { Summary } from '../models/summary.js';

export function buildInningsSummary(matchId, innings, balls) {
  const runs = balls.reduce((total, ball) => total + ball.runs, 0);
  const wickets = balls.reduce((total, ball) => total + (ball.wicket ? 1 : 0), 0);
  const legalBalls = balls.reduce((total, ball) => total + (ball.isLegal ? 1 : 0), 0);
  const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
  const batters = new Map();
  for (const ball of balls) batters.set(ball.batter, (batters.get(ball.batter) || 0) + ball.batterRuns);
  const topScorer = [...batters.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0];
  const highestDelivery = [...balls].sort((left, right) => right.runs - left.runs || left.seq - right.seq)[0];
  const summary = `Innings ${innings} finished at ${runs}/${wickets} in ${overs} overs.`;
  const highlights = [
    `Final score: ${runs}/${wickets} after ${overs} overs.`,
    topScorer ? `Top scorer: ${topScorer[0]} with ${topScorer[1]} batter runs.` : 'No batter runs were recorded.',
    highestDelivery ? `Highest-total delivery: ${highestDelivery.batter}'s delivery added ${highestDelivery.runs} team runs.` : 'No deliveries were recorded.',
  ];
  return { matchId, innings, summary, highlights };
}

export function createInningsSummaryQueue({
  BallModel = Ball,
  SummaryModel = Summary,
  onError = (error) => console.error('Innings summary generation failed:', error.message),
} = {}) {
  const queue = [];
  const scheduled = new Set();
  const idleWaiters = [];
  let working = false;
  const drain = async () => {
    if (working) return;
    working = true;
    while (queue.length) {
      const { matchId, innings, key } = queue.shift();
      try {
        const balls = await BallModel.find({ matchId, innings }).sort({ seq: 1 }).lean();
        const summary = buildInningsSummary(matchId, innings, balls);
        await SummaryModel.findOneAndUpdate(
          { matchId, innings },
          { $setOnInsert: summary },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        );
      } catch (error) {
        onError(error);
      } finally {
        scheduled.delete(key);
      }
    }
    working = false;
    for (const resolve of idleWaiters.splice(0)) resolve();
  };
  return {
    enqueue(matchId, innings) {
      const key = `${matchId}:${innings}`;
      if (scheduled.has(key)) return false;
      scheduled.add(key);
      queue.push({ matchId, innings, key });
      void drain();
      return true;
    },
    idle() {
      if (!working && queue.length === 0) return Promise.resolve();
      return new Promise((resolve) => idleWaiters.push(resolve));
    },
  };
}

export const inningsSummaryQueue = createInningsSummaryQueue();
