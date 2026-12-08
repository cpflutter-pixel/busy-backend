const express = require('express');

const Item = require('../models/Item');
const Party = require('../models/Party');
const Voucher = require('../models/Voucher');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();
router.use(requireAuth);

async function applyVoucherImpact(voucher, reverse = false) {
  const sign = reverse ? -1 : 1;
  const type = voucher.voucherType;
  const amount = Number(voucher.totalAmount) || 0;

  let partyDelta = 0;
  if (type === 'sale' || type === 'payment') partyDelta = amount * sign;
  else if (type === 'purchase' || type === 'receipt' || type === 'salesReturn') partyDelta = -amount * sign;

  if (partyDelta !== 0) {
    if (voucher.partyId) {
      await Party.findByIdAndUpdate(voucher.partyId, { $inc: { closingBalance: partyDelta } });
    } else if (voucher.partyName) {
      await Party.findOneAndUpdate(
        { companyId: voucher.companyId, name: voucher.partyName },
        { $inc: { closingBalance: partyDelta } }
      );
    }
  }

  let stockSign = 0;
  if (type === 'sale') stockSign = -1 * sign;
  else if (type === 'purchase' || type === 'salesReturn') stockSign = 1 * sign;

  if (stockSign !== 0 && Array.isArray(voucher.items)) {
    for (const line of voucher.items) {
      const qty = Number(line.qty) || 0;
      if (qty > 0 && line.itemName) {
        await Item.findOneAndUpdate(
          { companyId: voucher.companyId, name: line.itemName },
          { $inc: { stockQty: qty * stockSign } }
        );
      }
    }
  }
}

// GET /api/v1/vouchers
router.get('/', async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.headers['x-company-id'];
    const filter = { companyId };
    if (req.query.type) filter.voucherType = req.query.type;
    if (req.query.syncStatus) filter.syncStatus = req.query.syncStatus;
    if (req.query.approvalStatus) filter.approvalStatus = req.query.approvalStatus;

    const vouchers = await Voucher.find(filter).sort({ createdAt: -1 }).lean();
    res.json({ data: vouchers });
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/vouchers/:id
router.get('/:id', async (req, res, next) => {
  try {
    const v = await Voucher.findById(req.params.id).lean();
    if (!v) throw new ApiError(404, 'Voucher not found', 'NOT_FOUND');
    res.json({ data: v });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers
router.post('/', async (req, res, next) => {
  try {
    const voucher = await Voucher.create(req.body);
    await applyVoucherImpact(voucher, false);
    res.status(201).json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// PUT /api/v1/vouchers/:id
router.put('/:id', async (req, res, next) => {
  try {
    const voucher = await Voucher.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!voucher) throw new ApiError(404, 'Voucher not found', 'NOT_FOUND');
    res.json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers/:id/cancel
router.post('/:id/cancel', async (req, res, next) => {
  try {
    const existing = await Voucher.findById(req.params.id);
    if (!existing) throw new ApiError(404, 'Voucher not found', 'NOT_FOUND');
    if (existing.approvalStatus !== 'cancelled') {
      await applyVoucherImpact(existing, true);
    }
    existing.approvalStatus = 'cancelled';
    existing.notes = req.body.reason || 'Cancelled';
    await existing.save();
    res.json({ data: existing });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers/:id/convert
router.post('/:id/convert', async (req, res, next) => {
  try {
    const source = await Voucher.findById(req.params.id).lean();
    if (!source) throw new ApiError(404, 'Source voucher not found', 'NOT_FOUND');

    const { _id, createdAt, updatedAt, ...rest } = source;
    const converted = await Voucher.create({
      ...rest,
      voucherType: req.body.targetType || 'sale',
      voucherNumber: `CONV-${Date.now().toString().slice(-4)}`,
      syncStatus: 'unsynced',
      approvalStatus: 'pending',
    });
    await applyVoucherImpact(converted, false);
    res.status(201).json({ data: converted });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers/sync
router.post('/sync', async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body.voucherIds) ? req.body.voucherIds : [];
    await Voucher.updateMany(
      { _id: { $in: ids } },
      { syncStatus: 'synced' }
    );
    res.json({ success: true, syncedCount: ids.length });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/v1/vouchers/:id/approval
router.patch('/:id/approval', async (req, res, next) => {
  try {
    const updated = await Voucher.findByIdAndUpdate(
      req.params.id,
      { approvalStatus: req.body.status },
      { new: true }
    );
    if (!updated) throw new ApiError(404, 'Voucher not found', 'NOT_FOUND');
    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
