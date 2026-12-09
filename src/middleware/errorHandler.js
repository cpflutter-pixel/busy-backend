class ApiError extends Error {
  constructor(statusCode, message, code = 'SERVER_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    code: 'NOT_FOUND',
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

function errorHandler(err, _req, res, _next) {
  // Mongoose validation / cast errors are client mistakes, not server crashes.
  if (err && (err.name === 'ValidationError' || err.name === 'CastError')) {
    return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', message: err.message });
  }
  if (err && err.code === 11000) {
    return res.status(409).json({ success: false, code: 'CONFLICT', message: 'Duplicate record.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', message: 'Invalid JSON body.' });
  }

  const status = err.statusCode || 500;
  if (status >= 500) console.error(err);
  const code = typeof err.code === 'string' ? err.code : status === 400 ? 'VALIDATION_ERROR' : 'SERVER_ERROR';
  return res.status(status).json({
    success: false,
    code,
    message: status >= 500 && !err.statusCode ? 'Internal server error' : err.message,
  });
}

module.exports = { ApiError, notFoundHandler, errorHandler };
