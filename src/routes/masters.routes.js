const express = require('express');

const Item = require('../models/Item');
const Party = require('../models/Party');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');
const { requireCompanyAccess, requireValidIdParam, pick } = require('../middleware/companyAccess');
const { isReferenced } = require('../services/voucher.service');

const router = express.Router();
router.use(requireAuth);

const PARTY_FIELDS = ['name', 'groupName', 'gstin', 'phone'];
const ITEM_FIELDS = ['name', 'groupName', 'unit', 'hsnCode', 'barcode', 'salePrice'];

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

function approvalFrom(body) {
  return APPROVAL_VALUES.includes(body.approvalStatus) ? body.approvalStatus : undefined;
}

function crud(path, Model, fields, label) {
  router.get(`/${path}`, requireCompanyAccess, async (req, res, next) => {
    try {
      const filter = { companyId: req.companyId };
      if (req.query.status) filter.approvalStatus = String(req.query.status);
      if (req.query.barcode) filter.barcode = String(req.query.barcode);
      if (req.query.search) filter.name = { $regex: escapeRegex(req.query.search), $options: 'i' };
      const data = await Model.find(filter).sort({ name: 1 }).lean();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  });

  router.post(`/${path}`, requireCompanyAccess, async (req, res, next) => {
    try {
      const cfg = OPENING[Model.modelName];
      const opening = readOpening(req.body, cfg) || 0;
      const doc = await Model.create({
        ...pick(req.body, fields),
        [cfg.opening]: opening,
        [cfg.running]: opening,
        approvalStatus: approvalFrom(req.body),
        companyId: req.companyId,
      });
      res.status(201).json({ data: doc });
    } catch (err) {
      next(err);
    }
  });

  router.put(`/${path}/:id`, requireValidIdParam, requireCompanyAccess, async (req, res, next) => {
    try {
      const cfg = OPENING[Model.modelName];
      const current = await Model.findOne({ _id: req.params.id, companyId: req.companyId });
      if (!current) throw new ApiError(404, `${label} not found`, 'NOT_FOUND');

      const update = { $set: pick(req.body, fields) };
      const approval = approvalFrom(req.body);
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

  router.delete(`/${path}/:id`, requireValidIdParam, requireCompanyAccess, async (req, res, next) => {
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

  router.patch(`/${path}/:id/approval`, requireValidIdParam, requireCompanyAccess, async (req, res, next) => {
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
      res.json({ data: doc });
    } catch (err) {
      next(err);
    }
  });
}

crud('parties', Party, PARTY_FIELDS, 'Party');
crud('items', Item, ITEM_FIELDS, 'Item');

module.exports = router;
