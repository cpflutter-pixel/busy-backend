const express = require('express');

const Item = require('../models/Item');
const Party = require('../models/Party');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');
const { requireCompanyAccess, requireValidIdParam, requireRight, pick } = require('../middleware/companyAccess');
const { notify } = require('../services/notify.service');
const canCreate = requireRight('masterCreate');
const { isReferenced } = require('../services/voucher.service');
const MasterLookup = require('../models/MasterLookup');
const { ensureDefaults, resolveLookup } = require('../services/masterDefaults');

const router = express.Router();
router.use(requireAuth);

const PARTY_FIELDS = [
  'name', 'groupName', 'gstin', 'gstRegType', 'stateCode', 'address', 'city',
  'pincode', 'phone', 'email', 'creditLimit', 'creditDays', 'isActive',
];
const ITEM_FIELDS = [
  'name', 'groupName', 'unit', 'hsnCode', 'barcode', 'salePrice', 'purchasePrice',
  'mrp', 'gstRate', 'reorderLevel', 'openingRate', 'isActive',
];

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const VALID_STATE_CODES = new Set([
  ...Array.from({ length: 38 }, (_, i) => String(i + 1).padStart(2, '0')),
  '97', // Other territory
]);
const bad = (msg) => new ApiError(400, msg, 'VALIDATION_ERROR');
const blank = (v) => v === undefined || v === null || String(v).trim() === '';

/**
 * Cleans and validates master fields in place. `isCreate` makes name required.
 * Group / unit names must exist in the company's lookup lists.
 */
async function normalize(modelName, companyId, data, isCreate, selfId = null) {
  if (isCreate || data.name !== undefined) {
    if (blank(data.name)) throw bad('Name is required.');
    data.name = String(data.name).trim();
    const Model = modelName === 'Party' ? Party : Item;
    const clash = await Model.exists({
      companyId,
      name: { $regex: `^${escapeRegex(data.name)}$`, $options: 'i' },
      ...(selfId ? { _id: { $ne: selfId } } : {}),
    });
    if (clash) throw new ApiError(409, `"${data.name}" already exists.`, 'DUPLICATE');
  }
  for (const k of ['gstin', 'stateCode', 'pincode', 'email', 'hsnCode', 'barcode', 'phone']) {
    if (data[k] !== undefined) data[k] = blank(data[k]) ? undefined : String(data[k]).trim();
  }
  for (const k of ['creditLimit', 'creditDays', 'salePrice', 'purchasePrice', 'mrp', 'reorderLevel', 'openingRate', 'gstRate']) {
    if (data[k] === undefined || data[k] === null || data[k] === '') continue;
    const n = Number(data[k]);
    if (!Number.isFinite(n) || n < 0) throw bad(`${k} must be a positive number.`);
    data[k] = n;
  }
  if (data.isActive !== undefined) data.isActive = data.isActive === true || data.isActive === 'true';

  if (modelName === 'Party') {
    if (data.gstin) {
      data.gstin = data.gstin.toUpperCase();
      if (!GSTIN_RE.test(data.gstin)) throw bad('GSTIN is not valid.');
      // GSTIN starts with the state code.
      data.stateCode = data.stateCode || data.gstin.slice(0, 2);
      if (data.stateCode !== data.gstin.slice(0, 2)) throw bad('State does not match GSTIN.');
      if (!data.gstRegType || data.gstRegType === 'unregistered' || data.gstRegType === 'consumer') {
        data.gstRegType = 'regular';
      }
    }
    if (data.stateCode && !VALID_STATE_CODES.has(data.stateCode)) throw bad('State code is not valid.');
    if (data.pincode && !/^[1-9][0-9]{5}$/.test(data.pincode)) throw bad('Pincode must be 6 digits.');
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw bad('Email is not valid.');
    if (data.phone && !/^[0-9+\-\s]{6,15}$/.test(data.phone)) throw bad('Phone is not valid.');
    if (data.creditDays !== undefined) data.creditDays = Math.floor(data.creditDays);
  } else {
    if (data.gstRate !== undefined && ![0, 0.25, 3, 5, 12, 18, 28].includes(data.gstRate)) {
      throw bad('GST rate must be 0, 0.25, 3, 5, 12, 18 or 28.');
    }
    if (data.hsnCode && !/^[0-9]{4,8}$/.test(data.hsnCode)) throw bad('HSN code must be 4 to 8 digits.');
  }

  await ensureDefaults(companyId);
  const checks = modelName === 'Party'
    ? [['groupName', 'accountGroup', 'Account group']]
    : [['groupName', 'itemGroup', 'Item group'], ['unit', 'unit', 'Unit']];
  for (const [field, kind, label] of checks) {
    if (data[field] === undefined && !isCreate) continue;
    const fallback = modelName === 'Party' ? 'Sundry Debtors' : field === 'unit' ? 'Pcs' : 'General';
    const resolved = await resolveLookup(companyId, kind, blank(data[field]) ? fallback : data[field]);
    if (!resolved) throw bad(`${label} "${data[field]}" does not exist. Create it first.`);
    data[field] = resolved;
  }
  return data;
}

