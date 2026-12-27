import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function AuthPage({ mode }) {
  const signup = mode === 'signup';
  const navigate = useNavigate();
  const { signIn } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const { data } = await api.post(`/auth/${signup ? 'signup' : 'login'}`, form);
      signIn(data); navigate('/', { replace: true });
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }
  return <div className="mx-auto grid min-h-[72vh] max-w-6xl items-center gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_420px]">
    <div className="max-w-xl"><p className="mb-3 text-xs font-bold uppercase tracking-[.22em] text-lime">Your matchday, live</p><h1 className="text-4xl font-black leading-tight sm:text-5xl">Every over has a story.<br /><span className="text-lime">Be part of it.</span></h1><p className="mt-5 max-w-md text-slate-400">Follow the live score, predict the next over and join the conversation with cricket fans.</p></div>
    <form onSubmit={submit} className="rounded-3xl border border-white/10 bg-panel p-6 shadow-panel sm:p-8">
      <h2 className="text-2xl font-extrabold">{signup ? 'Create your account' : 'Welcome back'}</h2><p className="mt-2 text-sm text-slate-400">{signup ? 'Join the live match centre.' : 'Log in to make predictions and chat.'}</p>
      {signup && <label className="mt-6 block text-sm font-semibold">Name<input autoComplete="name" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="field mt-2" /></label>}
      <label className="mt-5 block text-sm font-semibold">Email<input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="field mt-2" /></label>
      <label className="mt-5 block text-sm font-semibold">Password<input type="password" autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 8 : 1} maxLength={72} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="field mt-2" /></label>
      {error && <p className="mt-4 rounded-xl border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200" role="alert">{error}</p>}
      <button disabled={busy} className="mt-6 w-full rounded-xl bg-lime px-4 py-3 font-extrabold text-ink disabled:cursor-wait disabled:opacity-60">{busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>
      <p className="mt-5 text-center text-sm text-slate-400">{signup ? 'Already a member?' : 'New to Krikbuzz?'} <Link className="font-bold text-lime hover:underline" to={signup ? '/login' : '/signup'}>{signup ? 'Log in' : 'Sign up'}</Link></p>
    </form>
  </div>;
}
