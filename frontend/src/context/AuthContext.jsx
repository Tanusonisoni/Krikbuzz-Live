import { createContext, useContext, useMemo, useState } from 'react';

const AuthContext = createContext(null);
function readStoredUser() {
  try { return JSON.parse(localStorage.getItem('krikbuzz.user') || 'null'); } catch { return null; }
}
function readStoredToken() {
  try { return localStorage.getItem('krikbuzz.token'); } catch { return null; }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser);
  const [token, setToken] = useState(readStoredToken);
  const value = useMemo(() => ({
    user,
    token,
    signIn(payload) {
      localStorage.setItem('krikbuzz.token', payload.token);
      localStorage.setItem('krikbuzz.user', JSON.stringify(payload.user));
      setToken(payload.token);
      setUser(payload.user);
    },
    signOut() {
      localStorage.removeItem('krikbuzz.token');
      localStorage.removeItem('krikbuzz.user');
      setToken(null);
      setUser(null);
    },
  }), [user, token]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
