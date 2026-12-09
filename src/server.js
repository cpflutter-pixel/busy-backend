require('dotenv').config();

const { validateEnv } = require('./config/env');
const app = require('./app');
const { connectDatabase } = require('./config/db');

const port = Number(process.env.PORT) || 5000;

async function start() {
  validateEnv();
  await connectDatabase(process.env.MONGO_URI);
  app.listen(port, () => {
    console.log(`busy-backend listening on port ${port}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err.message);
  process.exit(1);
});
