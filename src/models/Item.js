const mongoose = require('mongoose');

const itemSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    groupName: { type: String, required: true, default: 'General' },
    unit: { type: String, required: true, default: 'Pcs' },
    hsnCode: { type: String, trim: true },
    barcode: { type: String, trim: true, index: true },
    salePrice: { type: Number, default: 0, min: 0 },
    purchasePrice: { type: Number, default: 0, min: 0 },
    mrp: { type: Number, default: 0, min: 0 },
    gstRate: { type: Number, enum: [0, 0.25, 3, 5, 12, 18, 28], default: 18 },
    reorderLevel: { type: Number, default: 0, min: 0 },
    openingRate: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
    openingStock: { type: Number, default: 0 },
    // Opening + all posted vouchers. Changed only by the posting service.
    stockQty: { type: Number, default: 0 },
    // Idempotency key from the app (offline-created record) so retried uploads never duplicate.
    clientId: { type: String },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'approved',
    },
  },
  { timestamps: true }
);

itemSchema.index(
  { companyId: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } }
);

module.exports = mongoose.model('Item', itemSchema);
