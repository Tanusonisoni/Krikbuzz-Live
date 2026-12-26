export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function sendError(response, status, code, message) {
  return response.status(status).json({ error: { code, message } });
}
