/**
 * Reads required secrets. The server refuses to start without them so that
 * no public default secret is ever used in a deployment.
 */
function requireEnv(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`${name} is required in environment variables.`);
  }
  return value.trim();
}

function validateEnv() {
  requireEnv('MONGO_URI');
  const jwt = requireEnv('JWT_SECRET');
  if (jwt.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
  const admin = requireEnv('ADMIN_KEY');
  if (admin.length < 12) throw new Error('ADMIN_KEY must be at least 12 characters.');
}

module.exports = { requireEnv, validateEnv };
