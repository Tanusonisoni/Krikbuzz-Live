# Krikbuzz-Live

## Frontend

The mobile-first React app lives in `frontend/`. Set `VITE_API_URL` to the
backend origin (for local development, `http://localhost:3000`), then run
`npm install --prefix frontend` and `npm run dev --prefix frontend`. The match
centre connects to the native WebSocket endpoint at `/ws/matches/:id` and
reconnects using the latest ball sequence. Chat and predictions require a fan
account; signup always creates a fan account.
