import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import Panel from '../components/Panel.jsx';
import { api, errorMessage } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function AdminPage() {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [match, setMatch] = useState(null);
  const [battingText, setBattingText] = useState('');
  const [bowlingText, setBowlingText] = useState('');
  const [lineupInnings, setLineupInnings] = useState(null);
  const [teamAName, setTeamAName] = useState('');
  const [teamBName, setTeamBName] = useState('');
  useEffect(() => {
    let active = true;
    api.get('/api/matches').then(({ data }) => {
      if (!active) return;
      const demo = data.find((item) => item.matchId === 'demo') ?? null;
      setMatch(demo);
      setTeamAName(demo?.teamA ?? '');
      setTeamBName(demo?.teamB ?? '');
      const selectedInnings = demo?.innings ?? null;
      setLineupInnings(selectedInnings);
      const roster = demo?.inningsRosters?.find((item) => item.innings === selectedInnings);
      if (roster) {
        setBattingText(roster.battingOrder.join('\n'));
        setBowlingText(roster.bowlingOrder.join('\n'));
      }
    }).catch((requestError) => { if (active) setError(errorMessage(requestError)); });
    return () => { active = false; };
  }, []);
  if (user?.role !== 'admin') return <Navigate to="/" replace />;

  async function simulate() {
    setBusy(true); setMessage(''); setError('');
    try {
      const { data } = await api.post('/api/matches/demo/simulate');
      setMessage(`Delivery ${data.ball?.seq ?? ''} recorded. Match status: ${data.score?.status ?? 'live'}.`);
      setMatch((previous) => previous ? { ...previous, ...data.score } : previous);
    } catch (requestError) { setError(errorMessage(requestError)); }
    finally { setBusy(false); }
  }

  async function saveTeams(event) {
    event.preventDefault(); setBusy(true); setMessage(''); setError('');
    try {
      const { data } = await api.put('/api/matches/demo/teams', { teamA: teamAName, teamB: teamBName });
      setMatch((previous) => ({ ...previous, ...data }));
      setMessage('Demo team names saved before the first delivery.');
    } catch (requestError) { setError(errorMessage(requestError)); }
    finally { setBusy(false); }
  }

  async function saveLineup(event) {
    event.preventDefault(); setBusy(true); setMessage(''); setError('');
    try {
      const splitNames = (value) => value.split('\n').map((name) => name.trim()).filter(Boolean);
      const { data } = await api.put(`/api/matches/demo/lineup/${lineupInnings}`, {
        battingOrder: splitNames(battingText), bowlingOrder: splitNames(bowlingText),
      });
      setMessage(`Real player orders saved for innings ${data.innings}.`);
      setMatch((previous) => ({ ...previous, inningsRosters: [...(previous.inningsRosters || []).filter((item) => item.innings !== data.innings), data] }));
    } catch (requestError) { setError(errorMessage(requestError)); }
    finally { setBusy(false); }
  }

  function selectLineup(innings) {
    setLineupInnings(innings);
    const roster = match?.inningsRosters?.find((item) => item.innings === innings);
    setBattingText(roster?.battingOrder?.join('\n') ?? '');
    setBowlingText(roster?.bowlingOrder?.join('\n') ?? '');
  }

  return <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
    <Panel title="Admin match controls" eyebrow="Demo simulator">
      <p className="text-sm text-slate-300">The background simulator runs independently. Use this control to request one delivery through the protected admin API.</p>
      {match && <form onSubmit={saveTeams} className="mt-5 grid gap-3 border-b border-white/10 pb-5 sm:grid-cols-2">
        <label className="text-sm font-semibold">Batting first<input required maxLength={80} value={teamAName} onChange={(event) => setTeamAName(event.target.value)} className="field mt-2" /></label>
        <label className="text-sm font-semibold">Bowling first<input required maxLength={80} value={teamBName} onChange={(event) => setTeamBName(event.target.value)} className="field mt-2" /></label>
        <p className="text-xs text-slate-500 sm:col-span-2">Team names can only change before the first delivery. Existing match history is preserved.</p>
        <button type="submit" disabled={busy || !match || match.lastSeq !== 0 || match.innings !== 1 || (teamAName === match.teamA && teamBName === match.teamB)} className="w-fit rounded-xl border border-white/15 px-4 py-2.5 text-sm font-semibold text-slate-200 disabled:opacity-50">{busy ? 'Saving…' : 'Save demo teams'}</button>
      </form>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span className="rounded-full bg-lime/10 px-3 py-1 text-xs font-bold text-lime">{match ? `demo · ${match.status} · seq ${match.lastSeq}` : 'Loading demo status…'}</span>
        <button type="button" onClick={simulate} disabled={busy} className="rounded-xl bg-lime px-4 py-2.5 text-sm font-extrabold text-ink disabled:opacity-50">{busy ? 'Recording…' : 'Simulate one delivery'}</button>
        <Link to="/" className="rounded-xl border border-white/15 px-4 py-2.5 text-sm font-semibold text-slate-300">View match</Link>
      </div>
      {match && <form onSubmit={saveLineup} className="mt-6 grid gap-3 border-t border-white/10 pt-5 sm:grid-cols-2">
        <label className="text-sm font-semibold sm:col-span-2">Configure lineup for innings<select value={lineupInnings ?? match.innings} onChange={(event) => selectLineup(Number(event.target.value))} className="field mt-2"><option value={match.innings}>Current innings ({match.innings})</option><option value={match.innings + 1}>Next innings ({match.innings + 1})</option></select></label>
        <label className="text-sm font-semibold">Real batting order, one name per line<textarea required rows={6} maxLength={1200} value={battingText} onChange={(event) => setBattingText(event.target.value)} className="field mt-2 resize-y" placeholder="Enter the confirmed innings batting order" /></label>
        <label className="text-sm font-semibold">Real bowling order, one name per line<textarea required rows={6} maxLength={1200} value={bowlingText} onChange={(event) => setBowlingText(event.target.value)} className="field mt-2 resize-y" placeholder="Enter the confirmed bowling rotation" /></label>
        <p className="text-xs text-slate-500 sm:col-span-2">Use confirmed player names. A 20-over innings requires at least five unique bowlers. The simulator does not create player identities.</p>
        <button type="submit" disabled={busy || !match} className="w-fit rounded-xl border border-white/15 px-4 py-2.5 text-sm font-semibold text-slate-200 disabled:opacity-50">{busy ? 'Saving…' : `Save innings ${lineupInnings ?? match.innings} roster`}</button>
      </form>}
      {message && <p className="mt-4 text-sm text-lime" role="status">{message}</p>}
      {error && <p className="mt-4 text-sm text-red-200" role="alert">{error}</p>}
    </Panel>
  </div>;
}
