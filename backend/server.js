import { app } from './app.js';
import { config } from './config/env.js';
import mongoose from 'mongoose';
import { ensureDemoMatch } from './services/demoMatch.js';

await mongoose.connect(process.env.MONGODB_URI);
await ensureDemoMatch();
app.listen(config.port, () => console.log(`Krikbuzz Live API listening on port ${config.port}`));
