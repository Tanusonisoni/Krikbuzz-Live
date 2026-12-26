# Krikbuzz Live

## Stack

- Frontend: React, Vite, Tailwind CSS, React Router, Axios.
- Backend: Node.js, Express, MongoDB Atlas with Mongoose, JWT, bcryptjs, Helmet, and CORS.
- Realtime: native WebSocket using `ws`, with Redis Pub/Sub.
- AI: Google Gemini on the backend only; read the model name from `GEMINI_MODEL`.
- Tests: Node test runner and Supertest.
- Load testing: Python Locust with a WebSocket client.
- Deployment: Vercel (frontend) and Render (backend).

## Layout

- `frontend/src/{components,pages,context,services,hooks,routes}`
- `backend/{config,models,controllers,routes,middleware,services,tests}`
- Backend entry points: `backend/app.js` and `backend/server.js`.

## Commands

- Backend development: `npm run dev --prefix backend`
- Backend start: `npm start --prefix backend`
- Backend tests: `npm test --prefix backend`
- Frontend development: `npm run dev --prefix frontend`
- Frontend build: `npm run build --prefix frontend`

Commands become available as their package manifests are added.

## Environment

Backend variables: `PORT`, `NODE_ENV`, `MONGODB_URI`, `JWT_SECRET`,
`JWT_EXPIRES_IN`, `CLIENT_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, and
`REDIS_URL`. Frontend variable: `VITE_API_URL`. Keep `.env.example` current
and never commit credentials. Validate required configuration at startup.

## Non-negotiables

- MongoDB is the source of truth. Redis only broadcasts.
- Persist a ball before broadcasting it. AI never blocks the live feed.
- `seq` is unique and strictly increasing per match, allocated atomically. It
  never resets, including when the demo match restarts.
- Wides and no-balls add runs but are not legal balls.
- The server enforces roles, scores, points, and locks. Public signup always
  creates a `fan`; ignore any role sent by the client.
- Demo match id is exactly `demo`, always live, with at least one delivery every
  3 seconds, forever.
- Over numbering is 1-based in storage and API. Run rate is
  `runs * 6 / legalBalls`, or zero when `legalBalls` is zero.
- WebSocket replay subscribes and buffers live events before querying history;
  replay and live delivery must have no gaps or duplicates.
- Chat order: authenticate, validate length, rate limit, moderate, save,
  broadcast. Abusive content is never stored or broadcast.
- Commentary is one line per delivery from ball data only, generated
  asynchronously. Every ball must end with commentary.
- Numeric answers from Ask the Match must be grounded in facts computed from
  MongoDB. Unknown or unsupported questions must be refused without guessing.
- Never claim a feature works unless it was actually run or verified.
- Work one phase at a time. After each phase, run its checks, report real
  results, commit with a clear message, then stop and wait for `next`.
