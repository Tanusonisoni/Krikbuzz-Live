import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { User } from '../models/user.js';

export async function seedAdmin({ env = process.env, UserModel = User, hashPassword = bcrypt.hash } = {}) {
  const name = env.ADMIN_NAME?.trim();
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;
  if (!name || name.length > 80) throw new Error('ADMIN_NAME must contain 1 to 80 characters');
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('ADMIN_EMAIL must be a valid email address');
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
    throw new Error('ADMIN_PASSWORD must contain 8 to 72 bytes');
  }

  const existing = await UserModel.findOne({ email });
  if (existing) {
    if (existing.role !== 'admin') throw new Error('That email belongs to a fan; choose a new ADMIN_EMAIL');
    return { created: false, email };
  }
  await UserModel.create({ name, email, password: await hashPassword(password, 12), role: 'admin' });
  return { created: true, email };
}

async function main() {
  dotenv.config({ path: resolve(fileURLToPath(new URL('.', import.meta.url)), '../../.env') });
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const result = await seedAdmin();
    console.log(`${result.created ? 'Created' : 'Already exists:'} admin ${result.email}`);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
