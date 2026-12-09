const mongoose = require('mongoose');

const VOUCHER_TYPES = [
  'sale',
  'purchase',
  'salesReturn',
  'purchaseReturn',
  'salesOrder',
  'payment',
  'receipt',
  'stockTransfer',
  'stockTransferJournal',
];

const voucherLineItemSchema = new mongoose.Schema(
  {
    itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'Item' },
    itemName: { type: String, required: true },
    qty: { type: Number, required: true },
    unit: { type: String, default: 'Pcs' },
    rate: { type: Number, required: true },
    taxPercent: { type: Number, default: 0 },
    hsnCode: { type: String },
    discountPercent: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    billDiscountShare: { type: Number, default: 0 },
    taxableAmount: { type: Number, default: 0 },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    lineTotal: { type: Number, default: 0 },
  },
  { _id: false }
);

/** One balance/stock change made by this voucher, kept for exact reversal. */
const postingSchema = new mongoose.Schema(
  {
    model: { type: String, enum: ['Party', 'Item'], required: true },
    refId: { type: mongoose.Schema.Types.ObjectId, required: true },
    field: { type: String, enum: ['closingBalance', 'stockQty'], required: true },
    delta: { type: Number, required: true },
  },
  { _id: false }
);

const voucherSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    voucherType: { type: String, required: true, enum: VOUCHER_TYPES },
    voucherNumber: { type: String, required: true },
    seriesNo: { type: Number },
    financialYearId: { type: mongoose.Schema.Types.ObjectId, ref: 'FinancialYear' },
    partyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Party' },
    partyName: { type: String, required: true },
    // Cash / Bank account for receipts and payments.
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Party' },
    accountName: { type: String },
    date: { type: String, required: true },
    totalAmount: { type: Number, required: true, default: 0 },
    taxAmount: { type: Number, default: 0 },
    // GST breakdown (P4). Place of supply = party state, else company state.
    placeOfSupply: { type: String },
    isInterState: { type: Boolean, default: false },
    subTotal: { type: Number, default: 0 }, // taxable value
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    billDiscount: { type: Number, default: 0 },
    otherCharges: { type: Number, default: 0 },
    roundOff: { type: Number, default: 0 },
    syncStatus: { type: String, enum: ['unsynced', 'synced'], default: 'synced' },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'cancelled'],
      default: 'pending',
    },
    items: { type: [voucherLineItemSchema], default: [] },
    notes: { type: String },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // Idempotency key from the app so a retried upload never duplicates.
    clientId: { type: String },
    isPosted: { type: Boolean, default: false },
    postings: { type: [postingSchema], default: [] },
    convertedFromId: { type: mongoose.Schema.Types.ObjectId, ref: 'Voucher' },
    convertedToId: { type: mongoose.Schema.Types.ObjectId, ref: 'Voucher' },
  },
  { timestamps: true }
);

voucherSchema.index({ companyId: 1, date: -1 });
voucherSchema.index(
  { companyId: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } }
);
voucherSchema.index({ companyId: 1, partyId: 1 });
voucherSchema.index({ companyId: 1, 'items.itemId': 1 });

voucherSchema.statics.TYPES = VOUCHER_TYPES;

module.exports = mongoose.model('Voucher', voucherSchema);
