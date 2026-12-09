/**
 * Voucher posting engine: validation, server-side totals, numbering and the
 * balance / stock changes each voucher makes. Every change runs inside a
 * MongoDB transaction so a voucher and its effects are saved together.
 */
const mongoose = require('mongoose');

const FinancialYear = require('../models/FinancialYear');
const Company = require('../models/Company');
const Item = require('../models/Item');
const { computeInvoice } = require('./tax.service');
const Party = require('../models/Party');
const Voucher = require('../models/Voucher');
const VoucherSeries = require('../models/VoucherSeries');
const { ApiError } = require('../middleware/errorHandler');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const PREFIX = {
  sale: 'INV',
  purchase: 'PUR',
  salesReturn: 'SR',
  purchaseReturn: 'PR',
  salesOrder: 'SO',
  payment: 'PAY',
  receipt: 'REC',
  stockTransfer: 'ST',
  stockTransferJournal: 'STJ',
};

const INVENTORY_TYPES = new Set([
  'sale',
  'purchase',
  'salesReturn',
  'purchaseReturn',
  'salesOrder',
  'stockTransfer',
  'stockTransferJournal',
]);
const CASH_TYPES = new Set(['receipt', 'payment']);
const CASH_BANK_GROUPS = ['Cash-in-Hand', 'Bank Accounts'];

/** Party balance sign (+ = party owes us) and stock sign per voucher type. */
const RULES = {
  sale: { party: +1, stock: -1 },
  purchase: { party: -1, stock: +1 },
  salesReturn: { party: -1, stock: +1 },
  purchaseReturn: { party: +1, stock: -1 },
  receipt: { party: -1, account: +1 },
  payment: { party: +1, account: -1 },
  salesOrder: {},
  stockTransfer: {},
  stockTransferJournal: {},
};

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function bad(message) {
  return new ApiError(400, message, 'VALIDATION_ERROR');
}

/** Runs [fn] in a transaction; falls back to no transaction on a standalone
 *  local mongod (transactions need a replica set — Atlas always has one). */
