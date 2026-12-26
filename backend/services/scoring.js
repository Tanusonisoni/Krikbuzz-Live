export function deliveryCoordinates(legalBalls) {
  return { over: Math.floor(legalBalls / 6) + 1, ball: (legalBalls % 6) + 1 };
}

export function runRate(runs, legalBalls) {
  return legalBalls === 0 ? 0 : (runs * 6) / legalBalls;
}

export function deliveryTotal(batterRuns, extras = {}) {
  const keys = ['wide', 'noBall', 'bye', 'legBye'];
  if (!Number.isSafeInteger(batterRuns) || batterRuns < 0) throw new TypeError('Batter runs must be a non-negative integer');
  for (const key of keys) {
    const value = extras[key] ?? 0;
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`Extra ${key} must be a non-negative integer`);
  }
  if ((extras.wide ?? 0) > 0 && (extras.noBall ?? 0) > 0) throw new TypeError('A delivery cannot be both a wide and a no-ball');
  return batterRuns + keys.reduce((sum, key) => sum + (extras[key] ?? 0), 0);
}

export function isLegalDelivery(extras = {}) {
  return (extras.wide ?? 0) === 0 && (extras.noBall ?? 0) === 0;
}

export function applyDelivery(match, delivery) {
  if (!Number.isSafeInteger(delivery.runs) || delivery.runs < 0) throw new TypeError('Delivery runs must be a non-negative integer');
  if (typeof delivery.isLegal !== 'boolean') throw new TypeError('Delivery legality must be specified');
  const runs = match.runs + delivery.runs;
  const wickets = match.wickets + (delivery.wicket ? 1 : 0);
  const legalBalls = match.legalBalls + (delivery.isLegal ? 1 : 0);
  const inningsComplete = wickets >= 10 || legalBalls >= match.oversLimit * 6;

  if (inningsComplete) {
    return { ...match, innings: match.innings + 1, runs: 0, wickets: 0, legalBalls: 0 };
  }
  return { ...match, runs, wickets, legalBalls };
}

export function scoreSnapshot(match) {
  return {
    matchId: match.matchId,
    teamA: match.teamA,
    teamB: match.teamB,
    status: match.status,
    innings: match.innings,
    runs: match.runs,
    wickets: match.wickets,
    legalBalls: match.legalBalls,
    overs: `${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6}`,
    runRate: runRate(match.runs, match.legalBalls),
    lastSeq: match.lastSeq,
  };
}
