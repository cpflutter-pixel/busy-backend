const express = require('express');
const mongoose = require('mongoose');

const Voucher = require('../models/Voucher');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');
const { requireCompanyAccess, requireValidIdParam } = require('../middleware/companyAccess');

const router = express.Router();
router.use(requireAuth);

const svc = require('../services/voucher.service');

const APPROVAL_VALUES = ['pending', 'approved', 'rejected'];

// GET /api/v1/vouchers
router.get('/', requireCompanyAccess, async (req, res, next) => {
  try {
    const filter = { companyId: req.companyId };
    if (req.query.type) filter.voucherType = String(req.query.type);
    if (req.query.syncStatus) filter.syncStatus = String(req.query.syncStatus);
    if (req.query.approvalStatus) filter.approvalStatus = String(req.query.approvalStatus);

    const limit = Math.min(Number(req.query.limit) || 200, 500);
    const data = await Voucher.find(filter)
      .select('-postings')
      .sort({ date: -1, seriesNo: -1, createdAt: -1 })
      .limit(limit)
      .lean();
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers/sync  (declared before /:id routes)
router.post('/sync', requireCompanyAccess, async (req, res, next) => {
  try {
    const ids = (Array.isArray(req.body.voucherIds) ? req.body.voucherIds : []).filter((id) =>
      mongoose.isValidObjectId(id)
    );
    const result = await Voucher.updateMany(
      { _id: { $in: ids }, companyId: req.companyId },
      { syncStatus: 'synced' }
    );
    res.json({ success: true, syncedCount: result.modifiedCount });
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/vouchers/:id
router.get('/:id', requireValidIdParam, requireCompanyAccess, async (req, res, next) => {
  try {
    const v = await Voucher.findOne({ _id: req.params.id, companyId: req.companyId })
      .select('-postings')
      .lean();
    if (!v) throw new ApiError(404, 'Voucher not found', 'NOT_FOUND');
    res.json({ data: v });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers — number, totals and party/item names come from the server.
router.post('/', requireCompanyAccess, async (req, res, next) => {
  try {
    const { voucher, duplicate } = await svc.createVoucher(req.companyId, req.body);
    res.status(duplicate ? 200 : 201).json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// PUT /api/v1/vouchers/:id — reverses the old effects and posts the new ones.
router.put('/:id', requireValidIdParam, requireCompanyAccess, async (req, res, next) => {
  try {
    const voucher = await svc.updateVoucher(req.companyId, req.params.id, req.body);
    res.json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers/:id/cancel
router.post('/:id/cancel', requireValidIdParam, requireCompanyAccess, async (req, res, next) => {
  try {
    const voucher = await svc.cancelVoucher(req.companyId, req.params.id, req.body.reason);
    res.json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers/:id/convert
router.post('/:id/convert', requireValidIdParam, requireCompanyAccess, async (req, res, next) => {
  try {
    const voucher = await svc.convertOrder(req.companyId, req.params.id, req.body);
    res.status(201).json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/v1/vouchers/:id/approval
router.patch('/:id/approval', requireValidIdParam, requireCompanyAccess, async (req, res, next) => {
  try {
    const status = req.body.status;
    if (!APPROVAL_VALUES.includes(status)) {
      throw new ApiError(400, 'Invalid approval status.', 'VALIDATION_ERROR');
    }
    const updated = await svc.setApproval(req.companyId, req.params.id, status);
    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
