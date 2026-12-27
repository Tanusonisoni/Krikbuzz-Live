import { createContext, useContext, useMemo, useState } from 'react';

const AuthContext = createContext(null);
function readStoredUser() {
  try { return JSON.parse(localStorage.getItem('krikbuzz.user') || 'null'); } catch { return null; }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser);
  const value = useMemo(() => ({
    user,
    signIn(payload) {
      localStorage.setItem('krikbuzz.token', payload.token);
      localStorage.setItem('krikbuzz.user', JSON.stringify(payload.user));
      setUser(payload.user);
    },
    signOut() {
      localStorage.removeItem('krikbuzz.token');
      localStorage.removeItem('krikbuzz.user');
      setUser(null);
    },
  }), [user]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