/**
 * Running balance / stock may only change through vouchers. Users edit the
 * OPENING value; the running value moves by the same difference.
 * (Older app versions send closingBalance / stockQty on create — treated as opening.)
 */
const OPENING = {
  Party: { opening: 'openingBalance', running: 'closingBalance' },
  Item: { opening: 'openingStock', running: 'stockQty' },
};

function readOpening(body, cfg) {
  const raw = body[cfg.opening] ?? body[cfg.running];
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new ApiError(400, 'Opening value must be a number.', 'VALIDATION_ERROR');
  return Math.round(n * 1000) / 1000;
}
const APPROVAL_VALUES = ['pending', 'approved', 'rejected'];

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Only users who may approve masters can set the approval status directly. */
function approvalFrom(body, req) {
  if (!APPROVAL_VALUES.includes(body.approvalStatus)) return undefined;
  if (req && !req.membership?.rights?.masterApprove) {
    return body.approvalStatus === 'approved' ? 'pending' : body.approvalStatus;
  }
  return body.approvalStatus;
}

function crud(path, Model, fields, label) {
  router.get(`/${path}`, requireCompanyAccess, async (req, res, next) => {
    try {
      const filter = { companyId: req.companyId };
      if (req.query.status) filter.approvalStatus = String(req.query.status);
      if (req.query.barcode) filter.barcode = String(req.query.barcode);
      if (req.query.search) filter.name = { $regex: escapeRegex(req.query.search), $options: 'i' };
      if (req.query.group) filter.groupName = String(req.query.group);
      if (req.query.active === 'true') filter.isActive = { $ne: false };
      if (req.query.active === 'false') filter.isActive = false;
      const data = await Model.find(filter).sort({ name: 1 }).lean();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  });

  router.post(`/${path}`, requireCompanyAccess, canCreate, async (req, res, next) => {
    try {
      // Retried upload of an offline record → return the one already created.
      const clientId = typeof req.body.clientId === 'string' && req.body.clientId.trim()
        ? req.body.clientId.trim().slice(0, 64)
        : undefined;
      if (clientId) {
        const already = await Model.findOne({ companyId: req.companyId, clientId });
        if (already) return res.status(200).json({ data: already });
      }
      const cfg = OPENING[Model.modelName];
      const opening = readOpening(req.body, cfg) || 0;
      const data = await normalize(Model.modelName, req.companyId, pick(req.body, fields), true);
      const doc = await Model.create({
        ...data,
        [cfg.opening]: opening,
        [cfg.running]: opening,
        approvalStatus: approvalFrom(req.body, req),
        createdBy: req.user.userId,
        companyId: req.companyId,
        clientId,
      });
      res.status(201).json({ data: doc });
    } catch (err) {
      next(err);
    }
  });

  router.put(`/${path}/:id`, requireValidIdParam, requireCompanyAccess, canCreate, async (req, res, next) => {
    try {
      const cfg = OPENING[Model.modelName];
      const current = await Model.findOne({ _id: req.params.id, companyId: req.companyId });
      if (!current) throw new ApiError(404, `${label} not found`, 'NOT_FOUND');

      const update = {
        $set: await normalize(Model.modelName, req.companyId, pick(req.body, fields), false, req.params.id),
      };
      const approval = approvalFrom(req.body, req);
      if (approval) update.$set.approvalStatus = approval;
      const opening = req.body[cfg.opening] !== undefined ? readOpening(req.body, cfg) : undefined;
      if (opening !== undefined) {
        // Records created before opening values existed: opening == running.
        const oldOpening = current[cfg.opening] ?? current[cfg.running] ?? 0;
        update.$set[cfg.opening] = opening;
        update.$inc = { [cfg.running]: opening - oldOpening };
      }
      const doc = await Model.findOneAndUpdate(
        { _id: req.params.id, companyId: req.companyId },
        update,
        { new: true, runValidators: true }
      );
      res.json({ data: doc });
    } catch (err) {
      next(err);
    }
  });

  router.delete(`/${path}/:id`, requireValidIdParam, requireCompanyAccess, canCreate, async (req, res, next) => {
    try {
      const exists = await Model.exists({ _id: req.params.id, companyId: req.companyId });
      if (!exists) throw new ApiError(404, `${label} not found`, 'NOT_FOUND');
      const key = Model.modelName === 'Party' ? 'partyId' : 'itemId';
      if (await isReferenced(req.companyId, { [key]: req.params.id })) {
        throw new ApiError(
          409,
          `${label} is used in vouchers and cannot be deleted.`,
          'IN_USE'
        );
      }
      await Model.deleteOne({ _id: req.params.id, companyId: req.companyId });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.patch(`/${path}/:id/approval`, requireValidIdParam, requireCompanyAccess, requireRight('masterApprove'), async (req, res, next) => {
    try {
      const status = req.body.status;
      if (!APPROVAL_VALUES.includes(status)) {
        throw new ApiError(400, 'Invalid approval status.', 'VALIDATION_ERROR');
      }
      const doc = await Model.findOneAndUpdate(
        { _id: req.params.id, companyId: req.companyId },
        { approvalStatus: status },
        { new: true }
      );
      if (!doc) throw new ApiError(404, `${label} not found`, 'NOT_FOUND');
      if (doc.createdBy && String(doc.createdBy) !== String(req.user.userId) && status !== 'pending') {
        await notify(req.companyId, {
          userId: doc.createdBy,
          title: `${label} ${status}`,
          body: `${doc.name} was ${status}.`,
          route: Model.modelName === 'Party' ? 'party' : 'item',
          refId: String(doc._id),
        });
      }
      res.json({ data: doc });
    } catch (err) {
      next(err);
    }
  });
}

// ---- Groups & units -------------------------------------------------------

const LOOKUP_PATHS = { 'account-groups': 'accountGroup', 'item-groups': 'itemGroup', units: 'unit' };
// Where each lookup kind is used, for rename / delete.
const LOOKUP_USAGE = {
  accountGroup: [[Party, 'groupName']],
  itemGroup: [[Item, 'groupName']],
  unit: [[Item, 'unit']],
};

function cleanLookupName(raw) {
  const name = blank(raw) ? '' : String(raw).trim();
  if (!name) throw bad('Name is required.');
  if (name.length > 60) throw bad('Name is too long.');
  return name;
}

for (const [path, kind] of Object.entries(LOOKUP_PATHS)) {
  router.get(`/${path}`, requireCompanyAccess, async (req, res, next) => {
    try {
      await ensureDefaults(req.companyId);
      const data = await MasterLookup.find({ companyId: req.companyId, kind })
        .sort({ isSystem: -1, name: 1 })
        .lean();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  });

  router.post(`/${path}`, requireCompanyAccess, canCreate, async (req, res, next) => {
    try {
      const doc = await MasterLookup.create({
        companyId: req.companyId,
        kind,
        name: cleanLookupName(req.body.name),
      });
      res.status(201).json({ data: doc });
    } catch (err) {
      if (err && err.code === 11000) return next(new ApiError(409, 'This name already exists.', 'DUPLICATE'));
      next(err);
    }
  });

  router.put(`/${path}/:id`, requireValidIdParam, requireCompanyAccess, canCreate, async (req, res, next) => {
    try {
      const row = await MasterLookup.findOne({ _id: req.params.id, companyId: req.companyId, kind });
      if (!row) throw new ApiError(404, 'Not found', 'NOT_FOUND');
      if (row.isSystem) throw new ApiError(409, 'Default entries cannot be renamed.', 'SYSTEM_ENTRY');
      const name = cleanLookupName(req.body.name);
      const oldName = row.name;
      row.name = name;
      await row.save();
      // Keep masters pointing at the renamed entry.
      for (const [Model, field] of LOOKUP_USAGE[kind]) {
        await Model.updateMany({ companyId: req.companyId, [field]: oldName }, { $set: { [field]: name } });
      }
      res.json({ data: row });
    } catch (err) {
      if (err && err.code === 11000) return next(new ApiError(409, 'This name already exists.', 'DUPLICATE'));
      next(err);
    }
  });

  router.delete(`/${path}/:id`, requireValidIdParam, requireCompanyAccess, canCreate, async (req, res, next) => {
    try {
      const row = await MasterLookup.findOne({ _id: req.params.id, companyId: req.companyId, kind });
      if (!row) throw new ApiError(404, 'Not found', 'NOT_FOUND');
      if (row.isSystem) throw new ApiError(409, 'Default entries cannot be deleted.', 'SYSTEM_ENTRY');
      for (const [Model, field] of LOOKUP_USAGE[kind]) {
        if (await Model.exists({ companyId: req.companyId, [field]: row.name })) {
          throw new ApiError(409, `"${row.name}" is in use and cannot be deleted.`, 'IN_USE');
        }
      }
      await row.deleteOne();
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });
}

crud('parties', Party, PARTY_FIELDS, 'Party');
crud('items', Item, ITEM_FIELDS, 'Item');

module.exports = router;
