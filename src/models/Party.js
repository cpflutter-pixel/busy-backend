const mongoose = require('mongoose');

const partySchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    groupName: { type: String, required: true, default: 'Sundry Debtors' },
    gstin: { type: String, trim: true },
    gstRegType: {
      type: String,
      enum: ['regular', 'composition', 'unregistered', 'consumer'],
      default: 'unregistered',
    },
    stateCode: { type: String, trim: true }, // 2-digit GST state code
    address: { type: String, trim: true, maxlength: 300 },
    city: { type: String, trim: true, maxlength: 60 },
    pincode: { type: String, trim: true },
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    creditLimit: { type: Number, default: 0, min: 0 },
    creditDays: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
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
