const express = require('express');

const Notification = require('../models/Notification');
const UserRights = require('../models/UserRights');
const { requireAuth } = require('../middleware/auth');
const { requireCompanyAccess } = require('../middleware/companyAccess');

const router = express.Router();
router.use(requireAuth, requireCompanyAccess);

// GET /api/v1/settings/user-rights
router.get('/user-rights', async (req, res, next) => {
  try {
    const doc = await UserRights.findOneAndUpdate(
      { companyId: req.companyId },
      { $setOnInsert: { companyId: req.companyId } },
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
    const rights = {};
    for (const [k, v] of Object.entries(req.body.rights || {})) {
      if (typeof v === 'boolean') rights[k] = v;
    }
    const doc = await UserRights.findOneAndUpdate(
      { companyId: req.companyId },
      { rights },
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
    const items = await Notification.find({ companyId: req.companyId })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();
    res.json({ data: items });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
