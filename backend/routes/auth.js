import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createAuthenticate } from '../middleware/authenticate.js';
import { sendError } from '../services/errors.js';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateSignup(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'A JSON object is required';
  if (typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.trim().length > 80) {
    return 'Name must contain 1 to 80 characters';
  }
  if (typeof body.email !== 'string' || body.email.length > 254 || !emailPattern.test(body.email.trim())) {
    return 'A valid email address is required';
  }
  if (typeof body.password !== 'string' || body.password.length < 8 || Buffer.byteLength(body.password) > 72) {
    return 'Password must be at least 8 characters and no more than 72 bytes';
  }
  return null;
}

function validateLogin(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'A JSON object is required';
  if (typeof body.email !== 'string' || body.email.length > 254 || !emailPattern.test(body.email.trim())) {
    return 'A valid email address is required';
  }
  if (typeof body.password !== 'string' || body.password.length < 1 || Buffer.byteLength(body.password) > 72) {
    return 'A valid password is required';
  }
  return null;
}

function publicUser(user) {
  return { _id: String(user._id), name: user.name, email: user.email, role: user.role };
}

export function createAuthRouter({
  UserModel,
  secret = process.env.JWT_SECRET,
  expiresIn = process.env.JWT_EXPIRES_IN || '7d',
  authenticate = createAuthenticate({ UserModel, secret }),
}) {
  const router = Router();

  router.post('/signup', async (request, response, next) => {
    const invalid = validateSignup(request.body);
    if (invalid) return sendError(response, 422, 'VALIDATION_ERROR', invalid);
    if (!secret) return sendError(response, 503, 'AUTH_UNAVAILABLE', 'Authentication is not configured');

    try {
      const email = request.body.email.trim().toLowerCase();
      if (await UserModel.findOne({ email })) {
        return sendError(response, 409, 'EMAIL_EXISTS', 'An account with this email already exists');
      }
      const user = await UserModel.create({
        name: request.body.name.trim(),
        email,
        password: await bcrypt.hash(request.body.password, 12),
        role: 'fan',
      });
      const token = jwt.sign({ sub: String(user._id), role: 'fan' }, secret, { expiresIn });
      return response.status(201).json({ token, user: publicUser(user) });
    } catch (error) {
      if (error?.code === 11000) return sendError(response, 409, 'EMAIL_EXISTS', 'An account with this email already exists');
      return next(error);
    }
  });

  router.post('/login', async (request, response, next) => {
    const invalid = validateLogin(request.body);
    if (invalid) return sendError(response, 422, 'VALIDATION_ERROR', invalid);
    if (!secret) return sendError(response, 503, 'AUTH_UNAVAILABLE', 'Authentication is not configured');

    try {
      const email = request.body.email.trim().toLowerCase();
      const user = await UserModel.findOne({ email }).select('+password');
      if (!user || !(await bcrypt.compare(request.body.password, user.password))) {
        return sendError(response, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
      }
      const token = jwt.sign({ sub: String(user._id), role: user.role }, secret, { expiresIn });
      return response.status(200).json({ token, user: publicUser(user) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/me', authenticate, (request, response) => response.json({
    user: {
      _id: request.user.id,
      name: request.user.name,
      email: request.user.email,
      role: request.user.role,
    },
  }));

  return router;
}
