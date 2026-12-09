const crypto = require('crypto');
const express = require('express');
const { ensureDefaults } = require('../services/masterDefaults');
const mongoose = require('mongoose');

const Company = require('../models/Company');
const FinancialYear = require('../models/FinancialYear');
const Item = require('../models/Item');
const Party = require('../models/Party');
const User = require('../models/User');
const Voucher = require('../models/Voucher');
const { ApiError } = require('../middleware/errorHandler');
const { pick } = require('../middleware/companyAccess');
const { buildFinancialYear, fyStartYearFor } = require('../utils/financialYear');
const { setApproval } = require('../services/voucher.service');
const AppConfig = require('../models/AppConfig');
const UpgradeRequest = require('../models/UpgradeRequest');
const { PLANS, RIGHT_KEYS, DEFAULT_USER_RIGHTS, planOf } = require('../config/access');
const { notify } = require('../services/notify.service');

/** Keeps only known right keys with boolean values. */
function cleanRights(raw) {
  const out = {};
  for (const k of RIGHT_KEYS) {
    if (raw && typeof raw[k] === 'boolean') out[k] = raw[k];
  }
  return out;
}

/** Owner + members must fit the plan's user limit. */
function assertSeat(company) {
  const plan = planOf(company);
  const others = company.members.filter((m) => String(m.userId) !== String(company.ownerId)).length;
  if (others + 1 > plan.maxUsers) {
    throw new ApiError(
      409,
      `The ${plan.label} plan allows ${plan.maxUsers} users. Upgrade the plan to add more.`,
      'PLAN_LIMIT'
    );
  }
}

const router = express.Router();

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[6-9]\d{9}$/;

function requireAdmin(req, res, next) {
  const expected = Buffer.from(String(process.env.ADMIN_KEY || ''));
  const provided = Buffer.from(String(req.headers['x-admin-key'] || ''));
  const ok =
    expected.length > 0 &&
    expected.length === provided.length &&
    crypto.timingSafeEqual(expected, provided);
  if (!ok) {
    return res.status(401).json({
      success: false,
      code: 'ADMIN_AUTH_ERROR',
      message: 'Invalid admin key.',
    });
  }
  return next();
}

router.use(requireAdmin);

function validId(id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, 'Invalid id.', 'VALIDATION_ERROR');
  return id;
}

function normalizeIdentifier(raw) {
  const identifier = String(raw || '').trim().toLowerCase();
  if (!EMAIL_RE.test(identifier) && !PHONE_RE.test(identifier)) {
    throw new ApiError(400, 'Enter a valid email or 10-digit mobile number.', 'VALIDATION_ERROR');
  }
  return identifier;
}

async function findOrCreateUser(identifier) {
  return User.findOneAndUpdate(
    { identifier },
    { $setOnInsert: { identifier } },
    { upsert: true, new: true }
  );
}

function cleanCompanyBody(body) {
  const data = pick(body, ['name', 'gstin', 'address', 'syncMode']);
  if (data.name !== undefined) {
    data.name = String(data.name).trim();
    if (!data.name) throw new ApiError(400, 'Company name is required.', 'VALIDATION_ERROR');
  }
  if (data.gstin !== undefined) {
    data.gstin = String(data.gstin).trim().toUpperCase();
    if (data.gstin && !GSTIN_RE.test(data.gstin)) {
      throw new ApiError(400, 'Invalid GSTIN format.', 'VALIDATION_ERROR');
    }
    data.stateCode = data.gstin ? data.gstin.slice(0, 2) : undefined;
  }
  if (body.stateCode && !data.gstin) {
    const code = String(body.stateCode).trim().padStart(2, '0');
    const n = Number(code);
    if (!/^[0-9]{2}$/.test(code) || !((n >= 1 && n <= 38) || n === 97)) {
      throw new ApiError(400, 'State code must be a GST state code (01-38 or 97).', 'VALIDATION_ERROR');
    }
    data.stateCode = code;
  }
  return data;
}

