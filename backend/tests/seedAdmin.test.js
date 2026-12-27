import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seedAdmin } from '../scripts/seedAdmin.js';

const values = { ADMIN_NAME: 'Ada Admin', ADMIN_EMAIL: 'ADA@example.com', ADMIN_PASSWORD: 'strongpass123' };

test('admin seed hashes the configured password, creates only an admin, and is repeatable', async () => {
  let stored;
  const UserModel = {
    async findOne({ email }) { return stored?.email === email ? stored : null; },
    async create(value) { stored = value; return value; },
  };
  const first = await seedAdmin({ env: values, UserModel, hashPassword: async (password, cost) => `hash:${cost}:${password}` });
  const second = await seedAdmin({ env: values, UserModel, hashPassword: async () => assert.fail('existing admin must not be rehashed') });
  assert.deepEqual(first, { created: true, email: 'ada@example.com' });
  assert.deepEqual(second, { created: false, email: 'ada@example.com' });
  assert.deepEqual(stored, { name: 'Ada Admin', email: 'ada@example.com', password: 'hash:12:strongpass123', role: 'admin' });
});

test('admin seed validates configuration and never promotes a fan account', async () => {
  await assert.rejects(() => seedAdmin({ env: { ...values, ADMIN_PASSWORD: 'short' }, UserModel: {} }), /8 to 72 bytes/);
  await assert.rejects(() => seedAdmin({ env: values, UserModel: { findOne: async () => ({ role: 'fan' }) } }), /belongs to a fan/);
});
