const mongoose = require('mongoose');

/** "Request upgrade" from the app; the admin approves it in the console. */
const upgradeRequestSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    plan: { type: String, enum: ['lite', 'pro'], required: true },
    note: { type: String, maxlength: 300 },
    status: { type: String, enum: ['open', 'approved', 'rejected'], default: 'open', index: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('UpgradeRequest', upgradeRequestSchema);
