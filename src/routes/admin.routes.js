const crypto = require('crypto');
const express = require('express');

const AppConfig = require('../models/AppConfig');
const Company = require('../models/Company');
const FinancialYear = require('../models/FinancialYear');
const Item = require('../models/Item');
const Party = require('../models/Party');
const User = require('../models/User');
const Voucher = require('../models/Voucher');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

function getAdminSecret() {
  return process.env.JWT_SECRET || 'finbook-admin-secret-2026';
}

function signAdminToken(username) {
  const payload = Buffer.from(
    JSON.stringify({ username, iat: Date.now() }),
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAdminSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const expected = crypto
    .createHmac('sha256', getAdminSecret())
    .update(payload)
    .digest('base64url');
  if (sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

// POST /api/v1/admin/login
router.post('/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const expectedUser = process.env.ADMIN_USERNAME || 'admin';
  const expectedPass = process.env.ADMIN_PASSWORD || '123456';

  if (username !== expectedUser || password !== expectedPass) {
    return res.status(401).json({
      success: false,
      code: 'ADMIN_AUTH_ERROR',
      message: 'Invalid username or password.',
    });
  }

  return res.json({
    success: true,
    token: signAdminToken(username),
    username,
  });
});

function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const token = req.headers['x-admin-token'] || bearerToken;
  if (verifyAdminToken(token)) {
    return next();
  }

  const expectedKey = process.env.ADMIN_KEY || 'busy-admin-2026';
  const providedKey = req.headers['x-admin-key'] || req.query.key;
  if (providedKey === expectedKey) {
    return next();
  }

  return res.status(401).json({
    success: false,
    code: 'ADMIN_AUTH_ERROR',
    message: 'Session expired. Please sign in again.',
  });
}

router.use(requireAdmin);

// GET /api/v1/admin/overview
router.get('/overview', async (_req, res, next) => {
  try {
    const [
      usersCount,
      companiesCount,
      partiesCount,
      itemsCount,
      vouchersCount,
      pendingParties,
      pendingItems,
      pendingVouchers,
      salesAgg,
    ] = await Promise.all([
      User.countDocuments(),
      Company.countDocuments(),
      Party.countDocuments(),
      Item.countDocuments(),
      Voucher.countDocuments(),
      Party.countDocuments({ approvalStatus: 'pending' }),
      Item.countDocuments({ approvalStatus: 'pending' }),
      Voucher.countDocuments({ approvalStatus: 'pending' }),
      Voucher.aggregate([
        { $match: { voucherType: 'sale', approvalStatus: { $ne: 'cancelled' } } },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } },
      ]),
    ]);

    res.json({
      usersCount,
      companiesCount,
      partiesCount,
      itemsCount,
      vouchersCount,
      pendingApprovals: pendingParties + pendingItems + pendingVouchers,
      totalSales: salesAgg[0]?.total || 0,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/users', async (_req, res, next) => {
  try {
    const data = await User.find().select('-otpCode -otpExpiresAt').sort({ createdAt: -1 }).limit(100).lean();
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

router.get('/companies', async (_req, res, next) => {
  try {
    const data = await Company.find()
      .populate('ownerId', 'identifier name')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/admin/companies
router.post('/companies', async (req, res, next) => {
  try {
    const ownerIdentifier = String(req.body?.ownerIdentifier || '').trim();
    const name = String(req.body?.name || '').trim();
    const gstin = req.body?.gstin ? String(req.body.gstin).trim().toUpperCase() : undefined;
    const syncMode = req.body?.syncMode === 'agent' ? 'agent' : 'cloud';
    const fyLabel = String(req.body?.fyLabel || 'FY 2026-27').trim();
    const startDate = String(req.body?.startDate || '2026-04-01').trim();
    const endDate = String(req.body?.endDate || '2027-03-31').trim();

    if (!ownerIdentifier) {
      throw new ApiError(400, 'Owner mobile number or email is required.', 'VALIDATION_ERROR');
    }
    if (!name) {
      throw new ApiError(400, 'Company name is required.', 'VALIDATION_ERROR');
    }

    let user = await User.findOne({ identifier: ownerIdentifier });
    if (!user) {
      user = await User.create({ identifier: ownerIdentifier, name: 'FinBook User' });
    }

    const duplicate = await Company.findOne({
      ownerId: user._id,
      name: { $regex: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
    }).lean();
    if (duplicate) {
      throw new ApiError(409, 'This user already has a company with this name.', 'DUPLICATE_COMPANY');
    }

    const stateCode = gstin && gstin.length >= 2 ? gstin.substring(0, 2) : undefined;
    const company = await Company.create({
      ownerId: user._id,
      name,
      gstin,
      stateCode,
      syncMode,
    });

    const fy = await FinancialYear.create({
      companyId: company._id,
      label: fyLabel,
      startDate,
      endDate,
      isActive: true,
    });

    res.status(201).json({
      data: {
        ...company.toObject(),
        ownerId: { _id: user._id, identifier: user.identifier, name: user.name },
        financialYears: [fy],
      },
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/v1/admin/companies/:id
router.delete('/companies/:id', async (req, res, next) => {
  try {
    const deleted = await Company.findByIdAndDelete(req.params.id);
    if (!deleted) throw new ApiError(404, 'Company not found', 'NOT_FOUND');
    await FinancialYear.deleteMany({ companyId: deleted._id });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.get('/parties', async (_req, res, next) => {
  try {
    const data = await Party.find().sort({ createdAt: -1 }).limit(100).lean();
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

router.get('/items', async (_req, res, next) => {
  try {
    const data = await Item.find().sort({ createdAt: -1 }).limit(100).lean();
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

router.get('/vouchers', async (_req, res, next) => {
  try {
    const data = await Voucher.find().sort({ createdAt: -1 }).limit(100).lean();
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

router.patch('/:entityType/:id/status', async (req, res, next) => {
  try {
    const { entityType, id } = req.params;
    const { approvalStatus, syncStatus } = req.body;
    const models = { parties: Party, items: Item, vouchers: Voucher };
    const Model = models[entityType];
    if (!Model) throw new ApiError(400, 'Invalid entityType', 'VALIDATION_ERROR');

    const update = {};
    if (approvalStatus) update.approvalStatus = approvalStatus;
    if (syncStatus && entityType === 'vouchers') update.syncStatus = syncStatus;

    const updated = await Model.findByIdAndUpdate(id, update, { new: true });
    if (!updated) throw new ApiError(404, 'Record not found', 'NOT_FOUND');
    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/admin/app-config
router.get('/app-config', async (_req, res, next) => {
  try {
    const doc = await AppConfig.findOneAndUpdate(
      { key: 'global' },
      { $setOnInsert: { key: 'global' } },
      { upsert: true, new: true }
    ).lean();
    res.json({ data: doc });
  } catch (err) {
    next(err);
  }
});

// PUT /api/v1/admin/app-config
router.put('/app-config', async (req, res, next) => {
  try {
    const allowed = [
      'appName',
      'appVersion',
      'minSupportedVersion',
      'forceUpdate',
      'maintenanceMode',
      'maintenanceMessage',
      'supportEmail',
      'supportPhone',
      'aboutText',
      'termsAndConditions',
      'privacyPolicy',
      'shareMessage',
    ];
    const update = {};
    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        update[field] = req.body[field];
      }
    }
    const doc = await AppConfig.findOneAndUpdate(
      { key: 'global' },
      { $set: update },
      { upsert: true, new: true }
    ).lean();
    res.json({ data: doc });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
