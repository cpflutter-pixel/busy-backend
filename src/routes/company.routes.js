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
    const companies = await Company.find({ ownerId: req.user.userId })
      .sort({ name: 1 })
      .lean();

    if (companies.length === 0) {
      return res.json({ data: [] });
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
    const rawName = String(req.body?.name || '').trim();
    const { gstin, stateCode, syncMode, financialYears } = req.body || {};
    if (!rawName) {
      throw new ApiError(400, 'Company name is required.', 'VALIDATION_ERROR');
    }

    const existing = await Company.findOne({
      ownerId: req.user.userId,
      name: { $regex: new RegExp(`^${rawName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
    }).lean();
    if (existing) {
      throw new ApiError(409, 'A company with this name already exists.', 'DUPLICATE_COMPANY');
    }

    const company = await Company.create({
      ownerId: req.user.userId,
      name: rawName,
      gstin,
      stateCode,
      syncMode: syncMode || 'cloud',
    });

    const requestedFy = Array.isArray(financialYears) && financialYears[0]
      ? financialYears[0]
      : {};
    const fy = await FinancialYear.create({
      companyId: company._id,
      label: requestedFy.label || 'FY 2026-27',
      startDate: requestedFy.startDate || '2026-04-01',
      endDate: requestedFy.endDate || '2027-03-31',
      isActive: true,
    });

    const payload = {
      ...company.toObject(),
      id: company._id,
      financialYears: [fy],
    };
    res.status(201).json({ data: payload, company, financialYears: [fy] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
