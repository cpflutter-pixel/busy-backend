const express = require('express');

const Notification = require('../models/Notification');
const UpgradeRequest = require('../models/UpgradeRequest');
const { requireAuth } = require('../middleware/auth');
const { requireCompanyAccess } = require('../middleware/companyAccess');
const { ApiError } = require('../middleware/errorHandler');
const { PLANS, RIGHTS } = require('../config/access');

const router = express.Router();
router.use(requireAuth, requireCompanyAccess);

// GET /api/v1/settings/user-rights — my role and rights in this company (read-only;
// rights are assigned by the admin in the Admin Console).
router.get('/user-rights', (req, res) => {
  res.json({ data: req.membership.rights, role: req.membership.role, labels: RIGHTS });
});

// GET /api/v1/settings/plans
router.get('/plans', (_req, res) => {
  res.json({ data: Object.entries(PLANS).map(([name, p]) => ({ name, ...p })) });
});

// GET /api/v1/settings/subscription
router.get('/subscription', async (req, res, next) => {
  try {
    const open = await UpgradeRequest.findOne({ companyId: req.companyId, status: 'open' }).lean();
    res.json({ data: { ...req.plan, pendingRequest: open ? { plan: open.plan, createdAt: open.createdAt } : null } });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/settings/upgrade-request { plan, note? } — no payment gateway.
// Allowed even on an expired plan (it is how you get out of read-only).
router.post('/upgrade-request', async (req, res, next) => {
  try {
    const plan = String(req.body.plan || '');
    if (!['lite', 'pro'].includes(plan)) throw new ApiError(400, 'Choose the Lite or Pro plan.', 'VALIDATION_ERROR');
    const existing = await UpgradeRequest.findOne({ companyId: req.companyId, status: 'open' });
    if (existing) {
      existing.plan = plan;
      existing.note = req.body.note ? String(req.body.note).slice(0, 300) : existing.note;
      await existing.save();
      return res.json({ data: existing });
    }
    const doc = await UpgradeRequest.create({
      companyId: req.companyId,
      userId: req.user.userId,
      plan,
      note: req.body.note ? String(req.body.note).slice(0, 300) : undefined,
    });
    res.status(201).json({ data: doc });
  } catch (err) {
    next(err);
  }
});

const mine = (req) => ({
  companyId: req.companyId,
  $or: [{ userId: null }, { userId: req.user.userId }],
});

// GET /api/v1/settings/notifications?before=<ISO>
router.get('/notifications', async (req, res, next) => {
  try {
    const filter = mine(req);
    if (req.query.before) {
      const d = new Date(String(req.query.before));
      if (!Number.isNaN(d.getTime())) filter.createdAt = { $lt: d };
    }
    const items = await Notification.find(filter).sort({ createdAt: -1 }).limit(30).lean();
    const uid = String(req.user.userId);
    const unread = await Notification.countDocuments({ ...mine(req), readBy: { $ne: req.user.userId } });
    res.json({
      data: items.map(({ readBy, ...n }) => ({ ...n, isRead: (readBy || []).some((r) => String(r) === uid) })),
      unread,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/settings/notifications/read { ids?: [] } — no ids = mark all read.
router.post('/notifications/read', async (req, res, next) => {
  try {
    const filter = mine(req);
    if (Array.isArray(req.body.ids)) {
      filter._id = { $in: req.body.ids.filter((id) => /^[0-9a-f]{24}$/i.test(String(id))) };
    }
    await Notification.updateMany(filter, { $addToSet: { readBy: req.user.userId } });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
