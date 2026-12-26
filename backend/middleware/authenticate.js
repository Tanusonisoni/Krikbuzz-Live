import jwt from 'jsonwebtoken';
import { sendError } from '../services/errors.js';

export function createAuthenticate({ UserModel, secret }) {
  return async function authenticate(request, response, next) {
    const authorization = request.get('authorization') || '';
    const match = /^Bearer ([^\s]+)$/.exec(authorization);
    if (!match) return sendError(response, 401, 'UNAUTHENTICATED', 'A bearer token is required');

    try {
      const claims = jwt.verify(match[1], secret);
      const user = await UserModel.findById(claims.sub);
      if (!user) return sendError(response, 401, 'UNAUTHENTICATED', 'The account no longer exists');
      request.user = { id: String(user._id), name: user.name, email: user.email, role: user.role };
      return next();
    } catch (error) {
      if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
        return sendError(response, 401, 'UNAUTHENTICATED', 'The bearer token is invalid or expired');
      }
      return next(error);
    }
  };
}

export function requireRole(...roles) {
  return (request, response, next) => {
    if (!request.user) return sendError(response, 401, 'UNAUTHENTICATED', 'Authentication is required');
    if (!roles.includes(request.user.role)) {
      return sendError(response, 403, 'FORBIDDEN', 'Your role cannot perform this action');
    }
    return next();
  };
}
