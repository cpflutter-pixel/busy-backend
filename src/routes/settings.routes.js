const express = require('express');

const Notification = require('../models/Notification');
const UserRights = require('../models/UserRights');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// GET /api/v1/settings/user-rights
router.get('/user-rights', async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.headers['x-company-id'];
    const doc = await UserRights.findOneAndUpdate(
      { companyId },
      { $setOnInsert: { companyId } },
      { upsert: true, new: true }
    ).lean();
    res.json({ data: doc.rights });
  } catch (err) {
    next(err);
  }
});

// PUT /api/v1/settings/user-rights
router.put('/user-rights', async (req, res, next) => {
  try {
    const companyId = req.body.companyId || req.headers['x-company-id'];
    const doc = await UserRights.findOneAndUpdate(
      { companyId },
      { rights: req.body.rights },
      { upsert: true, new: true }
    ).lean();
    res.json({ data: doc.rights });
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/settings/notifications
router.get('/notifications', async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.headers['x-company-id'];
    const items = await Notification.find({ companyId })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();
    res.json({ data: items });
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/settings/lite-plan
router.get('/lite-plan', (_req, res) => {
  res.json({
    plan: 'Lite Plan',
    status: 'active',
    validUntil: '2027-03-31',
  });
});

module.exports = router;
