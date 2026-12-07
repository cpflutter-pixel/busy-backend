const express = require('express');
const mongoose = require('mongoose');

const Item = require('../models/Item');
const Party = require('../models/Party');
const Voucher = require('../models/Voucher');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// GET /api/v1/reports/:reportKind
router.get('/:reportKind', async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.headers['x-company-id'];
    const { reportKind } = req.params;
    const cid = new mongoose.Types.ObjectId(companyId);

    let rows = [];

    if (reportKind === 'accountLedger' || reportKind === 'trialBalance') {
      const parties = await Party.find({ companyId: cid }).sort({ name: 1 }).lean();
      rows = parties.map((p) => ({
        id: p._id,
        primaryLabel: p.name,
        secondaryLabel: `${p.groupName} • ${p.gstin || 'No GSTIN'}`,
        amountLabel: `₹${Math.abs(Math.round(p.closingBalance))} ${p.closingBalance >= 0 ? 'Dr' : 'Cr'}`,
      }));
    } else if (reportKind === 'stockStatus' || reportKind === 'stockLedger') {
      const items = await Item.find({ companyId: cid }).sort({ name: 1 }).lean();
      rows = items.map((i) => ({
        id: i._id,
        primaryLabel: i.name,
        secondaryLabel: `${i.groupName} • HSN ${i.hsnCode || 'N/A'}`,
        amountLabel: `${i.stockQty} ${i.unit}`,
        badge: `₹${Math.round(i.salePrice * i.stockQty)}`,
      }));
    } else if (reportKind === 'gstFiling') {
      const agg = await Voucher.aggregate([
        { $match: { companyId: cid, approvalStatus: { $ne: 'cancelled' } } },
        {
          $group: {
            _id: '$voucherType',
            taxable: { $sum: { $subtract: ['$totalAmount', '$taxAmount'] } },
            tax: { $sum: '$taxAmount' },
          },
        },
      ]);
      rows = agg.map((g) => ({
        id: g._id,
        primaryLabel: `${String(g._id).toUpperCase()} GST Summary`,
        secondaryLabel: `Taxable: ₹${Math.round(g.taxable)}`,
        amountLabel: `Tax: ₹${Math.round(g.tax)}`,
      }));
    } else {
      const vouchers = await Voucher.find({ companyId: cid })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
      rows = vouchers.map((v) => ({
        id: v._id,
        primaryLabel: `${v.voucherNumber} • ${v.partyName}`,
        secondaryLabel: `${v.date} • ${v.voucherType}`,
        amountLabel: `₹${Math.round(v.totalAmount)}`,
        badge: v.syncStatus,
      }));
    }

    res.json({ reportKind, rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
