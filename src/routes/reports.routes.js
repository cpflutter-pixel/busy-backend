const express = require('express');

const Item = require('../models/Item');
const Party = require('../models/Party');
const Voucher = require('../models/Voucher');
const { requireAuth } = require('../middleware/auth');
const { requireCompanyAccess } = require('../middleware/companyAccess');
const { ApiError } = require('../middleware/errorHandler');
const reports = require('../services/reports.service');

const router = express.Router();
router.use(requireAuth, requireCompanyAccess);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function loadVouchers(req) {
  const filter = { companyId: req.companyId, approvalStatus: { $nin: ['cancelled', 'rejected'] } };
  const { from, to } = req.query;
  if ((from && !DATE_RE.test(from)) || (to && !DATE_RE.test(to))) {
    throw new ApiError(400, 'from/to must be YYYY-MM-DD', 'VALIDATION_ERROR');
  }
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = from;
    if (to) filter.date.$lte = to;
  }
  return Voucher.find(filter).sort({ date: -1, createdAt: -1 }).limit(1000).lean();
}

// GET /api/v1/reports/:reportKind?companyId=&from=&to=
router.get('/:reportKind', async (req, res, next) => {
  try {
    const { reportKind } = req.params;
    if (!reports.SUPPORTED_REPORTS.includes(reportKind)) {
      throw new ApiError(404, 'This report is not available yet.', 'REPORT_NOT_AVAILABLE');
    }

    let rows;
    switch (reportKind) {
      case 'accountLedger':
      case 'trialBalance': {
        const parties = await Party.find({ companyId: req.companyId }).sort({ name: 1 }).lean();
        rows = reports[reportKind](parties);
        break;
      }
      case 'stockStatus': {
        const items = await Item.find({ companyId: req.companyId }).sort({ name: 1 }).lean();
        rows = reports.stockStatus(items);
        break;
      }
      default:
        rows = reports[reportKind](await loadVouchers(req));
    }

    res.json({ reportKind, rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
