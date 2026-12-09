const mongoose = require('mongoose');

const itemSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    groupName: { type: String, required: true, default: 'General' },
    unit: { type: String, required: true, default: 'Pcs' },
    hsnCode: { type: String, trim: true },
    barcode: { type: String, trim: true, index: true },
    salePrice: { type: Number, default: 0 },
    openingStock: { type: Number, default: 0 },
    // Opening + all posted vouchers. Changed only by the posting service.
    stockQty: { type: Number, default: 0 },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'approved',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Item', itemSchema);
