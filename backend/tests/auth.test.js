import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createAuthenticate, requireRole } from '../middleware/authenticate.js';
import { createAuthRouter } from '../routes/auth.js';

const secret = 'phase-two-tests-use-a-secret-of-at-least-32-bytes';

function createTestApp() {
  const users = new Map();
  let id = 0;
  const UserModel = {
    findOne({ email }) {
      const user = users.get(email);
      return {
        then: (resolve, reject) => Promise.resolve(user).then(resolve, reject),
        select: async () => user,
      };
    },
    async create(values) {
      if (users.has(values.email)) throw Object.assign(new Error('duplicate'), { code: 11000 });
      const user = { ...values, _id: String(++id) };
      users.set(user.email, user);
      return user;
    },
    async findById(userId) {
      return [...users.values()].find((user) => user._id === userId) || null;
    },
  };
  const app = express();
  app.use(express.json());
  const authRouter = createAuthRouter({ UserModel, secret, expiresIn: '1h' });
  app.use('/auth', authRouter);
  app.use('/api/auth', authRouter);
  const authenticate = createAuthenticate({ UserModel, secret });
  app.get('/test/fan', authenticate, requireRole('fan'), (_request, response) => response.json({ ok: true }));
  app.get('/test/admin', authenticate, requireRole('admin'), (_request, response) => response.json({ ok: true }));
  app.use((error, _request, response, _next) => response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: error.message } }));
  return app;
}

test('signup hashes password, normalizes email, ignores requested role, and returns a JWT', async () => {
  const app = createTestApp();
  const response = await request(app).post('/auth/signup').send({
    name: '  Ada Fan ', email: 'ADA@example.com', password: 'strongpass123', role: 'admin',
  });

  assert.equal(response.status, 201);
  assert.deepEqual(response.body.user, { _id: '1', name: 'Ada Fan', email: 'ada@example.com', role: 'fan' });
  assert.equal(jwt.verify(response.body.token, secret).role, 'fan');
  assert.equal(response.body.user.password, undefined);
});

test('duplicate signup returns 409 and invalid signup returns 422', async () => {
  const app = createTestApp();
  const payload = { name: 'Ada', email: 'ada@example.com', password: 'strongpass123' };
  assert.equal((await request(app).post('/auth/signup').send(payload)).status, 201);
  const duplicate = await request(app).post('/auth/signup').send(payload);
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'EMAIL_EXISTS');
  assert.equal((await request(app).post('/auth/signup').send({ ...payload, password: 'short' })).status, 422);
});

test('login validates the password and issues a JWT', async () => {
  const app = createTestApp();
  await request(app).post('/auth/signup').send({ name: 'Ada', email: 'ada@example.com', password: 'strongpass123' });
  const success = await request(app).post('/auth/login').send({ email: 'ADA@example.com', password: 'strongpass123' });
  assert.equal(success.status, 200);
  assert.equal(success.body.user._id, '1');
  assert.equal(success.body.user.role, 'fan');
  assert.equal(jwt.verify(success.body.token, secret).sub, '1');
  const failure = await request(app).post('/auth/login').send({ email: 'ada@example.com', password: 'wrongpass' });
  assert.equal(failure.status, 401);
  assert.equal(failure.body.error.code, 'INVALID_CREDENTIALS');
});

test('required /api/auth paths preserve the auth response contract', async () => {
  const app = createTestApp();
  const signup = await request(app).post('/api/auth/signup').send({
    name: 'API Fan', email: 'api@example.com', password: 'strongpass123',
  });
  assert.equal(signup.status, 201);
  assert.deepEqual(Object.keys(signup.body).sort(), ['token', 'user']);
  assert.deepEqual(signup.body.user, { _id: '1', name: 'API Fan', email: 'api@example.com', role: 'fan' });
  const login = await request(app).post('/api/auth/login').send({ email: 'api@example.com', password: 'strongpass123' });
  assert.equal(login.status, 200);
  assert.equal(login.body.user._id, '1');
  const currentUser = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`);
  assert.equal(currentUser.status, 200);
  assert.deepEqual(currentUser.body, { user: { _id: '1', name: 'API Fan', email: 'api@example.com', role: 'fan' } });
  assert.equal((await request(app).get('/api/auth/me')).status, 401);
});

test('current-user endpoint rejects expired tokens and deleted accounts', async () => {
  const app = createTestApp();
  const expiredToken = jwt.sign({ sub: 'missing' }, secret, { expiresIn: -1 });
  const expired = await request(app).get('/auth/me').set('Authorization', `Bearer ${expiredToken}`);
  assert.equal(expired.status, 401);
  assert.equal(expired.body.error.code, 'UNAUTHENTICATED');

  const deletedUserToken = jwt.sign({ sub: 'deleted-user' }, secret, { expiresIn: '1h' });
  const deleted = await request(app).get('/auth/me').set('Authorization', `Bearer ${deletedUserToken}`);
  assert.equal(deleted.status, 401);
  assert.equal(deleted.body.error.code, 'UNAUTHENTICATED');
});

test('bearer authentication uses current database role and enforces role checks', async () => {
  const app = createTestApp();
  const signup = await request(app).post('/auth/signup').send({
    name: 'Ada', email: 'ada@example.com', password: 'strongpass123', role: 'admin',
  });
  assert.equal((await request(app).get('/test/fan').set('Authorization', `Bearer ${signup.body.token}`)).status, 200);
  const denied = await request(app).get('/test/admin').set('Authorization', `Bearer ${signup.body.token}`);
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'FORBIDDEN');
  const missing = await request(app).get('/test/fan');
  assert.equal(missing.status, 401);
});
