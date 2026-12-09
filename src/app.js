const path = require('path');
const cors = require('cors');
const express = require('express');
const AppConfig = require('./models/AppConfig');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const morgan = require('morgan');

const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const adminRoutes = require('./routes/admin.routes');
const authRoutes = require('./routes/auth.routes');
const companyRoutes = require('./routes/company.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const mastersRoutes = require('./routes/masters.routes');
const reportsRoutes = require('./routes/reports.routes');
const settingsRoutes = require('./routes/settings.routes');
const vouchersRoutes = require('./routes/vouchers.routes');

const app = express();

// Render / proxies send X-Forwarded-For; needed for correct rate limiting.
app.set('trust proxy', 1);

app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json({ limit: '2mb' }));
if (process.env.NODE_ENV !== 'test') app.use(morgan('tiny'));
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.API_RATE_LIMIT) || 300,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'busy-backend', timestamp: new Date().toISOString() });
});

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'admin.html'));
});

// Public: version / maintenance switches the app checks on start.
app.get('/api/v1/app-config', async (_req, res, next) => {
  try {
    const { _id, key, __v, createdAt, ...config } = await AppConfig.get();
    res.json({ data: config });
  } catch (err) {
    next(err);
  }
});

app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/companies', companyRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/masters', mastersRoutes);
app.use('/api/v1/vouchers', vouchersRoutes);
app.use('/api/v1/reports', reportsRoutes);
app.use('/api/v1/settings', settingsRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
