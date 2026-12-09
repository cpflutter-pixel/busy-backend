const express = require('express');

const Party = require('../models/Party');
const Voucher = require('../models/Voucher');
const { requireAuth } = require('../middleware/auth');
const { requireCompanyAccess } = require('../middleware/companyAccess');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();
router.use(requireAuth, requireCompanyAccess);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Voucher filter for the active company and optional from/to (YYYY-MM-DD). */
function voucherMatch(req) {
  const match = { companyId: req.companyId, approvalStatus: { $nin: ['cancelled', 'rejected'] } };
  const { from, to } = req.query;
  if (from || to) {
    match.date = {};
    if (from) {
      if (!DATE_RE.test(from)) throw new ApiError(400, 'from must be YYYY-MM-DD', 'VALIDATION_ERROR');
      match.date.$gte = from;
    }
    if (to) {
      if (!DATE_RE.test(to)) throw new ApiError(400, 'to must be YYYY-MM-DD', 'VALIDATION_ERROR');
      match.date.$lte = to;
    }
  }
  return match;
}

// GET /api/v1/dashboard/summary?companyId=&from=&to=
router.get('/summary', async (req, res, next) => {
  try {
    const [vchAgg, parties] = await Promise.all([
      Voucher.aggregate([
        { $match: voucherMatch(req) },
        { $group: { _id: '$voucherType', total: { $sum: '$totalAmount' } } },
      ]),
      Party.find({ companyId: req.companyId }).select('groupName closingBalance').lean(),
    ]);

    const totals = {};
    for (const row of vchAgg) totals[row._id] = row.total;

    let cashBalance = 0;
    let bankBalance = 0;
    let receivablesTotal = 0;
    let payablesTotal = 0;
    for (const p of parties) {
      const bal = p.closingBalance || 0;
      if (p.groupName === 'Cash-in-Hand') cashBalance += bal;
      else if (p.groupName === 'Bank Accounts') bankBalance += bal;
      else if (bal >= 0) receivablesTotal += bal;
      else payablesTotal += Math.abs(bal);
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
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

const VOUCHER_CATEGORIES = { Receipts: 'receipt', Payments: 'payment' };
const PARTY_CATEGORIES = {
  Cash: (p) => p.groupName === 'Cash-in-Hand',
  Bank: (p) => p.groupName === 'Bank Accounts',
  Receivables: (p) =>
    !['Cash-in-Hand', 'Bank Accounts'].includes(p.groupName) && (p.closingBalance || 0) > 0,
  Payables: (p) =>
    !['Cash-in-Hand', 'Bank Accounts'].includes(p.groupName) && (p.closingBalance || 0) < 0,
};

// GET /api/v1/dashboard/ledger-details?category=Receipts|Payments|Cash|Bank|Receivables|Payables
router.get('/ledger-details', async (req, res, next) => {
  try {
    const category = String(req.query.category || '');
    if (VOUCHER_CATEGORIES[category]) {
      const vouchers = await Voucher.find({
        ...voucherMatch(req),
        voucherType: VOUCHER_CATEGORIES[category],
      })
        .sort({ date: -1, createdAt: -1 })
        .limit(100)
        .lean();
      return res.json({
        data: vouchers.map((v) => ({
          id: v._id,
          title: v.partyName,
          subtitle: `${category} • ${v.voucherNumber}`,
          amount: v.totalAmount,
          dateLabel: v.date,
        })),
      });
    }
    if (PARTY_CATEGORIES[category]) {
      const parties = await Party.find({ companyId: req.companyId }).sort({ name: 1 }).lean();
      return res.json({
        data: parties.filter(PARTY_CATEGORIES[category]).map((p) => ({
          id: p._id,
          title: p.name,
          subtitle: `${p.groupName}${p.phone ? ` • ${p.phone}` : ''}`,
          amount: Math.abs(p.closingBalance || 0),
          dateLabel: (p.closingBalance || 0) >= 0 ? 'Dr' : 'Cr',
        })),
      });
    }
    throw new ApiError(400, 'Unknown category.', 'VALIDATION_ERROR');
  } catch (err) {
    return next(err);
  }
});

const ITEM_CATEGORIES = { Sales: 'sale', Purchase: 'purchase' };

// GET /api/v1/dashboard/item-details?category=Sales|Purchase
router.get('/item-details', async (req, res, next) => {
  try {
    const type = ITEM_CATEGORIES[String(req.query.category || '')];
    if (!type) throw new ApiError(400, 'Unknown category.', 'VALIDATION_ERROR');

    const rows = await Voucher.aggregate([
      { $match: { ...voucherMatch(req), voucherType: type } },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.itemName',
          qty: { $sum: '$items.qty' },
          unit: { $first: '$items.unit' },
          amount: {
            $sum: {
              $multiply: [
                '$items.qty',
                '$items.rate',
                { $add: [1, { $divide: [{ $ifNull: ['$items.taxPercent', 0] }, 100] }] },
              ],
            },
          },
          vouchers: { $sum: 1 },
          lastDate: { $max: '$date' },
        },
      },
      { $sort: { amount: -1 } },
      { $limit: 100 },
    ]);

    res.json({
      data: rows.map((r) => ({
        id: r._id,
        title: r._id,
        subtitle: `${req.query.category} • ${r.vouchers} voucher(s)`,
        amount: r.amount,
        dateLabel: r.lastDate || '',
        quantityLabel: `${r.qty} ${r.unit || ''}`.trim(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
