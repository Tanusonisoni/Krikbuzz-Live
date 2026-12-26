import { app } from './app.js';
import { config } from './config/env.js';
import mongoose from 'mongoose';
import { ensureDemoMatch } from './services/demoMatch.js';
import { recordDelivery } from './services/deliveries.js';
import { startSimulator } from './services/simulator.js';

await mongoose.connect(process.env.MONGODB_URI);
await ensureDemoMatch();
const stopSimulator = startSimulator(recordDelivery);
const server = app.listen(config.port, () => console.log(`Krikbuzz Live API listening on port ${config.port}`));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await stopSimulator();
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
  });
}
