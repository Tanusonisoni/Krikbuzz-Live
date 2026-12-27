import { app } from './app.js';
import { config } from './config/env.js';
import mongoose from 'mongoose';
import { ensureDemoMatch } from './services/demoMatch.js';
import { recordDelivery } from './services/deliveries.js';
import { startSimulator } from './services/simulator.js';
import { startRedisSimulatorCoordinator } from './services/simulatorCoordinator.js';
import { connectRedisEventBridge } from './services/redisEvents.js';
import { Match } from './models/match.js';
import { Ball } from './models/ball.js';
import { User } from './models/user.js';
import { attachMatchWebSocketServer } from './services/webSocketHub.js';
import { closeSharedChatRateLimiter, configureSharedChatRateLimiter, createRedisChatRateLimiter } from './services/chatRateLimiter.js';

await mongoose.connect(process.env.MONGODB_URI);
await ensureDemoMatch();
const redisBridge = config.redisUrl ? await connectRedisEventBridge(config.redisUrl) : null;
if (redisBridge) configureSharedChatRateLimiter(createRedisChatRateLimiter(redisBridge.publisher));
const server = app.listen(config.port, () => console.log(`Krikbuzz Live API listening on port ${config.port}`));
const webSocketHub = attachMatchWebSocketServer(server, {
  MatchModel: Match,
  BallModel: Ball,
  UserModel: User,
  jwtSecret: config.jwtSecret,
  allowedOrigin: config.clientUrl,
});
const stopSimulator = config.redisUrl
  ? startRedisSimulatorCoordinator(redisBridge.publisher, recordDelivery)
  : startSimulator(recordDelivery);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await stopSimulator();
    await webSocketHub.close();
    await new Promise((resolve) => server.close(resolve));
    closeSharedChatRateLimiter();
    await redisBridge?.close();
    await mongoose.disconnect();
  });
}