async function inTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } catch (err) {
    if (err && (err.code === 20 || /replica set|Transaction numbers/i.test(err.message))) {
      return fn(undefined);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

async function findFinancialYear(companyId, date, session) {
  const fy = await FinancialYear.findOne({
    companyId,
    startDate: { $lte: date },
    endDate: { $gte: date },
  }).session(session || null);
  if (!fy) throw bad(`Date ${date} is outside this company's financial years.`);
  return fy;
}

/**
 * Validates the request body and builds the voucher fields with totals
 * computed on the server (client totals are ignored).
 */
async function buildVoucherData(companyId, body, session, { existingType, existing } = {}) {
  // An edit may keep masters that were deactivated after the voucher was made.
  const kept = new Set(
    existing
      ? [existing.partyId, existing.accountId, ...(existing.items || []).map((l) => l.itemId)]
          .filter(Boolean)
          .map(String)
      : []
  );
  const ensureActive = (doc, label) => {
    if (doc.isActive === false && !kept.has(String(doc._id))) {
      throw bad(`${label} "${doc.name}" is inactive.`);
    }
  };
  const voucherType = existingType || body.voucherType;
  if (!Voucher.TYPES.includes(voucherType)) throw bad('Invalid voucher type.');

  const date = String(body.date || '');
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) {
    throw bad('Date must be YYYY-MM-DD.');
  }
  const fy = await findFinancialYear(companyId, date, session);

  const data = {
    voucherType,
    date,
    financialYearId: fy._id,
    notes: body.notes ? String(body.notes).slice(0, 500) : undefined,
  };

  // Party (required for everything except stock transfers).
  const needsParty = !voucherType.startsWith('stockTransfer');
  let partyState;
  if (needsParty) {
    if (!mongoose.isValidObjectId(body.partyId)) throw bad('Please select a party.');
    const party = await Party.findOne({ _id: body.partyId, companyId }).session(session || null);
    if (!party) throw bad('Selected party was not found.');
    ensureActive(party, 'Party');
    data.partyId = party._id;
    data.partyName = party.name;
    partyState = party.stateCode || (party.gstin ? party.gstin.slice(0, 2) : undefined);
  } else {
    data.partyId = undefined;
    data.partyName = String(body.partyName || 'Stock Transfer').slice(0, 120);
  }

  if (INVENTORY_TYPES.has(voucherType)) {
    const lines = Array.isArray(body.items) ? body.items : [];
    if (!lines.length) throw bad('Add at least one item.');
    const ids = lines.map((l) => l.itemId);
    if (ids.some((id) => !mongoose.isValidObjectId(id))) {
      throw bad('Every line must use an item from the item master.');
    }
    const items = await Item.find({ _id: { $in: ids }, companyId }).session(session || null);
    const byId = new Map(items.map((i) => [String(i._id), i]));

    const checked = lines.map((l) => {
      const item = byId.get(String(l.itemId));
      if (!item) throw bad('An item in this voucher was not found.');
      ensureActive(item, 'Item');
      const qty = Number(l.qty);
      const rate = Number(l.rate);
      const taxPercent = Number(l.taxPercent ?? 0);
      const discountPercent = Number(l.discountPercent ?? 0);
      if (!(qty > 0)) throw bad(`Quantity for ${item.name} must be more than 0.`);
      if (!(rate >= 0)) throw bad(`Rate for ${item.name} cannot be negative.`);
      if (!(taxPercent >= 0 && taxPercent <= 28)) throw bad('GST % must be between 0 and 28.');
      if (!(discountPercent >= 0 && discountPercent <= 100)) throw bad('Discount % must be between 0 and 100.');
      return {
        itemId: item._id,
        itemName: item.name,
        unit: item.unit,
        hsnCode: item.hsnCode || undefined,
        qty,
        rate,
        taxPercent,
        discountPercent,
      };
    });

    const billDiscount = Number(body.billDiscount ?? 0);
    const otherCharges = Number(body.otherCharges ?? 0);
    if (!(billDiscount >= 0)) throw bad('Bill discount cannot be negative.');
    if (!(otherCharges >= 0)) throw bad('Other charges cannot be negative.');

    const company = await Company.findById(companyId).select('stateCode gstin').session(session || null).lean();
    const companyState = company?.stateCode || (company?.gstin ? company.gstin.slice(0, 2) : undefined);
    const inv = computeInvoice({
      lines: checked,
      companyStateCode: companyState,
      placeOfSupply: partyState,
      billDiscount,
      otherCharges,
      roundOff: body.roundOff !== false,
    });
    data.items = inv.lines.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      unit: l.unit,
      hsnCode: l.hsnCode,
      qty: l.qty,
      rate: l.rate,
      taxPercent: l.taxPercent,
      discountPercent: l.discountPercent,
      discountAmount: l.discountAmount,
      billDiscountShare: l.billDiscountShare,
      taxableAmount: l.taxableAmount,
      cgst: l.cgst,
      sgst: l.sgst,
      igst: l.igst,
      taxAmount: l.taxAmount,
      lineTotal: l.lineTotal,
    }));
    Object.assign(data, {
      placeOfSupply: inv.placeOfSupply,
      isInterState: inv.isInterState,
      subTotal: inv.subTotal,
      cgst: inv.cgst,
      sgst: inv.sgst,
      igst: inv.igst,
      billDiscount: inv.billDiscount,
      otherCharges: inv.otherCharges,
      roundOff: inv.roundOff,
      taxAmount: inv.taxAmount,
      totalAmount: inv.totalAmount,
    });
  } else {
    const amount = round2(body.totalAmount);
    if (!(amount > 0)) throw bad('Amount must be more than 0.');
    data.items = [];
    Object.assign(data, {
      taxAmount: 0, subTotal: 0, cgst: 0, sgst: 0, igst: 0,
      billDiscount: 0, otherCharges: 0, roundOff: 0, isInterState: false,
      placeOfSupply: undefined, totalAmount: amount,
    });
  }

  if (CASH_TYPES.has(voucherType)) {
    if (body.accountId) {
      if (!mongoose.isValidObjectId(body.accountId)) throw bad('Invalid cash/bank account.');
      const account = await Party.findOne({
        _id: body.accountId,
        companyId,
        groupName: { $in: CASH_BANK_GROUPS },
      }).session(session || null);
      if (!account) throw bad('Cash/Bank account was not found.');
      ensureActive(account, 'Account');
      if (String(account._id) === String(data.partyId)) {
        throw bad('Party and cash/bank account must be different.');
      }
      data.accountId = account._id;
      data.accountName = account.name;
    } else {
      data.accountId = undefined;
      data.accountName = undefined;
    }
  }

  return data;
}

