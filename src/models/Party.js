const mongoose = require('mongoose');

const partySchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    groupName: { type: String, required: true, default: 'Sundry Debtors' },
    gstin: { type: String, trim: true },
    phone: { type: String, trim: true },
    // Opening balance entered by the user (+ = Dr / receivable, - = Cr / payable).
    openingBalance: { type: Number, default: 0 },
    // Opening + all posted vouchers. Changed only by the posting service.
    closingBalance: { type: Number, default: 0 },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'approved',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Party', partySchema);
