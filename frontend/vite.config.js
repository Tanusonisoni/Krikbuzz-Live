import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  if (mode === 'production' && !env.VITE_API_URL) {
    throw new Error('Set VITE_API_URL to the deployed backend https:// origin before building the frontend.');
  }
  return { plugins: [react()] };
});
