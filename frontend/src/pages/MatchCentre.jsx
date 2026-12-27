import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Panel from '../components/Panel.jsx';
import ConnectionBadge from '../components/ConnectionBadge.jsx';
import { api, errorMessage, liveSocketUrl } from '../services/api.js';
import { connectLiveMatch } from '../services/liveSocket.mjs';
import { applyBallToScorecards } from '../services/scorecards.mjs';
import { useAuth } from '../context/AuthContext.jsx';

const buckets = ['0-5', '6-10', '11+'];
const fmtOvers = (legalBalls = 0) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
const appendChatOnce = (messages, message) => messages.some((item) => item.id === message.id)
  ? messages
  : [...messages, message].slice(-40);

function PredictionPanel({ user, match, nextOver, buckets, prediction, setPrediction, busy, submitPrediction, currentPrediction, currentOverLocked, myPredictions, predictionLocked }) {
  const resultLabel = (item) => item.points === 10 ? 'Correct' : item.points === 3 ? 'Close' : 'Incorrect';
  return <Panel title="Predict the next over" eyebrow="Make your call" action={<span className="rounded-full bg-white/[.06] px-2.5 py-1 text-[11px] text-slate-400">Innings {match.innings} · Over {nextOver}</span>}>
    {!user ? <p className="text-sm text-slate-400"><Link className="font-bold text-lime hover:underline" to="/login">Log in</Link> to predict the next over.</p>
      : user.role !== 'fan' ? <p className="text-sm text-slate-400">Predictions are available to fan accounts.</p>
        : currentPrediction ? <div className="rounded-xl border border-lime/15 bg-lime/[.04] p-3"><p className="text-sm font-bold text-lime">Your prediction: {currentPrediction.bucket} runs · {predictionLocked(currentPrediction) ? 'locked' : 'saved'}</p>{currentPrediction.scoredAt && <p className="mt-1 text-xs text-slate-300">{resultLabel(currentPrediction)} · {currentPrediction.actualRuns === null ? 'actual total unavailable' : `${currentPrediction.actualRuns} actual runs`} · {currentPrediction.points} points</p>}</div>
          : currentOverLocked ? <p className="rounded-xl bg-white/[.03] p-3 text-sm text-slate-400">This over has started. Predictions are locked.</p>
            : match.status !== 'live' ? <p className="rounded-xl bg-white/[.03] p-3 text-sm text-slate-400">Predictions are closed for this match.</p>
              : <form onSubmit={submitPrediction}><fieldset><legend className="mb-3 text-sm text-slate-400">Total runs in over {nextOver}</legend><div className="grid grid-cols-3 gap-2">{buckets.map((bucket) => <label key={bucket} className={`cursor-pointer rounded-xl border px-2 py-3 text-center text-sm font-bold transition ${prediction === bucket ? 'border-lime bg-lime/10 text-lime' : 'border-white/10 bg-white/[.025] text-slate-300 hover:border-white/25'}`}><input className="sr-only" type="radio" name="prediction" value={bucket} checked={prediction === bucket} onChange={() => setPrediction(bucket)} />{bucket} runs</label>)}</div></fieldset><button disabled={busy === 'prediction'} className="mt-4 rounded-xl bg-lime px-4 py-2.5 text-sm font-extrabold text-ink disabled:opacity-50">{busy === 'prediction' ? 'Saving…' : 'Lock in prediction'}</button></form>}
    {user?.role === 'fan' && myPredictions.length > 0 && <div className="mt-4 border-t border-white/[.06] pt-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Recent predictions</p><ul className="mt-2 space-y-2">{myPredictions.slice(-5).reverse().map((item) => <li key={item.id} className="flex flex-wrap justify-between gap-x-3 text-xs"><span className="text-slate-300">Inn {item.innings} · over {item.over}: {item.bucket}</span><span className="text-slate-500">{item.scoredAt ? `${resultLabel(item)} · ${item.points} pts` : predictionLocked(item) ? 'Locked' : 'Saved'}</span></li>)}</ul></div>}
  </Panel>;
}

export default function MatchCentre() {
  const { user, token } = useAuth();
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [scorecards, setScorecards] = useState([]);
  const scorecardSeq = useRef(0);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const predictionRequest = useRef(0);
  const [connection, setConnection] = useState('connecting');
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [prediction, setPrediction] = useState('0-5');
  const [chatText, setChatText] = useState('');
  const [chat, setChat] = useState([]);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState('');

  const refreshPredictions = useCallback(async (matchId) => {
    const requestId = ++predictionRequest.current;
    try {
      const { data } = await api.get(`/matches/${encodeURIComponent(matchId)}/predictions/me`);
      if (requestId === predictionRequest.current) setMyPredictions(data.predictions || []);
    } catch {
      if (requestId === predictionRequest.current) setMyPredictions([]);
    }
  }, []);

  const applyEvent = useCallback((event) => {
    if (event.type === 'state') setMatch((old) => old ? { ...old, ...event.score } : event.score);
    if (event.type === 'ball') {
      if (event.score) setMatch((old) => old ? { ...old, ...event.score } : event.score);
      setBalls((old) => [event, ...old.filter((item) => item.seq !== event.seq)].slice(0, 24));
      if (Number.isSafeInteger(event.seq) && event.seq > scorecardSeq.current) {
        scorecardSeq.current = event.seq;
        setScorecards((old) => applyBallToScorecards(old, event));
      }
      const overCompleted = event.innings !== event.score?.innings
        || event.score?.status === 'complete'
        || (event.isLegal && event.score?.legalBalls % 6 === 0);
      if (token && match?.matchId && overCompleted) {
        void refreshPredictions(match.matchId);
      }
    }
    if (event.type === 'commentary') setBalls((old) => old.map((item) => item.seq === event.seq ? { ...item, commentary: event.commentary } : item));
    if (event.type === 'chat' && event.chat) setChat((old) => appendChatOnce(old, event.chat));
    if (event.type === 'leaderboard') setLeaderboard(event.leaderboard || []);
  }, [match?.matchId, token, refreshPredictions]);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true); setPageError('');
      try {
        const { data } = await api.get('/matches');
        const selected = data.find((item) => item.matchId === 'demo') || data[0];
        if (!selected) throw new Error('No matches are available yet. Please try again shortly.');
        const [history, board, chatHistory, scorecardResponse] = await Promise.all([
          api.get(`/matches/${encodeURIComponent(selected.matchId)}/balls`, { params: { since: Math.max(0, selected.lastSeq - 24) } }),
          api.get(`/matches/${encodeURIComponent(selected.matchId)}/leaderboard`),
          api.get(`/matches/${encodeURIComponent(selected.matchId)}/chat`, { params: { limit: 40 } }),
          api.get(`/matches/${encodeURIComponent(selected.matchId)}/scorecard`),
        ]);
        if (!active) return;
        setMatch(selected);
        setBalls((history.data.balls || []).reverse());
        setScorecards(scorecardResponse.data.scorecards || []);
        scorecardSeq.current = scorecardResponse.data.lastSeq ?? selected.lastSeq ?? 0;
        setLeaderboard(board.data.leaderboard || []);
        setChat(chatHistory.data.chats || []);
      } catch (error) { if (active) setPageError(errorMessage(error)); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!token || !match?.matchId) {
      predictionRequest.current += 1;
      setMyPredictions([]);
      return undefined;
    }
    void refreshPredictions(match.matchId);
    return () => { predictionRequest.current += 1; };
  }, [token, match?.matchId, refreshPredictions]);

  useEffect(() => {
    if (!token || !match?.matchId || !Number.isSafeInteger(match.lastSeq)) return undefined;
    const live = connectLiveMatch({ url: liveSocketUrl(match.matchId, match.lastSeq), token, initialSeq: match.lastSeq, onEvent: applyEvent, onStatus: setConnection });
    return () => live.close();
  }, [match?.matchId, token, applyEvent]);

  const nextOver = useMemo(() => Math.floor((match?.legalBalls || 0) / 6) + 1, [match?.legalBalls]);
  const currentPrediction = myPredictions.find((item) => item.innings === match?.innings && item.over === nextOver);
  const currentOverLocked = match?.lockedInnings === match?.innings && match?.lockedOver === nextOver;
  const predictionLocked = (item) => item.scoredAt || match?.status === 'complete' || item.innings < match?.innings
    || (item.innings === match?.innings && (item.over < nextOver || currentOverLocked));
  const statusLabel = match?.status === 'complete' ? 'MATCH COMPLETE' : match?.status === 'live' ? 'LIVE MATCH' : 'MATCH CENTRE';

  async function submitPrediction(event) {
    event.preventDefault();
    if (user?.role !== 'fan' || match.status !== 'live' || currentPrediction || currentOverLocked) return;
    setFormError(''); setNotice(''); setBusy('prediction');
    try {
      const { data } = await api.post(`/matches/${encodeURIComponent(match.matchId)}/predictions`, { innings: match.innings, over: nextOver, bucket: prediction });
      predictionRequest.current += 1;
      setMyPredictions((old) => [...old.filter((item) => !(item.innings === data.innings && item.over === data.over)), {
        id: String(data._id), matchId: data.matchId, innings: data.innings, over: data.over,
        bucket: data.bucket, points: data.points ?? 0, actualRuns: data.actualRuns ?? null,
        scoredAt: data.scoredAt ?? null, createdAt: data.createdAt,
      }]);
      setNotice(`Prediction saved for over ${nextOver}.`);
    } catch (error) { setFormError(errorMessage(error)); }
    finally { setBusy(''); }
  }
  async function submitChat(event) {
    event.preventDefault(); setFormError(''); setNotice(''); setBusy('chat');
    try {
      const { data } = await api.post(`/matches/${encodeURIComponent(match.matchId)}/chat`, { text: chatText });
      setChat((old) => appendChatOnce(old, data.chat)); setChatText('');
    } catch (error) { setFormError(errorMessage(error)); }
    finally { setBusy(''); }
  }
  async function ask(event) {
    event.preventDefault(); setFormError(''); setAnswer(''); setBusy('ask');
    try { const { data } = await api.post(`/matches/${encodeURIComponent(match.matchId)}/ask`, { question }); setAnswer(data.answer); }
    catch (error) { setFormError(errorMessage(error)); }
    finally { setBusy(''); }
  }

  if (loading) return <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6"><div className="animate-pulse rounded-3xl border border-white/10 bg-panel p-8"><div className="h-4 w-24 rounded bg-white/10" /><div className="mt-6 h-12 w-72 max-w-full rounded bg-white/10" /><div className="mt-5 h-4 w-48 rounded bg-white/10" /></div><p className="sr-only" role="status">Loading match centre</p></div>;
  if (pageError) return <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6"><Panel title="Match centre unavailable"><p className="text-slate-300" role="alert">{pageError}</p><button onClick={() => location.reload()} className="mt-5 rounded-xl bg-lime px-4 py-2 font-bold text-ink">Try again</button></Panel></div>;

  return <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.22em] text-lime">Match centre</p><h1 className="mt-1 text-2xl font-black sm:text-3xl">The game, as it happens.</h1></div><ConnectionBadge status={connection} /></div>
    <section aria-label="Live scoreboard" aria-live="polite" className="overflow-hidden rounded-3xl border border-lime/20 bg-[radial-gradient(ellipse_at_top_right,_rgba(194,249,112,.14),_transparent_42%),linear-gradient(135deg,#1c2a22,#16201b_60%,#131a16)] p-5 shadow-panel sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3"><span className="inline-flex items-center gap-2 rounded-full bg-lime px-3 py-1 text-[10px] font-black tracking-[.16em] text-ink"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink" />{statusLabel}</span><span className="text-xs font-semibold text-slate-400">INNINGS {match.innings} · MATCH #{match.matchId}</span></div>
      <div className="mt-7 grid gap-7 sm:grid-cols-[1fr_auto_1fr] sm:items-center"><div><p className="text-sm font-semibold text-slate-300">{match.battingTeam || (match.innings % 2 === 1 ? match.teamA : match.teamB)}</p><p className="mt-1 text-4xl font-black tracking-tight sm:text-5xl">{match.runs}<span className="text-slate-500">/</span>{match.wickets}</p></div><div className="hidden h-16 w-px bg-white/10 sm:block" /><div className="grid grid-cols-2 gap-4 sm:min-w-64"><div><p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Overs</p><p className="mt-1 text-2xl font-extrabold">{fmtOvers(match.legalBalls)}</p></div><div><p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Run rate</p><p className="mt-1 text-2xl font-extrabold">{Number(match.runRate || 0).toFixed(2)}</p></div><p className="col-span-2 text-xs text-slate-500">{match.legalBalls} legal balls · over {nextOver} {match.status === 'live' ? 'in progress' : 'complete'}</p>{match.target && <p className="col-span-2 text-xs font-semibold text-lime">Target: {match.target}</p>}</div></div>
      <div className="mt-6 flex items-center gap-2 text-xs text-slate-500"><span className="h-px flex-1 bg-white/10" /><span>vs</span><span className="h-px flex-1 bg-white/10" /></div><p className="mt-3 text-sm font-semibold text-slate-300">{match.bowlingTeam || (match.innings % 2 === 1 ? match.teamB : match.teamA)}</p>{match.striker && <p className="mt-3 text-xs text-slate-400">Batting: <span className="text-white">{match.striker}*</span>{match.nonStriker ? ` · ${match.nonStriker}` : ''}</p>}{match.bowler && <p className="mt-1 text-xs text-slate-400">Bowling: <span className="text-white">{match.bowler}</span></p>}{match.currentPartnership && <p className="mt-1 text-xs text-slate-400">Partnership: {match.currentPartnership.runs} runs · {match.currentPartnership.balls} balls</p>}{match.result && <p className="mt-2 text-sm font-bold text-lime">{match.result}</p>}
    </section>

    <div className="mt-5 grid gap-5 lg:grid-cols-[1.15fr_.85fr]">
      <div className="space-y-5">
        <Panel title="Ball-by-ball" eyebrow="The latest action" action={<span className="text-xs text-slate-500">{balls.length} recent</span>}>
          {balls.length ? <ol className="divide-y divide-white/[.07]" aria-label="Recent deliveries">{balls.map((ball) => <li key={ball.seq} className="flex gap-3 py-3 first:pt-0 last:pb-0"><span className={`grid h-9 min-w-9 place-items-center rounded-xl text-xs font-black ${ball.wicket ? 'bg-red-400/15 text-red-300' : ball.runs >= 4 ? 'bg-lime/15 text-lime' : 'bg-white/[.07] text-white'}`}>{ball.wicket ? 'W' : ball.runs}</span><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><p className="text-xs font-bold text-slate-300">{ball.innings}.{ball.over}.{ball.ball} <span className="font-normal text-slate-500">· seq {ball.seq}</span></p><span className="text-[10px] uppercase tracking-wider text-slate-500">{ball.wicket ? 'WICKET' : ball.runs === 4 ? 'FOUR' : ball.runs === 6 ? 'SIX' : ball.isLegal === false ? 'EXTRA' : 'RUN'}</span></div><p className="mt-1 text-sm leading-relaxed text-slate-400">{ball.commentary || 'Commentary is being prepared…'}</p></div></li>)}</ol> : <p className="rounded-xl bg-white/[.03] p-4 text-sm text-slate-400">Waiting for the first delivery…</p>}
        </Panel>
        <PredictionPanel user={user} match={match} nextOver={nextOver} buckets={buckets} prediction={prediction} setPrediction={setPrediction} busy={busy} submitPrediction={submitPrediction} currentPrediction={currentPrediction} currentOverLocked={currentOverLocked} myPredictions={myPredictions} predictionLocked={predictionLocked} />
        <Panel title="Ask the Match" eyebrow="Grounded in the scorecard"><form onSubmit={ask} className="flex flex-col gap-2 sm:flex-row"><label className="sr-only" htmlFor="match-question">Ask a question about the match</label><input id="match-question" className="field flex-1" placeholder="How many overs have been completed?" maxLength={500} required value={question} onChange={(e) => setQuestion(e.target.value)} /><button disabled={busy === 'ask'} className="rounded-xl bg-white/10 px-4 py-3 text-sm font-bold text-white hover:bg-white/15 disabled:opacity-50">{busy === 'ask' ? 'Thinking…' : 'Ask'}</button></form>{answer && <p className="mt-3 rounded-xl border border-lime/20 bg-lime/[.06] p-3 text-sm text-lime-100" role="status">{answer}</p>}</Panel>
      </div>
      <div className="space-y-5">
        <Panel title="Leaderboard" eyebrow="Season points">{leaderboard.length ? <ol className="space-y-2">{leaderboard.slice(0, 8).map((row) => <li key={`${row.rank}-${row.name}`} className="flex items-center gap-3 rounded-xl bg-white/[.035] px-3 py-2.5"><span className="grid h-7 w-7 place-items-center rounded-lg bg-white/[.07] text-xs font-black text-lime">{row.rank}</span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{row.name}</span><span className="mt-0.5 block text-[10px] text-slate-500">{row.correctPredictions || 0} correct · {row.completedPredictions || 0} scored · {row.accuracy === null || row.accuracy === undefined ? 'accuracy —' : `${row.accuracy}% accuracy`} · {row.totalPredictions || 0} total</span></span><span className="text-sm font-black tabular-nums">{row.points}<span className="ml-1 text-[10px] font-semibold text-slate-500">PTS</span></span></li>)}</ol> : <p className="rounded-xl bg-white/[.03] p-4 text-sm text-slate-400">No predictions scored yet. Get your prediction in for the next over.</p>}</Panel>
        <Panel title="Fan chat" eyebrow="Around the boundary"><div className="mb-3 max-h-64 space-y-2 overflow-y-auto" aria-live="polite" aria-label="Fan chat messages">{chat.length ? chat.map((item, index) => <article key={item.id || `${item.createdAt}-${index}`} className="rounded-xl bg-white/[.035] px-3 py-2"><p className="text-xs font-bold text-lime">{item.name || 'Fan'}</p><p className="mt-1 break-words text-sm text-slate-300">{item.text}</p></article>) : <p className="rounded-xl bg-white/[.03] p-4 text-sm text-slate-400">Chat messages will appear here live.</p>}</div>{user ? <form onSubmit={submitChat} className="flex gap-2"><label htmlFor="chat-message" className="sr-only">Write a chat message</label><input id="chat-message" className="field min-w-0 flex-1" placeholder="Say something about the game…" maxLength={280} required value={chatText} onChange={(e) => setChatText(e.target.value)} /><button disabled={busy === 'chat'} aria-label="Send chat message" className="rounded-xl bg-lime px-4 font-black text-ink disabled:opacity-50">{busy === 'chat' ? '…' : 'Send'}</button></form> : <p className="text-sm text-slate-400"><Link className="font-bold text-lime hover:underline" to="/login">Log in</Link> to join the chat.</p>}</Panel>
      </div>
    </div>
    <Panel title="Innings scorecards" eyebrow="Batting and extras">
      {scorecards.length ? <div className="grid gap-4 xl:grid-cols-2">{scorecards.map((innings) => <section key={innings.innings} className="rounded-xl border border-white/[.07] bg-white/[.02] p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-sm font-bold">Innings {innings.innings} · {innings.battingTeam}</h3><p className="text-xs font-semibold text-lime">{innings.runs}/{innings.wickets} · {innings.overs} overs</p></div>
        {innings.currentPartnership?.striker && innings.currentPartnership?.nonStriker && <p className="mt-2 text-[11px] text-slate-400">Current partnership: {innings.currentPartnership.striker} &amp; {innings.currentPartnership.nonStriker} · {innings.currentPartnership.runs} runs · {innings.currentPartnership.balls} balls</p>}
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[34rem] text-left text-xs"><thead className="text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="py-2 pr-3">Batter</th><th className="px-2 text-right">R</th><th className="px-2 text-right">B</th><th className="px-2 text-right">4s</th><th className="px-2 text-right">6s</th><th className="px-2 text-right">SR</th><th className="pl-2">Dismissal</th></tr></thead><tbody className="divide-y divide-white/[.05]">{innings.batters.map((batter) => <tr key={batter.name}><th scope="row" className="py-2 pr-3 font-semibold text-slate-300">{batter.name}</th><td className="px-2 text-right tabular-nums">{batter.runs}</td><td className="px-2 text-right tabular-nums text-slate-400">{batter.ballsFaced}</td><td className="px-2 text-right tabular-nums text-slate-400">{batter.fours}</td><td className="px-2 text-right tabular-nums text-slate-400">{batter.sixes}</td><td className="px-2 text-right tabular-nums text-slate-400">{Number(batter.strikeRate).toFixed(1)}</td><td className="pl-2 text-slate-400">{batter.dismissal?.type || (batter.notOut ? 'not out' : 'unknown')}</td></tr>)}</tbody></table></div>
        <p className="mt-3 text-[11px] text-slate-500">Extras: {innings.extras.wides} wides · {innings.extras.noBalls} no-balls · {innings.extras.byes} byes · {innings.extras.legByes} leg-byes</p>
        {innings.fallOfWickets?.length > 0 && <p className="mt-2 text-[11px] text-slate-500">Fall of wickets: {innings.fallOfWickets.map((fall) => `${fall.score ?? '?'}-${fall.wicket} (${fall.batter}, ${fall.over ?? 'over unavailable'})`).join(', ')}</p>}
      </section>)}</div> : <p className="rounded-xl bg-white/[.03] p-4 text-sm text-slate-400">The scorecard will fill in as deliveries are recorded.</p>}
    </Panel>
    <Panel title="Dismissals" eyebrow="Recorded wicket details">
      {scorecards.some((innings) => innings.batters?.some((batter) => batter.dismissal)) ? <ul className="grid gap-2 sm:grid-cols-2">{scorecards.flatMap((innings) => innings.batters.filter((batter) => batter.dismissal).map((batter) => <li key={`${innings.innings}-${batter.name}`} className="rounded-xl bg-white/[.03] p-3 text-sm"><span className="font-semibold text-white">{batter.name}</span><span className="ml-2 text-slate-400">{batter.dismissal.type} · innings {innings.innings}</span></li>))}</ul> : <p className="text-sm text-slate-400">No dismissal details are recorded.</p>}
    </Panel>
    <Panel title="Partnerships" eyebrow="Persisted innings stands">
      {scorecards.some((innings) => innings.partnerships?.length) ? <ul className="grid gap-2 sm:grid-cols-2">{scorecards.flatMap((innings) => innings.partnerships.map((partnership, index) => <li key={`${innings.innings}-${index}`} className="rounded-xl bg-white/[.03] p-3 text-sm"><span className="font-semibold text-white">{partnership.batter1} &amp; {partnership.batter2}</span><span className="ml-2 text-slate-400">{partnership.runs} runs · {partnership.balls} balls · innings {innings.innings}</span></li>))}</ul> : <p className="text-sm text-slate-400">Completed partnerships appear when batter-pair data is available.</p>}
    </Panel>
    <Panel title="Bowling figures" eyebrow="Derived from recorded deliveries">
      {scorecards.some((innings) => innings.bowlers?.length) ? <div className="grid gap-4 xl:grid-cols-2">{scorecards.filter((innings) => innings.bowlers?.length).map((innings) => <section key={innings.innings} className="rounded-xl border border-white/[.07] bg-white/[.02] p-3"><h3 className="text-sm font-bold">Innings {innings.innings}</h3><div className="mt-2 overflow-x-auto"><table className="w-full min-w-96 text-left text-xs"><thead className="text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="py-2 pr-3">Bowler</th><th className="px-2 text-right">O</th><th className="px-2 text-right">M</th><th className="px-2 text-right">R</th><th className="px-2 text-right">W</th><th className="pl-2 text-right">Econ</th></tr></thead><tbody>{innings.bowlers.map((bowler) => <tr key={bowler.name}><th scope="row" className="py-2 pr-3 font-semibold text-slate-300">{bowler.name}</th><td className="px-2 text-right">{bowler.overs}</td><td className="px-2 text-right">{bowler.maidens}</td><td className="px-2 text-right">{bowler.runs}</td><td className="px-2 text-right">{bowler.wickets}</td><td className="pl-2 text-right">{Number(bowler.economy).toFixed(2)}</td></tr>)}</tbody></table></div></section>)}</div> : <p className="text-sm text-slate-400">Bowling figures will appear when deliveries include recorded bowler information.</p>}
    </Panel>
    <div className="sr-only" role="status" aria-live="polite">{notice}</div>
    {formError && <div className="fixed inset-x-4 bottom-4 z-20 mx-auto max-w-xl rounded-xl border border-red-400/30 bg-[#351d1d] p-4 text-sm text-red-100 shadow-xl" role="alert">{formError}<button className="float-right ml-4 font-bold" aria-label="Dismiss message" onClick={() => setFormError('')}>×</button></div>}
  </div>;
}
