const express = require('express');

const Item = require('../models/Item');
const Party = require('../models/Party');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();
router.use(requireAuth);

// Parties
router.get('/parties', async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.headers['x-company-id'];
    const filter = { companyId };
    if (req.query.status) filter.approvalStatus = req.query.status;
    if (req.query.search) {
      filter.name = { $regex: String(req.query.search), $options: 'i' };
    }
    const parties = await Party.find(filter).sort({ name: 1 }).lean();
    res.json({ data: parties });
  } catch (err) {
    next(err);
  }
});

router.post('/parties', async (req, res, next) => {
  try {
    const party = await Party.create(req.body);
    res.status(201).json({ data: party });
  } catch (err) {
    next(err);
  }
});

router.put('/parties/:id', async (req, res, next) => {
  try {
    const party = await Party.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!party) throw new ApiError(404, 'Party not found', 'NOT_FOUND');
    res.json({ data: party });
  } catch (err) {
    next(err);
  }
});

router.delete('/parties/:id', async (req, res, next) => {
  try {
    await Party.findByIdAndDelete(req.params.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// Items
router.get('/items', async (req, res, next) => {
  try {
    const companyId = req.query.companyId || req.headers['x-company-id'];
    const filter = { companyId };
    if (req.query.barcode) filter.barcode = String(req.query.barcode);
    if (req.query.search) {
      filter.name = { $regex: String(req.query.search), $options: 'i' };
    }
    const items = await Item.find(filter).sort({ name: 1 }).lean();
    res.json({ data: items });
  } catch (err) {
    next(err);
  }
});

router.post('/items', async (req, res, next) => {
  try {
    const item = await Item.create(req.body);
    res.status(201).json({ data: item });
  } catch (err) {
    next(err);
  }
});

router.put('/items/:id', async (req, res, next) => {
  try {
    const item = await Item.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!item) throw new ApiError(404, 'Item not found', 'NOT_FOUND');
    res.json({ data: item });
  } catch (err) {
    next(err);
  }
});

router.delete('/items/:id', async (req, res, next) => {
  try {
    await Item.findByIdAndDelete(req.params.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// Approvals
router.patch('/:entityType/:id/approval', async (req, res, next) => {
  try {
    const { entityType, id } = req.params;
    const { status } = req.body;
    const Model = entityType === 'parties' ? Party : Item;
    const updated = await Model.findByIdAndUpdate(
      id,
      { approvalStatus: status },
      { new: true }
    );
    if (!updated) throw new ApiError(404, 'Record not found', 'NOT_FOUND');
    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
