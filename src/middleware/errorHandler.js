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
  const status = err.statusCode || 500;
  const code = err.code || (status === 400 ? 'VALIDATION_ERROR' : 'SERVER_ERROR');
  res.status(status).json({
    success: false,
    code,
    message: err.message || 'Internal server error',
  });
}

module.exports = { ApiError, notFoundHandler, errorHandler };
