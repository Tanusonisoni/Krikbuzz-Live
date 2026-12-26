import { app } from './app.js';
import { config } from './config/env.js';
import mongoose from 'mongoose';

await mongoose.connect(process.env.MONGODB_URI);
app.listen(config.port, () => console.log(`Krikbuzz Live API listening on port ${config.port}`));
