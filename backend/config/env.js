import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

dotenv.config({ path: resolve(fileURLToPath(new URL('.', import.meta.url)), '../../.env') });

export function validateEnv(env = process.env) {
  const required = ['JWT_SECRET', 'MONGODB_URI'];
  if (env.NODE_ENV === 'production') required.push('CLIENT_URL', 'REDIS_URL');
  const missing = required.filter((key) => !env[key]);

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}. ` +
      'Create a project-root .env from .env.example and set these values before starting the backend.',
    );
  }
  if (env.JWT_SECRET && Buffer.byteLength(env.JWT_SECRET) < 32) {
    throw new Error('JWT_SECRET must be at least 32 bytes');
  }

  return {
    port: Number(env.PORT || 3000),
    nodeEnv: env.NODE_ENV || 'development',
    clientUrl: env.CLIENT_URL || 'http://localhost:5173',
    jwtSecret: env.JWT_SECRET,
    redisUrl: env.REDIS_URL || '',
  };
}

export const config = validateEnv();
