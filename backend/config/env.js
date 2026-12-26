import dotenv from 'dotenv';

dotenv.config();

const requiredByEnvironment = process.env.NODE_ENV === 'production'
  ? ['MONGODB_URI', 'JWT_SECRET', 'CLIENT_URL']
  : [];

export function validateEnv(env = process.env) {
  const missing = requiredByEnvironment.filter((key) => !env[key]);

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  return {
    port: Number(env.PORT || 3000),
    nodeEnv: env.NODE_ENV || 'development',
    clientUrl: env.CLIENT_URL || 'http://localhost:5173',
  };
}

export const config = validateEnv();
