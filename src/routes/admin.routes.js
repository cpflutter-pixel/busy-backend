const express = require('express');

const Company = require('../models/Company');
const Item = require('../models/Item');
const Party = require('../models/Party');
const User = require('../models/User');
const Voucher = require('../models/Voucher');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

function requireAdmin(req, res, next) {
  const expectedKey = process.env.ADMIN_KEY || 'busy-admin-2026';
  const providedKey = req.headers['x-admin-key'] || req.query.key;
  if (providedKey !== expectedKey) {
    return res.status(401).json({
      success: false,
      code: 'ADMIN_AUTH_ERROR',
      message: 'Invalid admin key.',
    });
  }
  return next();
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
    const data = await Company.find().sort({ createdAt: -1 }).limit(100).lean();
    res.json({ data });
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

module.exports = router;
