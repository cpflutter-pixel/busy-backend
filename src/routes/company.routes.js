const express = require('express');

const Company = require('../models/Company');
const FinancialYear = require('../models/FinancialYear');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();
router.use(requireAuth);

// GET /api/v1/companies
router.get('/', async (req, res, next) => {
  try {
    let companies = await Company.find({ ownerId: req.user.userId }).sort({ name: 1 }).lean();

    // Auto-seed starter company & FY for first-time users
    if (companies.length === 0) {
      const seeded = await Company.create({
        ownerId: req.user.userId,
        name: 'Apex Enterprises Pvt. Ltd.',
        gstin: '27AABCA1234D1Z5',
        stateCode: '27',
        syncMode: 'cloud',
      });
      await FinancialYear.create({
        companyId: seeded._id,
        label: 'FY 2026-27',
        startDate: '2026-04-01',
        endDate: '2027-03-31',
        isActive: true,
      });
      companies = [seeded.toObject()];
    }

    const companyIds = companies.map((c) => c._id);
    const years = await FinancialYear.find({ companyId: { $in: companyIds } })
      .sort({ startDate: -1 })
      .lean();

    const yearsByCompany = {};
    for (const fy of years) {
      const key = fy.companyId.toString();
      yearsByCompany[key] = yearsByCompany[key] || [];
      yearsByCompany[key].push(fy);
    }

    res.json({
      data: companies.map((c) => ({
        ...c,
        id: c._id,
        financialYears: yearsByCompany[c._id.toString()] || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/companies
router.post('/', async (req, res, next) => {
  try {
    const { name, gstin, stateCode, syncMode } = req.body;
    if (!name) throw new ApiError(400, 'Company name is required.', 'VALIDATION_ERROR');

    const company = await Company.create({
      ownerId: req.user.userId,
      name,
      gstin,
      stateCode,
      syncMode: syncMode || 'cloud',
    });

    const fy = await FinancialYear.create({
      companyId: company._id,
      label: 'FY 2026-27',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
      isActive: true,
    });

    res.status(201).json({ company, financialYears: [fy] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
