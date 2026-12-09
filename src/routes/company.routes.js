const express = require('express');

const Company = require('../models/Company');
const FinancialYear = require('../models/FinancialYear');
const { requireAuth } = require('../middleware/auth');
const { membershipOf, planOf } = require('../config/access');

const router = express.Router();
router.use(requireAuth);

// GET /api/v1/companies — companies the signed-in user owns or is a member of.
// Companies are created and assigned only from the Admin Console.
router.get('/', async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const companies = await Company.find(Company.accessFilter(userId))
      .sort({ name: 1 })
      .lean();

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
      data: companies.map(({ members, ...c }) => ({
        ...c,
        id: c._id,
        myRole: membershipOf({ ...c, members }, userId)?.role,
        myRights: membershipOf({ ...c, members }, userId)?.rights,
        plan: planOf(c),
        memberCount: (members || []).filter((m) => String(m.userId) !== String(c.ownerId)).length + 1,
        financialYears: yearsByCompany[c._id.toString()] || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