function computePostings(v) {
  const rule = RULES[v.voucherType] || {};
  const postings = [];
  if (rule.party && v.partyId) {
    postings.push({ model: 'Party', refId: v.partyId, field: 'closingBalance', delta: rule.party * v.totalAmount });
  }
  if (rule.account && v.accountId) {
    postings.push({ model: 'Party', refId: v.accountId, field: 'closingBalance', delta: rule.account * v.totalAmount });
  }
  if (rule.stock) {
    for (const line of v.items || []) {
      if (line.itemId) {
        postings.push({ model: 'Item', refId: line.itemId, field: 'stockQty', delta: rule.stock * line.qty });
      }
    }
  }
  return postings;
}

async function applyPostings(postings, sign, session) {
  for (const p of postings) {
    const Model = p.model === 'Party' ? Party : Item;
    await Model.updateOne(
      { _id: p.refId },
      { $inc: { [p.field]: round2(sign * p.delta) } },
      { session }
    );
  }
}

/** Posts the voucher's effects (if not already posted). Mutates the doc. */
async function post(voucher, session) {
  if (voucher.isPosted) return;
  const postings = computePostings(voucher);
  await applyPostings(postings, +1, session);
  voucher.postings = postings;
  voucher.isPosted = true;
}

/** Reverses exactly what was posted earlier. Mutates the doc. */
async function unpost(voucher, session) {
  if (!voucher.isPosted) return;
  await applyPostings(voucher.postings || [], -1, session);
  voucher.postings = [];
  voucher.isPosted = false;
}

async function nextNumber(companyId, financialYearId, fyLabel, voucherType, session) {
  const series = await VoucherSeries.findOneAndUpdate(
    { companyId, financialYearId, voucherType },
    { $inc: { lastNo: 1 } },
    { upsert: true, new: true, session }
  );
  const seriesNo = series.lastNo;
  const fyShort = String(fyLabel || '').replace(/^FY\s*/i, '').replace(/^20(\d{2})-/, '$1-');
  return {
    seriesNo,
    voucherNumber: `${PREFIX[voucherType] || 'VCH'}/${fyShort}/${String(seriesNo).padStart(4, '0')}`,
  };
}

async function createVoucher(companyId, body, extra = {}) {
  return inTransaction(async (session) => {
    const clientId = body.clientId ? String(body.clientId).slice(0, 80) : undefined;
    if (clientId) {
      const dup = await Voucher.findOne({ companyId, clientId }).session(session || null);
      if (dup) return { voucher: dup, duplicate: true };
    }

    const data = await buildVoucherData(companyId, body, session);
    const fy = await FinancialYear.findById(data.financialYearId).session(session || null);
    const numbering = await nextNumber(companyId, fy._id, fy.label, data.voucherType, session);

    const voucher = new Voucher({
      ...data,
      ...numbering,
      ...extra,
      companyId,
      clientId,
      syncStatus: 'synced',
      approvalStatus: 'pending',
    });
    await post(voucher, session);
    await voucher.save({ session });
    return { voucher, duplicate: false };
  });
}

async function updateVoucher(companyId, id, body) {
  return inTransaction(async (session) => {
    const voucher = await Voucher.findOne({ _id: id, companyId }).session(session || null);
    if (!voucher) throw new ApiError(404, 'Voucher not found', 'NOT_FOUND');
    if (voucher.approvalStatus === 'cancelled') {
      throw new ApiError(409, 'Cancelled vouchers cannot be edited.', 'CONFLICT');
    }
    if (voucher.convertedToId) {
      throw new ApiError(409, 'This order is already converted and cannot be edited.', 'CONFLICT');
    }

    const data = await buildVoucherData(companyId, body, session, { existingType: voucher.voucherType, existing: voucher });
    if (String(data.financialYearId) !== String(voucher.financialYearId || data.financialYearId)) {
      throw bad('Date cannot be moved to a different financial year.');
    }

    const wasPosted = voucher.isPosted;
    await unpost(voucher, session);
    voucher.set(data);
    if (wasPosted || voucher.approvalStatus !== 'rejected') await post(voucher, session);
    await voucher.save({ session });
    return voucher;
  });
}

