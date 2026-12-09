const express = require('express');

const Item = require('../models/Item');
const Party = require('../models/Party');
const Voucher = require('../models/Voucher');
const { requireAuth } = require('../middleware/auth');
const { requireCompanyAccess, requireRight } = require('../middleware/companyAccess');
const { ApiError } = require('../middleware/errorHandler');
const reports = require('../services/reports.service');

const router = express.Router();
router.use(requireAuth, requireCompanyAccess);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const FinancialYear = require('../models/FinancialYear');
const mongoose = require('mongoose');

// GET /api/v1/reports/:reportKind?companyId=&from=&to=&partyId=&itemId=
router.get('/:reportKind', requireRight((req) => (req.params.reportKind === 'gstFiling' ? 'gstReports' : 'reports')), async (req, res, next) => {
  try {
    const { reportKind } = req.params;
    if (!reports.SUPPORTED_REPORTS.includes(reportKind)) {
      throw new ApiError(404, 'This report is not available.', 'REPORT_NOT_AVAILABLE');
    }
    const { from, to, partyId, itemId } = req.query;
    if ((from && !DATE_RE.test(from)) || (to && !DATE_RE.test(to))) {
      throw new ApiError(400, 'from/to must be YYYY-MM-DD', 'VALIDATION_ERROR');
    }
    if (from && to && from > to) throw new ApiError(400, '"from" is after "to".', 'VALIDATION_ERROR');
    for (const id of [partyId, itemId]) {
      if (id && !mongoose.isValidObjectId(id)) throw new ApiError(400, 'Invalid id.', 'VALIDATION_ERROR');
    }
    const companyId = req.companyId;
    // All live vouchers up to `to` (opening balances need everything before `from`).
    const vFilter = { companyId, approvalStatus: { $nin: ['cancelled', 'rejected'] } };
    if (to) vFilter.date = { $lte: to };
    const [parties, items, vouchers, fy] = await Promise.all([
      Party.find({ companyId }).sort({ name: 1 }).lean(),
      Item.find({ companyId }).sort({ name: 1 }).lean(),
      Voucher.find(vFilter).select('-postings').sort({ date: 1, seriesNo: 1, createdAt: 1 }).lean(),
      FinancialYear.findOne({ companyId }).sort({ startDate: 1 }).lean(),
    ]);
    const result = reports.buildReport(reportKind, {
      parties,
      items,
      vouchers,
      fyStart: fy?.startDate,
      params: { from, to, partyId, itemId },
    });
    res.json({ reportKind, ...result });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
