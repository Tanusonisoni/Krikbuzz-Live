/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,mjs}'],
  theme: { extend: { colors: { ink: '#0f172a', panel: '#ffffff', lime: '#15803d' }, boxShadow: { panel: '0 12px 32px rgba(15,23,42,.06)' } } },
  plugins: [],
};