async function cancelVoucher(companyId, id, reason) {
  return inTransaction(async (session) => {
    const voucher = await Voucher.findOne({ _id: id, companyId }).session(session || null);
    if (!voucher) throw new ApiError(404, 'Voucher not found', 'NOT_FOUND');
    if (voucher.approvalStatus === 'cancelled') {
      throw new ApiError(409, 'Voucher is already cancelled.', 'CONFLICT');
    }
    if (voucher.convertedToId) {
      throw new ApiError(409, 'Cancel the converted sale first.', 'CONFLICT');
    }
    await unpost(voucher, session);
    voucher.approvalStatus = 'cancelled';
    voucher.notes = String(reason || 'Cancelled').slice(0, 500);
    await voucher.save({ session });
    if (voucher.convertedFromId) {
      // Free the source order so it can be converted again.
      await Voucher.updateOne({ _id: voucher.convertedFromId }, { $unset: { convertedToId: 1 } }, { session });
    }
    return voucher;
  });
}

async function setApproval(companyId, id, status) {
  return inTransaction(async (session) => {
    const voucher = await Voucher.findOne({ _id: id, companyId }).session(session || null);
    if (!voucher) throw new ApiError(404, 'Voucher not found', 'NOT_FOUND');
    if (voucher.approvalStatus === 'cancelled') {
      throw new ApiError(409, 'Cancelled vouchers cannot be approved or rejected.', 'CONFLICT');
    }
    if (status === 'rejected') await unpost(voucher, session);
    else await post(voucher, session);
    voucher.approvalStatus = status;
    await voucher.save({ session });
    return voucher;
  });
}

async function convertOrder(companyId, id, body) {
  const source = await Voucher.findOne({ _id: id, companyId }).lean();
  if (!source) throw new ApiError(404, 'Source voucher not found', 'NOT_FOUND');
  if (source.voucherType !== 'salesOrder') throw bad('Only sales orders can be converted.');
  if (source.approvalStatus === 'cancelled' || source.approvalStatus === 'rejected') {
    throw new ApiError(409, 'Cancelled or rejected orders cannot be converted.', 'CONFLICT');
  }
  if (source.convertedToId) {
    throw new ApiError(409, 'This order is already converted to a sale.', 'CONFLICT');
  }

  const today = new Date().toISOString().slice(0, 10);
  const { voucher } = await createVoucher(
    companyId,
    {
      voucherType: 'sale',
      date: body && DATE_RE.test(body.date || '') ? body.date : today,
      partyId: source.partyId,
      // Same lines, discounts and charges as the order, so the totals match.
      items: source.items.map((l) => ({
        itemId: l.itemId,
        qty: l.qty,
        rate: l.rate,
        taxPercent: l.taxPercent,
        discountPercent: l.discountPercent || 0,
      })),
      billDiscount: source.billDiscount || 0,
      otherCharges: source.otherCharges || 0,
      notes: `Converted from ${source.voucherNumber}`,
    },
    { convertedFromId: source._id }
  );
  const updated = await Voucher.updateOne(
    { _id: source._id, convertedToId: { $exists: false } },
    { convertedToId: voucher._id }
  );
  if (!updated.modifiedCount) {
    // Lost a race with another convert: undo this sale.
    await cancelVoucher(companyId, voucher._id, 'Duplicate conversion');
    throw new ApiError(409, 'This order is already converted to a sale.', 'CONFLICT');
  }
  return voucher;
}

/** True when any voucher uses this party / account / item. */
async function isReferenced(companyId, { partyId, itemId }) {
  if (partyId) {
    return Boolean(
      await Voucher.exists({ companyId, $or: [{ partyId }, { accountId: partyId }] })
    );
  }
  return Boolean(await Voucher.exists({ companyId, 'items.itemId': itemId }));
}

module.exports = {
  createVoucher,
  updateVoucher,
  cancelVoucher,
  setApproval,
  convertOrder,
  isReferenced,
  computePostings,
  round2,
  inTransaction,
};
