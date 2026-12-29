export function deliveryCoordinates(legalBalls) {
  return { over: Math.floor(legalBalls / 6) + 1, ball: (legalBalls % 6) + 1 };
}

export function runRate(runs, legalBalls) {
  return legalBalls === 0 ? 0 : (runs * 6) / legalBalls;
}

export function teamIdentifier(name) {
  if (typeof name !== 'string') return null;
  const identifier = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return identifier || null;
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

export function nextBowlerSelection(bowlingOrder, currentBowler, currentIndex, oversByBowler = new Map(), oversLimit = 20) {
  const order = [...new Set((Array.isArray(bowlingOrder) ? bowlingOrder : []).filter((name) => typeof name === 'string' && name.trim()).map((name) => name.trim()))];
  if (order.length < 2) return null;
  const currentOrderIndex = order.indexOf(currentBowler);
  const start = currentOrderIndex >= 0 ? currentOrderIndex : (Number.isSafeInteger(currentIndex) ? currentIndex : 0);
  const maxOvers = oversLimit === 20 ? 4 : null;
  for (let offset = 1; offset <= order.length; offset += 1) {
    const index = (start + offset) % order.length;
    const name = order[index];
    if (name === currentBowler) continue;
    if (maxOvers !== null && (oversByBowler.get(name) ?? 0) >= maxOvers) continue;
    return { name, index };
  }
  return null;
}

export function advancePlayerState(match, delivery, { overCompleted = false, nextBowler = null } = {}) {
  const order = Array.isArray(match.battingOrder) ? match.battingOrder.filter(Boolean) : [];
  const bowlers = Array.isArray(match.bowlingOrder) ? match.bowlingOrder.filter(Boolean) : [];
  const dismissedBatters = [...(match.dismissedBatters ?? [])];
  let striker = match.striker ?? order[match.nextBatterIndex ?? 0] ?? (dismissedBatters.includes(delivery.batter) ? null : delivery.batter) ?? null;
  if (dismissedBatters.includes(striker)) striker = order.find((name) => !dismissedBatters.includes(name)) ?? null;
  let nonStriker = match.nonStriker ?? order.find((name) => name !== striker && !dismissedBatters.includes(name)) ?? null;
  let nextBatterIndex = match.nextBatterIndex ?? 0;
  const physicalRuns = delivery.batterRuns + (delivery.extras?.bye ?? 0) + (delivery.extras?.legBye ?? 0)
    + Math.max(0, (delivery.extras?.wide ?? 0) - ((delivery.extras?.wide ?? 0) > 0 ? 1 : 0))
    + Math.max(0, (delivery.extras?.noBall ?? 0) - ((delivery.extras?.noBall ?? 0) > 0 ? 1 : 0));
  if (physicalRuns % 2 === 1) [striker, nonStriker] = [nonStriker, striker];

  const dismissedBatter = delivery.wicket ? (delivery.dismissedBatter ?? striker) : null;
  if (dismissedBatter) {
    if (dismissedBatter !== striker && dismissedBatter !== nonStriker) throw new TypeError('Dismissed batter must be in the active batting pair');
    if (delivery.wicket !== 'run out' && dismissedBatter !== striker) throw new TypeError('Only a run out can dismiss the non-striker');
    dismissedBatters.push(dismissedBatter);
    const replacement = order.slice(nextBatterIndex).find((name) => !dismissedBatters.includes(name) && name !== striker && name !== nonStriker) ?? null;
    nextBatterIndex = replacement ? order.indexOf(replacement) + 1 : order.length;
    if (striker === dismissedBatter) striker = replacement;
    else nonStriker = replacement;
  }

  // Resolve a last-ball wicket before changing ends for the next over.
  if (overCompleted) [striker, nonStriker] = [nonStriker, striker];

  let activeBowler = match.activeBowler ?? bowlers[match.bowlingIndex ?? 0] ?? delivery.bowler ?? null;
  let bowlingIndex = match.bowlingIndex ?? 0;
  if (overCompleted && nextBowler) {
    activeBowler = nextBowler.name;
    bowlingIndex = nextBowler.index;
  } else if (overCompleted && bowlers.length > 1) {
    bowlingIndex = (bowlingIndex + 1) % bowlers.length;
    if (bowlers[bowlingIndex] === activeBowler) bowlingIndex = (bowlingIndex + 1) % bowlers.length;
    activeBowler = bowlers[bowlingIndex];
  }
  const pair = match.currentPartnership ?? { striker: match.striker, nonStriker: match.nonStriker, runs: 0, balls: 0 };
  const partnerships = [...(match.partnerships ?? [])];
  const currentPartnership = delivery.wicket
    ? { striker, nonStriker, runs: 0, balls: 0 }
    : { striker, nonStriker, runs: (pair.runs ?? 0) + delivery.runs, balls: (pair.balls ?? 0) + (delivery.extras?.wide ? 0 : 1) };
  if (delivery.wicket && pair.striker && pair.nonStriker) partnerships.push({
    innings: match.innings ?? 1, batter1: pair.striker, batter2: pair.nonStriker,
    runs: (pair.runs ?? 0) + delivery.runs,
    balls: (pair.balls ?? 0) + (delivery.extras?.wide ? 0 : 1),
    wicket: delivery.wicket,
  });
  return { striker, nonStriker, dismissedBatters, nextBatterIndex, activeBowler, bowlingIndex, currentPartnership, partnerships };
}

export function applyDelivery(match, delivery) {
  if (!Number.isSafeInteger(delivery.runs) || delivery.runs < 0) throw new TypeError('Delivery runs must be a non-negative integer');
  if (typeof delivery.isLegal !== 'boolean') throw new TypeError('Delivery legality must be specified');
  const runs = match.runs + delivery.runs;
  const wickets = match.wickets + (delivery.wicket ? 1 : 0);
  const legalBalls = match.legalBalls + (delivery.isLegal ? 1 : 0);
  const inningsComplete = wickets >= 10 || legalBalls >= match.oversLimit * 6;

  const battingFirst = match.innings % 2 === 1;
  const battingTeam = battingFirst ? match.teamA : match.teamB;
  const bowlingTeam = battingFirst ? match.teamB : match.teamA;
  const firstInningsRuns = (match.inningsScores ?? []).find((score) => score.innings === 1)?.runs;
  const updated = {
    ...match,
    teamAId: match.teamAId ?? teamIdentifier(match.teamA),
    teamBId: match.teamBId ?? teamIdentifier(match.teamB),
    battingTeam,
    bowlingTeam,
    target: match.target ?? (match.innings === 2 && firstInningsRuns !== undefined ? firstInningsRuns + 1 : null),
    runs,
    wickets,
    legalBalls,
    completedInnings: null,
  };
  if (!inningsComplete) return updated;

  const completedInnings = {
    innings: match.innings,
    team: battingTeam,
    runs,
    wickets,
    legalBalls,
  };
  const inningsScores = [...(match.inningsScores ?? []), completedInnings];
  updated.inningsScores = inningsScores;
  updated.completedInnings = match.innings;

  const inningsLimit = match.inningsLimit === undefined ? 2 : match.inningsLimit;
  if (inningsLimit > 0 && match.innings >= inningsLimit) {
    const first = inningsScores.find((score) => score.innings === 1);
    const second = inningsScores.find((score) => score.innings === 2);
    let result = 'Match complete';
    if (first && second) {
      if (first.runs === second.runs) result = 'Match tied';
      else if (first.runs > second.runs || second.wickets >= 10) {
        const margin = Math.abs(first.runs - second.runs);
        const winner = first.runs > second.runs ? first.team : second.team;
        result = `${winner} won by ${margin} run${margin === 1 ? '' : 's'}`;
      } else result = `${second.team} won by ${10 - second.wickets} wickets`;
    }
    return { ...updated, status: 'complete', result };
  }

  return {
    ...updated,
    innings: match.innings + 1,
    battingTeam: (match.innings + 1) % 2 === 1 ? match.teamA : match.teamB,
    bowlingTeam: (match.innings + 1) % 2 === 1 ? match.teamB : match.teamA,
    target: match.innings + 1 === 2 ? runs + 1 : null,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
  };
}

export function scoreSnapshot(match) {
  const firstInningsRuns = (match.inningsScores ?? []).find((score) => score.innings === 1)?.runs;
  return {
    matchId: match.matchId,
    teamA: match.teamA,
    teamB: match.teamB,
    teamAId: match.teamAId ?? teamIdentifier(match.teamA),
    teamBId: match.teamBId ?? teamIdentifier(match.teamB),
    battingTeam: match.innings % 2 === 1 ? match.teamA : match.teamB,
    bowlingTeam: match.innings % 2 === 1 ? match.teamB : match.teamA,
    status: match.status,
    result: match.result ?? null,
    target: match.target ?? (match.innings === 2 && firstInningsRuns !== undefined ? firstInningsRuns + 1 : null),
    innings: match.innings,
    runs: match.runs,
    wickets: match.wickets,
    legalBalls: match.legalBalls,
    overs: `${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6}`,
    runRate: runRate(match.runs, match.legalBalls),
    striker: match.striker ?? null,
    nonStriker: match.nonStriker ?? null,
    bowler: match.activeBowler ?? null,
    currentPartnership: match.currentPartnership ?? null,
    lastSeq: match.lastSeq,
  };
}
