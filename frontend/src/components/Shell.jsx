import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function Shell({ children }) {
  const { user, signOut } = useAuth();
  return <div className="min-h-screen bg-ink text-white">
    <header className="border-b border-white/10 bg-ink/95">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2 font-black tracking-tight" aria-label="Krikbuzz Live home">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-lime text-ink">K</span><span>Krikbuzz <span className="text-lime">Live</span></span>
        </Link>
        <nav aria-label="Main navigation" className="flex items-center gap-3 text-sm">
          <NavLink to="/" className={({ isActive }) => `rounded-lg px-3 py-2 ${isActive ? 'bg-white/10 text-lime' : 'text-slate-300 hover:text-white'}`}>Match centre</NavLink>
          {user?.role === 'admin' && <NavLink to="/admin" className={({ isActive }) => `rounded-lg px-3 py-2 ${isActive ? 'bg-white/10 text-lime' : 'text-slate-300 hover:text-white'}`}>Admin</NavLink>}
          {user ? <><span className="hidden text-slate-400 sm:inline">{user.name}</span><button className="rounded-lg border border-white/15 px-3 py-2 text-slate-300 hover:bg-white/10" onClick={signOut}>Log out</button></> : <><Link className="rounded-lg px-3 py-2 text-slate-300 hover:text-white" to="/login">Log in</Link><Link className="rounded-lg bg-lime px-3 py-2 font-bold text-ink" to="/signup">Sign up</Link></>}
        </nav>
      </div>
    </header>
    <main>{children}</main>
    <footer className="mx-auto max-w-6xl px-4 py-8 text-xs text-slate-500 sm:px-6">Krikbuzz Live · Real-time cricket, one ball at a time.</footer>
  </div>;
}
