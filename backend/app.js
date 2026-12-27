import cors from 'cors';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { User } from './models/user.js';
import { createAuthRouter } from './routes/auth.js';
import { Ball } from './models/ball.js';
import { Match } from './models/match.js';
import { createMatchesRouter } from './routes/matches.js';
import { createAuthenticate } from './middleware/authenticate.js';
import { recordDelivery } from './services/deliveries.js';
import { generateDelivery } from './services/simulator.js';
import { moderateChat } from './services/moderation.js';

export const app = express();

dotenv.config({ path: resolve(fileURLToPath(new URL('.', import.meta.url)), '../.env') });

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_URL || 'http://localhost:5173' }));
app.use(express.json({ limit: '16kb' }));

const healthHandler = (_request, response) => {
  response.status(200).json({ status: 'ok' });
};
app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

const authRouter = createAuthRouter({ UserModel: User });
app.use('/auth', authRouter);
app.use('/api/auth', authRouter);
const authenticate = createAuthenticate({ UserModel: User, secret: process.env.JWT_SECRET });
const matchesRouter = createMatchesRouter({
  MatchModel: Match,
  BallModel: Ball,
  authenticate,
  simulateDelivery: (matchId) => recordDelivery(matchId, generateDelivery()),
  moderator: moderateChat,
});
app.use('/matches', matchesRouter);
app.use('/api/matches', matchesRouter);

app.use((_request, response) => {
  response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

app.use((error, _request, response, _next) => {
  if (error.status && error.code) {
    return response.status(error.status).json({ error: { code: error.code, message: error.message } });
  }
  const status = error.status === 400 ? 400 : 500;
  response.status(status).json({
    error: {
      code: status === 400 ? 'INVALID_JSON' : 'INTERNAL_ERROR',
      message: status === 400 ? 'Request body must contain valid JSON' : 'An unexpected error occurred',
    },
  });
});
