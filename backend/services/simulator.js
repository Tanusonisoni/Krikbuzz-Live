function pick(values, random) {
  return values[Math.floor(random() * values.length)];
}

export function generateDelivery(random = Math.random) {
  const roll = random();
  let batterRuns = 0;
  let extras = { wide: 0, noBall: 0, bye: 0, legBye: 0 };
  let wicket = null;

  if (roll < 0.035) extras = { ...extras, wide: 1 };
  else if (roll < 0.06) extras = { ...extras, noBall: 1 };
  else if (roll < 0.085) extras = { ...extras, bye: 1 };
  else if (roll < 0.11) extras = { ...extras, legBye: 1 };
  else if (roll < 0.19) wicket = pick(['bowled', 'caught', 'lbw', 'run out'], random);
  else batterRuns = pick([0, 1, 2, 3, 4, 6], random);

  const runs = batterRuns + Object.values(extras).reduce((sum, value) => sum + value, 0);
  return {
    batterRuns,
    extras,
    wicket,
    commentary: wicket ? `Wicket (${wicket}). Delivery total: ${runs}.` : `Delivery total: ${runs}.`,
  };
}

export function startSimulator(record = async () => {}, { intervalMs = 1500, random = Math.random, onError = (error) => console.error('Simulator delivery failed:', error) } = {}) {
  let stopped = false;
  let timer;
  let wake;

  const loop = async () => {
    while (!stopped) {
      try {
        await record('demo', generateDelivery(random));
      } catch (error) {
        if (error?.code === 'MATCH_NOT_LIVE') break;
        if (!['BATTING_ROSTER_UNAVAILABLE', 'BATTING_ROSTER_EXHAUSTED', 'BATTER_UNAVAILABLE', 'INVALID_BATTING_STATE', 'BOWLING_ROSTER_UNAVAILABLE', 'BOWLING_ROSTER_EXHAUSTED', 'INVALID_BOWLING_STATE'].includes(error?.code)) onError(error);
      }
      if (stopped) break;
      await new Promise((resolve) => {
        wake = resolve;
        timer = setTimeout(resolve, intervalMs);
      });
      timer = undefined;
      wake = undefined;
    }
  };

  const loopPromise = loop();
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    wake?.();
    await loopPromise;
  };
}
