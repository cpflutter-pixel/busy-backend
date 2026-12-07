const mongoose = require('mongoose');

const companySchema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    gstin: { type: String, trim: true },
    stateCode: { type: String, trim: true },
    syncMode: { type: String, enum: ['cloud', 'agent'], default: 'cloud' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Company', companySchema);
