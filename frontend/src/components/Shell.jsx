import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Bot, House, Medal, Menu, MessageCircle, ShieldCheck, Target, Trophy, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

const linkClass = ({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`;

export default function Shell({ children }) {
  const { user, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  return <div className="min-h-screen bg-ink text-slate-950">
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link to="/" onClick={closeMenu} className="flex shrink-0 items-center gap-2.5 font-black tracking-tight text-slate-950" aria-label="Krikbuzz Live home">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-green-700 text-white"><Trophy size={19} aria-hidden="true" /></span>
          <span>Krikbuzz <span className="text-green-700">Live</span></span>
        </Link>
        <button type="button" className="icon-button lg:hidden" onClick={() => setMenuOpen(!menuOpen)} aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={menuOpen}>
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <nav aria-label="Main navigation" className={`${menuOpen ? 'mobile-nav-open' : 'mobile-nav-closed'} lg:flex lg:items-center lg:gap-1`}>
          <NavLink to="/" end onClick={closeMenu} className={linkClass}><House size={16} aria-hidden="true" />Home</NavLink>
          <NavLink to="/matches" onClick={closeMenu} className={linkClass}><Trophy size={16} aria-hidden="true" />Matches</NavLink>
          <NavLink to="/#predictions" onClick={closeMenu} className="nav-link"><Target size={16} aria-hidden="true" />Predictions</NavLink>
          <NavLink to="/#leaderboard" onClick={closeMenu} className="nav-link"><Medal size={16} aria-hidden="true" />Leaderboard</NavLink>
          <NavLink to="/chat" onClick={closeMenu} className={linkClass}><MessageCircle size={16} aria-hidden="true" />Fan chat</NavLink>
          <NavLink to="/ask-match" onClick={closeMenu} className={linkClass}><Bot size={16} aria-hidden="true" />Ask Match</NavLink>
          {user?.role === 'admin' && <NavLink to="/admin" onClick={closeMenu} className={linkClass}><ShieldCheck size={16} aria-hidden="true" />Admin</NavLink>}
          <div className="mt-2 flex items-center gap-2 border-t border-slate-100 pt-3 lg:ml-2 lg:mt-0 lg:border-0 lg:pt-0">
            {user ? <>
              <span className="max-w-32 truncate px-2 text-sm font-medium text-slate-600">{user.name}</span>
              <button className="button-secondary" onClick={() => { signOut(); closeMenu(); }}>Log out</button>
            </> : <>
              <Link className="nav-link" onClick={closeMenu} to="/login">Log in</Link>
              <Link className="button-primary !px-3 !py-2" onClick={closeMenu} to="/signup">Sign up</Link>
            </>}
          </div>
        </nav>
      </div>
    </header>
    <main>{children}</main>
    <footer className="mx-auto mt-8 max-w-7xl border-t border-slate-200 px-4 py-6 text-xs text-slate-500 sm:px-6">Krikbuzz Live <span className="mx-1 text-slate-300">·</span> Real-time cricket, one ball at a time.</footer>
  </div>;
}
