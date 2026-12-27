export function applyBallToScorecards(scorecards, ball) {
  const inningsNumber = ball.innings;
  const existing = scorecards.find((item) => item.innings === inningsNumber);
  const innings = existing ? { ...existing, extras: { ...existing.extras }, batters: existing.batters.map((batter) => ({ ...batter })) } : {
    innings: inningsNumber,
    battingTeam: inningsNumber % 2 === 1 ? ball.score?.teamA : ball.score?.teamB,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batters: [],
    fallOfWickets: [],
    partnerships: [],
  };
  innings.runs += ball.runs;
  innings.wickets += ball.wicket ? 1 : 0;
  innings.legalBalls += ball.isLegal ? 1 : 0;
  innings.overs = `${Math.floor(innings.legalBalls / 6)}.${innings.legalBalls % 6}`;
  innings.extras.wides += ball.extras?.wide || 0;
  innings.extras.noBalls += ball.extras?.noBall || 0;
  innings.extras.byes += ball.extras?.bye || 0;
  innings.extras.legByes += ball.extras?.legBye || 0;

  let batter = innings.batters.find((item) => item.name === ball.batter);
  if (!batter) {
    batter = { name: ball.batter, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: null, notOut: true };
    innings.batters.push(batter);
  }
  batter.runs += ball.batterRuns;
  if (!(ball.extras?.wide > 0)) batter.ballsFaced += 1;
  if (ball.batterRuns === 4) batter.fours += 1;
  if (ball.batterRuns === 6) batter.sixes += 1;
  batter.strikeRate = batter.ballsFaced === 0 ? 0 : Math.round((batter.runs * 1000) / batter.ballsFaced) / 10;
  if (ball.wicket) {
    const dismissedName = ball.dismissedBatter || ball.batter;
    let dismissed = innings.batters.find((item) => item.name === dismissedName);
    if (!dismissed) {
      dismissed = { name: dismissedName, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, strikeRate: 0 };
      innings.batters.push(dismissed);
    }
    dismissed.dismissal = { type: ball.wicket };
    dismissed.notOut = false;
    innings.fallOfWickets ||= [];
    innings.fallOfWickets.push({
      wicket: innings.wickets,
      batter: dismissedName,
      dismissal: ball.wicket,
      ...(Number.isFinite(ball.score?.runs) ? { score: ball.score.runs } : {}),
      over: `${Math.max(0, ball.over - 1)}.${Math.max(0, ball.ball - 1)}`,
    });
  }
  innings.currentPartnership = ball.score?.currentPartnership ?? innings.currentPartnership ?? null;
  innings.batters.sort((left, right) => right.runs - left.runs || left.name.localeCompare(right.name));

  return [...scorecards.filter((item) => item.innings !== inningsNumber), innings]
    .sort((left, right) => left.innings - right.innings);
}
