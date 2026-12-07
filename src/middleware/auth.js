const jwt = require('jsonwebtoken');

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;

  if (!token) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_ERROR',
      message: 'Missing Bearer token.',
    });
  }

  try {
    const secret = process.env.JWT_SECRET || 'dev_secret_change_me';
    req.user = jwt.verify(token, secret);
    return next();
  } catch {
    return res.status(401).json({
      success: false,
      code: 'AUTH_ERROR',
      message: 'Invalid or expired session token.',
    });
  }
}

module.exports = { requireAuth };
