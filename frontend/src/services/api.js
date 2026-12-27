import axios from 'axios';

const baseURL = (import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/$/, '');
export const api = axios.create({ baseURL, timeout: 12_000, headers: { 'Content-Type': 'application/json' } });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('krikbuzz.token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

export function errorMessage(error) {
  return error?.response?.data?.error?.message || error?.message || 'Something went wrong. Please try again.';
}

export function liveSocketUrl(matchId, since) {
  const url = new URL(baseURL);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/ws';
  url.search = '';
  url.searchParams.set('matchId', matchId);
  if (since !== null && since !== undefined) url.searchParams.set('since', String(since));
  return url.toString();
}
