/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,mjs}'],
  theme: { extend: { colors: { ink: '#101915', panel: '#18231d', lime: '#c2f970' }, boxShadow: { panel: '0 18px 60px rgba(0,0,0,.18)' } } },
  plugins: [],
};