// GET /api/v1/admin/overview
router.get('/overview', async (_req, res, next) => {
  try {
    const [
      usersCount,
      companiesCount,
      partiesCount,
      itemsCount,
      vouchersCount,
      pendingParties,
      pendingItems,
      pendingVouchers,
      salesAgg,
    ] = await Promise.all([
      User.countDocuments(),
      Company.countDocuments(),
      Party.countDocuments(),
      Item.countDocuments(),
      Voucher.countDocuments(),
      Party.countDocuments({ approvalStatus: 'pending' }),
      Item.countDocuments({ approvalStatus: 'pending' }),
      Voucher.countDocuments({ approvalStatus: 'pending' }),
      Voucher.aggregate([
        { $match: { voucherType: 'sale', approvalStatus: { $nin: ['cancelled', 'rejected'] } } },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } },
      ]),
    ]);

    res.json({
      usersCount,
      companiesCount,
      partiesCount,
      itemsCount,
      vouchersCount,
      pendingApprovals: pendingParties + pendingItems + pendingVouchers,
      totalSales: salesAgg[0]?.total || 0,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/users', async (_req, res, next) => {
  try {
    const data = await User.find()
      .select('identifier name createdAt')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

// ---------- Companies ----------

// GET /api/v1/admin/companies — with owner, members and financial years.
router.get('/companies', async (_req, res, next) => {
  try {
    const companies = await Company.find().sort({ createdAt: -1 }).limit(200).lean();
    const userIds = new Set();
    for (const c of companies) {
      userIds.add(String(c.ownerId));
      for (const m of c.members || []) userIds.add(String(m.userId));
    }
    const [users, years] = await Promise.all([
      User.find({ _id: { $in: [...userIds] } }).select('identifier name').lean(),
      FinancialYear.find({ companyId: { $in: companies.map((c) => c._id) } })
        .sort({ startDate: -1 })
        .lean(),
    ]);
    const userById = new Map(users.map((u) => [String(u._id), u]));

    res.json({
      data: companies.map((c) => ({
        ...c,
        owner: userById.get(String(c.ownerId)) || null,
        members: (c.members || []).map((m) => ({
          ...m,
          identifier: userById.get(String(m.userId))?.identifier || '(deleted user)',
        })),
        financialYears: years.filter((fy) => String(fy.companyId) === String(c._id)),
      })),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/admin/companies { name, gstin?, address?, ownerIdentifier, fyStartYear? }
router.post('/companies', async (req, res, next) => {
  try {
    const data = cleanCompanyBody(req.body);
    if (!data.name) throw new ApiError(400, 'Company name is required.', 'VALIDATION_ERROR');
    const owner = await findOrCreateUser(normalizeIdentifier(req.body.ownerIdentifier));

    const duplicate = await Company.exists({
      ownerId: owner._id,
      name: { $regex: `^${data.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
    });
    if (duplicate) {
      throw new ApiError(409, 'This user already has a company with that name.', 'CONFLICT');
    }

    const company = await Company.create({
      ...data,
      ownerId: owner._id,
      members: [{ userId: owner._id, role: 'owner' }],
    });
    const startYear = Number(req.body.fyStartYear) || fyStartYearFor();
    const fy = await FinancialYear.create({
      companyId: company._id,
      ...buildFinancialYear(startYear),
      isActive: true,
    });
    await ensureDefaults(company._id);

    res.status(201).json({ data: company, financialYears: [fy] });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/v1/admin/companies/:id { name?, gstin?, address?, syncMode? }
router.patch('/companies/:id', async (req, res, next) => {
  try {
    const company = await Company.findByIdAndUpdate(validId(req.params.id), cleanCompanyBody(req.body), {
      new: true,
      runValidators: true,
    });
    if (!company) throw new ApiError(404, 'Company not found', 'NOT_FOUND');
    res.json({ data: company });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/admin/companies/:id/members { identifier, role? }
router.post('/companies/:id/members', async (req, res, next) => {
  try {
    const company = await Company.findById(validId(req.params.id));
    if (!company) throw new ApiError(404, 'Company not found', 'NOT_FOUND');
    const user = await findOrCreateUser(normalizeIdentifier(req.body.identifier));
    const role = ['admin', 'user'].includes(req.body.role) ? req.body.role : 'user';

    const existing = company.members.find((m) => String(m.userId) === String(user._id));
    if (existing || String(company.ownerId) === String(user._id)) {
      throw new ApiError(409, 'User already has access to this company.', 'CONFLICT');
    }
    company.members.push({
      userId: user._id,
      role,
      rights: role === 'user' ? { ...DEFAULT_USER_RIGHTS, ...cleanRights(req.body.rights) } : undefined,
    });
    assertSeat(company);
    await company.save();
    res.status(201).json({ data: company });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/v1/admin/companies/:id/members/:userId
router.delete('/companies/:id/members/:userId', async (req, res, next) => {
  try {
    const company = await Company.findById(validId(req.params.id));
    if (!company) throw new ApiError(404, 'Company not found', 'NOT_FOUND');
    const userId = validId(req.params.userId);
    if (String(company.ownerId) === String(userId)) {
      throw new ApiError(400, 'The owner cannot be removed.', 'VALIDATION_ERROR');
    }
    company.members = company.members.filter((m) => String(m.userId) !== String(userId));
    await company.save();
    res.json({ data: company });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/v1/admin/companies/:id/members/:userId { role?, rights? }
router.patch('/companies/:id/members/:userId', async (req, res, next) => {
  try {
    const company = await Company.findById(validId(req.params.id));
    if (!company) throw new ApiError(404, 'Company not found', 'NOT_FOUND');
    const member = company.members.find((m) => String(m.userId) === String(validId(req.params.userId)));
    if (!member) throw new ApiError(404, 'Member not found', 'NOT_FOUND');
    if (req.body.role !== undefined) {
      if (!['admin', 'user'].includes(req.body.role)) {
        throw new ApiError(400, 'Role must be admin or user.', 'VALIDATION_ERROR');
      }
      member.role = req.body.role;
    }
    if (req.body.rights !== undefined) {
      const current = member.rights ? Object.fromEntries(member.rights) : { ...DEFAULT_USER_RIGHTS };
      member.rights = { ...current, ...cleanRights(req.body.rights) };
    }
    await company.save();
    res.json({ data: company });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/v1/admin/companies/:id/plan { plan, validUntil? (YYYY-MM-DD) }
router.patch('/companies/:id/plan', async (req, res, next) => {
  try {
    const company = await Company.findById(validId(req.params.id));
    if (!company) throw new ApiError(404, 'Company not found', 'NOT_FOUND');
    const name = String(req.body.plan || '');
    if (!PLANS[name]) throw new ApiError(400, 'Unknown plan.', 'VALIDATION_ERROR');
    let validUntil;
    if (name !== 'free') {
      validUntil = req.body.validUntil ? new Date(String(req.body.validUntil)) : new Date(Date.now() + 365 * 86400000);
      if (Number.isNaN(validUntil.getTime())) throw new ApiError(400, 'Invalid validUntil date.', 'VALIDATION_ERROR');
    }
    company.plan = { name, validUntil };
    await company.save();
    await notify(company._id, {
      title: 'Plan updated',
      body: `Your plan is now ${PLANS[name].label}${validUntil ? ` until ${validUntil.toISOString().slice(0, 10)}` : ''}.`,
      route: 'plan',
    });
    res.json({ data: company });
  } catch (err) {
    next(err);
  }
});

// GET /api/v1/admin/upgrade-requests
router.get('/upgrade-requests', async (_req, res, next) => {
  try {
    const rows = await UpgradeRequest.find().sort({ status: 1, createdAt: -1 }).limit(200).lean();
    const [companies, users] = await Promise.all([
      Company.find({ _id: { $in: rows.map((r) => r.companyId) } }).select('name plan').lean(),
      User.find({ _id: { $in: rows.map((r) => r.userId) } }).select('identifier').lean(),
    ]);
    const cById = new Map(companies.map((c) => [String(c._id), c]));
    const uById = new Map(users.map((u) => [String(u._id), u]));
    res.json({
      data: rows.map((r) => ({
        ...r,
        companyName: cById.get(String(r.companyId))?.name || '(deleted)',
        currentPlan: cById.get(String(r.companyId))?.plan?.name || 'free',
        requestedBy: uById.get(String(r.userId))?.identifier || '(deleted)',
      })),
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/v1/admin/upgrade-requests/:id { status: approved|rejected, validUntil? }
router.patch('/upgrade-requests/:id', async (req, res, next) => {
  try {
    const reqDoc = await UpgradeRequest.findById(validId(req.params.id));
    if (!reqDoc) throw new ApiError(404, 'Request not found', 'NOT_FOUND');
    const status = req.body.status;
    if (!['approved', 'rejected'].includes(status)) {
      throw new ApiError(400, 'Status must be approved or rejected.', 'VALIDATION_ERROR');
    }
    reqDoc.status = status;
    await reqDoc.save();
    if (status === 'approved') {
      const validUntil = req.body.validUntil
        ? new Date(String(req.body.validUntil))
        : new Date(Date.now() + 365 * 86400000);
      await Company.updateOne({ _id: reqDoc.companyId }, { plan: { name: reqDoc.plan, validUntil } });
    }
    await notify(reqDoc.companyId, {
      userId: reqDoc.userId,
      title: status === 'approved' ? 'Upgrade approved' : 'Upgrade request declined',
      body:
        status === 'approved'
          ? `Your company is now on the ${PLANS[reqDoc.plan].label} plan.`
          : 'Your upgrade request was declined. Contact support for details.',
      route: 'plan',
    });
    res.json({ data: reqDoc });
  } catch (err) {
    next(err);
  }
});

// GET / PUT /api/v1/admin/app-config
router.get('/app-config', async (_req, res, next) => {
  try {
    res.json({ data: await AppConfig.get() });
  } catch (err) {
    next(err);
  }
});

const VERSION_RE = /^\d+\.\d+\.\d+$/;
router.put('/app-config', async (req, res, next) => {
  try {
    const update = pick(req.body, [
      'minSupportedVersion', 'latestVersion', 'updateUrl', 'maintenanceMode', 'maintenanceMessage', 'supportContact',
    ]);
    for (const k of ['minSupportedVersion', 'latestVersion']) {
      if (update[k] !== undefined && !VERSION_RE.test(String(update[k]))) {
        throw new ApiError(400, `${k} must look like 1.2.3`, 'VALIDATION_ERROR');
      }
    }
    if (update.maintenanceMode !== undefined) update.maintenanceMode = update.maintenanceMode === true;
    await AppConfig.get();
    const doc = await AppConfig.findOneAndUpdate({ key: 'main' }, { $set: update }, { new: true }).lean();
    res.json({ data: doc });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/admin/notifications { companyId?, title, body } — broadcast.
router.post('/notifications', async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    const body = String(req.body.body || '').trim();
    if (!title || !body) throw new ApiError(400, 'Title and message are required.', 'VALIDATION_ERROR');
    const ids = req.body.companyId
      ? [validId(req.body.companyId)]
      : (await Company.find().select('_id').lean()).map((c) => c._id);
    for (const id of ids) await notify(id, { title, body });
    res.status(201).json({ success: true, companies: ids.length });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/admin/companies/:id/financial-years { startYear, makeActive? }
router.post('/companies/:id/financial-years', async (req, res, next) => {
  try {
    const companyId = validId(req.params.id);
    if (!(await Company.exists({ _id: companyId }))) {
      throw new ApiError(404, 'Company not found', 'NOT_FOUND');
    }
    const startYear = Number(req.body.startYear);
    if (!Number.isInteger(startYear) || startYear < 2000 || startYear > 2100) {
      throw new ApiError(400, 'startYear must be a year like 2026.', 'VALIDATION_ERROR');
    }
    const fyData = buildFinancialYear(startYear);
    if (await FinancialYear.exists({ companyId, startDate: fyData.startDate })) {
      throw new ApiError(409, `${fyData.label} already exists.`, 'CONFLICT');
    }
    const makeActive = req.body.makeActive !== false;
    if (makeActive) await FinancialYear.updateMany({ companyId }, { isActive: false });
    const fy = await FinancialYear.create({ companyId, ...fyData, isActive: makeActive });
    res.status(201).json({ data: fy });
  } catch (err) {
    next(err);
  }
});

// ---------- Records & approvals ----------

for (const [path, Model] of [
  ['parties', Party],
  ['items', Item],
  ['vouchers', Voucher],
]) {
  router.get(`/${path}`, async (_req, res, next) => {
    try {
      const data = await Model.find().select('-postings').sort({ createdAt: -1 }).limit(200).lean();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  });
}

router.patch('/:entityType/:id/status', async (req, res, next) => {
  try {
    const { entityType } = req.params;
    const { approvalStatus, syncStatus } = req.body;
    const models = { parties: Party, items: Item, vouchers: Voucher };
    const Model = models[entityType];
    if (!Model) throw new ApiError(400, 'Invalid entityType', 'VALIDATION_ERROR');

    const update = {};
    if (['pending', 'approved', 'rejected'].includes(approvalStatus)) {
      update.approvalStatus = approvalStatus;
    }
    if (syncStatus === 'synced' && entityType === 'vouchers') update.syncStatus = syncStatus;
    if (!Object.keys(update).length) {
      throw new ApiError(400, 'Nothing to update.', 'VALIDATION_ERROR');
    }

    if (entityType === 'vouchers') {
      // Approve/reject must go through the posting engine (reject reverses stock/balances).
      const v = await Voucher.findById(validId(req.params.id)).select('companyId').lean();
      if (!v) throw new ApiError(404, 'Record not found', 'NOT_FOUND');
      let voucher = null;
      if (update.approvalStatus) {
        voucher = await setApproval(v.companyId, req.params.id, update.approvalStatus);
      }
      if (update.syncStatus) {
        voucher = await Voucher.findByIdAndUpdate(req.params.id, { syncStatus: 'synced' }, { new: true });
      }
      return res.json({ data: voucher });
    }

    const filter = { _id: validId(req.params.id) };
    const updated = await Model.findOneAndUpdate(filter, update, { new: true });
    if (!updated) throw new ApiError(404, 'Record not found (or cancelled)', 'NOT_FOUND');
    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
