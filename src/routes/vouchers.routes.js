const express = require('express');
const mongoose = require('mongoose');

const Voucher = require('../models/Voucher');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');
const { requireCompanyAccess, requireValidIdParam, requireRight } = require('../middleware/companyAccess');
const { VOUCHER_RIGHT } = require('../config/access');
const { notify } = require('../services/notify.service');

/** Right for the voucher type in the body, or of the stored voucher. */
const rightForBodyType = (req) => VOUCHER_RIGHT[req.body.voucherType] || 'sales';
async function loadTypeRight(req, _res, next) {
  try {
    const v = await Voucher.findOne({ _id: req.params.id, companyId: req.companyId }).select('voucherType').lean();
    if (!v) throw new ApiError(404, 'Voucher not found', 'NOT_FOUND');
    req.voucherRight = VOUCHER_RIGHT[v.voucherType] || 'sales';
    // Editing may also change into a type that needs another right.
    if (req.body.voucherType && VOUCHER_RIGHT[req.body.voucherType] !== req.voucherRight) {
      req.voucherRight2 = VOUCHER_RIGHT[req.body.voucherType];
    }
    next();
  } catch (err) {
    next(err);
  }
}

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
router.post('/', requireCompanyAccess, requireRight(rightForBodyType), async (req, res, next) => {
  try {
    const { voucher, duplicate } = await svc.createVoucher(req.companyId, req.body);
    if (!duplicate && !voucher.createdBy) {
      await Voucher.updateOne({ _id: voucher._id }, { createdBy: req.user.userId });
    }
    res.status(duplicate ? 200 : 201).json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// PUT /api/v1/vouchers/:id — reverses the old effects and posts the new ones.
router.put('/:id', requireValidIdParam, requireCompanyAccess, loadTypeRight,
  requireRight((r) => r.voucherRight), requireRight((r) => r.voucherRight2), async (req, res, next) => {
  try {
    const voucher = await svc.updateVoucher(req.companyId, req.params.id, req.body);
    res.json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers/:id/cancel
router.post('/:id/cancel', requireValidIdParam, requireCompanyAccess, loadTypeRight,
  requireRight((r) => r.voucherRight), async (req, res, next) => {
  try {
    const voucher = await svc.cancelVoucher(req.companyId, req.params.id, req.body.reason);
    res.json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/vouchers/:id/convert
router.post('/:id/convert', requireValidIdParam, requireCompanyAccess, requireRight('sales'), async (req, res, next) => {
  try {
    const voucher = await svc.convertOrder(req.companyId, req.params.id, req.body);
    res.status(201).json({ data: voucher });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/v1/vouchers/:id/approval
router.patch('/:id/approval', requireValidIdParam, requireCompanyAccess, requireRight('voucherApprove'), async (req, res, next) => {
  try {
    const status = req.body.status;
    if (!APPROVAL_VALUES.includes(status)) {
      throw new ApiError(400, 'Invalid approval status.', 'VALIDATION_ERROR');
    }
    const before = await Voucher.findOne({ _id: req.params.id, companyId: req.companyId })
      .select('approvalStatus createdBy').lean();
    const updated = await svc.setApproval(req.companyId, req.params.id, status);
    if (before && before.approvalStatus !== status && status !== 'pending' && before.createdBy
        && String(before.createdBy) !== String(req.user.userId)) {
      await notify(req.companyId, {
        userId: before.createdBy,
        title: `Voucher ${status}`,
        body: `${updated.voucherNumber} (${updated.partyName}) was ${status}.`,
        route: 'voucher',
        refId: String(updated._id),
      });
    }
    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
