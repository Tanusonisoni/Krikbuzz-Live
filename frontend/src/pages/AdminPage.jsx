import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import Panel from '../components/Panel.jsx';
import { api, errorMessage } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function AdminPage() {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  if (user?.role !== 'admin') return <Navigate to="/" replace />;

  async function simulate() {
    setBusy(true); setMessage(''); setError('');
    try {
      const { data } = await api.post('/api/matches/demo/simulate');
      setMessage(`Delivery ${data.ball?.seq ?? ''} recorded. Match status: ${data.score?.status ?? 'live'}.`);
    } catch (requestError) { setError(errorMessage(requestError)); }
    finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
    <Panel title="Admin match controls" eyebrow="Demo simulator">
      <p className="text-sm text-slate-300">The background simulator runs independently. Use this control to request one delivery through the protected admin API.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span className="rounded-full bg-lime/10 px-3 py-1 text-xs font-bold text-lime">demo · backend status controls availability</span>
        <button type="button" onClick={simulate} disabled={busy} className="rounded-xl bg-lime px-4 py-2.5 text-sm font-extrabold text-ink disabled:opacity-50">{busy ? 'Recording…' : 'Simulate one delivery'}</button>
        <Link to="/" className="rounded-xl border border-white/15 px-4 py-2.5 text-sm font-semibold text-slate-300">View match</Link>
      </div>
      {message && <p className="mt-4 text-sm text-lime" role="status">{message}</p>}
      {error && <p className="mt-4 text-sm text-red-200" role="alert">{error}</p>}
    </Panel>
  </div>;
}
