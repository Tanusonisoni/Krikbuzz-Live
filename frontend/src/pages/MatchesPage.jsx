import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Radio, Trophy } from 'lucide-react';
import Panel from '../components/Panel.jsx';
import { api, errorMessage } from '../services/api.js';

function MatchCard({ match }) {
  const battingTeam = match.battingTeam || (match.innings % 2 === 1 ? match.teamA : match.teamB);
  const bowlingTeam = match.bowlingTeam || (match.innings % 2 === 1 ? match.teamB : match.teamA);
  const isLive = match.status === 'live';

  return <Link to={`/matches/${encodeURIComponent(match.matchId)}`} className="match-card group block min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-green-200 hover:shadow-md">
    <div className="flex items-center justify-between gap-3">
      <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold ${isLive ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-600'}`}>
        {isLive ? <Radio size={14} aria-hidden="true" /> : <Trophy size={14} aria-hidden="true" />}
        {isLive ? 'Live' : match.status || 'Match'}
      </span>
      <span className="truncate text-xs text-slate-500">Match {match.matchId}</span>
    </div>
    <div className="mt-5 grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-3">
      <div>
        <p className="text-sm font-semibold text-slate-600">{match.teamA}</p>
        {match.battingTeam === match.teamA && <p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{match.runs}/{match.wickets}</p>}
      </div>
      {match.battingTeam === match.teamA && <span className="text-sm text-slate-500">{match.overs ?? `${Math.floor((match.legalBalls || 0) / 6)}.${(match.legalBalls || 0) % 6}`} ov</span>}
      <div>
        <p className="text-sm font-semibold text-slate-600">{match.teamB}</p>
        {match.battingTeam === match.teamB && <p className="mt-1 text-2xl font-black tabular-nums text-slate-950">{match.runs}/{match.wickets}</p>}
      </div>
      {match.battingTeam === match.teamB && <span className="text-sm text-slate-500">{match.overs ?? `${Math.floor((match.legalBalls || 0) / 6)}.${(match.legalBalls || 0) % 6}`} ov</span>}
    </div>
    <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
      <p className="truncate text-sm text-slate-600">{match.result || (isLive && battingTeam ? `${battingTeam} batting · ${bowlingTeam} bowling` : 'View match details')}</p>
      <ArrowRight size={17} className="ml-3 shrink-0 text-green-700 transition group-hover:translate-x-1" aria-hidden="true" />
    </div>
  </Link>;
}

export default function MatchesPage() {
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get('/matches')
      .then(({ data }) => { if (active) setMatches(data); })
      .catch((requestError) => { if (active) setError(errorMessage(requestError)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
    <div className="mb-7">
      <p className="eyebrow">Krikbuzz Live</p>
      <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">Matches</h1>
      <p className="mt-2 max-w-2xl text-sm text-slate-600">Scores and match details from the live match service.</p>
    </div>
    {loading && <div className="grid gap-4 md:grid-cols-2"><div className="skeleton h-52 rounded-2xl" /><div className="skeleton h-52 rounded-2xl" /></div>}
    {error && <Panel title="Matches unavailable"><p className="text-sm text-red-700" role="alert">{error}</p></Panel>}
    {!loading && !error && matches.length === 0 && <Panel title="No matches available"><p className="text-sm text-slate-600">There are no matches to show right now.</p></Panel>}
    {!loading && !error && matches.length > 0 && <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{matches.map((match) => <MatchCard key={match.matchId} match={match} />)}</div>}
  </div>;
}
