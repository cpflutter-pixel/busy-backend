const express = require('express');
const mongoose = require('mongoose');

const Party = require('../models/Party');
const Voucher = require('../models/Voucher');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();
router.use(requireAuth);

// GET /api/v1/dashboard/summary?companyId=...
router.get('/summary', async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.headers['x-company-id'];
    if (!companyId || !mongoose.isValidObjectId(companyId)) {
      throw new ApiError(400, 'Valid companyId is required.', 'VALIDATION_ERROR');
    }

    const cid = new mongoose.Types.ObjectId(companyId);
    const [vchAgg, parties] = await Promise.all([
      Voucher.aggregate([
        { $match: { companyId: cid, approvalStatus: { $ne: 'cancelled' } } },
        { $group: { _id: '$voucherType', total: { $sum: '$totalAmount' } } },
      ]),
      Party.find({ companyId: cid }).lean(),
    ]);

    const totals = {};
    for (const row of vchAgg) totals[row._id] = row.total;

    let cashBalance = 0;
    let bankBalance = 0;
    let receivablesTotal = 0;
    let payablesTotal = 0;

    for (const p of parties) {
      if (p.groupName === 'Cash-in-Hand') cashBalance += p.closingBalance;
      else if (p.groupName === 'Bank Accounts') bankBalance += p.closingBalance;
      else if (p.closingBalance >= 0) receivablesTotal += p.closingBalance;
      else payablesTotal += Math.abs(p.closingBalance);
    }

    res.json({
      salesTotal: totals.sale || 0,
      purchaseTotal: totals.purchase || 0,
      receiptsTotal: totals.receipt || 0,
      paymentsTotal: totals.payment || 0,
      cashBalance,
      bankBalance,
      receivablesTotal,
      payablesTotal,
      lastSyncedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/dashboard/ledger-details
router.get('/ledger-details', async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.headers['x-company-id'];
    const category = String(req.query.category || 'Ledger');
    const vouchers = await Voucher.find({ companyId })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();

    res.json({
      data: vouchers.map((v) => ({
        id: v._id,
        title: v.partyName,
        subtitle: `${category} • ${v.voucherNumber}`,
        amount: v.totalAmount,
        dateLabel: v.date,
      })),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
