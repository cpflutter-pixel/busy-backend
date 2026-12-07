const mongoose = require('mongoose');

const voucherLineItemSchema = new mongoose.Schema(
  {
    itemName: { type: String, required: true },
    qty: { type: Number, required: true },
    unit: { type: String, default: 'Pcs' },
    rate: { type: Number, required: true },
    taxPercent: { type: Number, default: 18 },
  },
  { _id: false }
);

const voucherSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    voucherType: {
      type: String,
      required: true,
      enum: [
        'sale',
        'purchase',
        'salesReturn',
        'salesOrder',
        'payment',
        'receipt',
        'stockTransfer',
        'stockTransferJournal',
      ],
    },
    voucherNumber: { type: String, required: true },
    partyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Party' },
    partyName: { type: String, required: true },
    date: { type: String, required: true },
    totalAmount: { type: Number, required: true, default: 0 },
    taxAmount: { type: Number, default: 0 },
    syncStatus: {
      type: String,
      enum: ['unsynced', 'synced'],
      default: 'unsynced',
    },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'cancelled'],
      default: 'pending',
    },
    items: { type: [voucherLineItemSchema], default: [] },
    notes: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Voucher', voucherSchema);
