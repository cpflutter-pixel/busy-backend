const mongoose = require('mongoose');

const memberSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['owner', 'admin', 'user'], default: 'user' },
    // Only for role "user"; owner / admin always have every right.
    rights: { type: Map, of: Boolean, default: undefined },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const companySchema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    gstin: { type: String, trim: true, uppercase: true },
    stateCode: { type: String, trim: true },
    address: { type: String, trim: true },
    syncMode: { type: String, enum: ['cloud', 'agent'], default: 'cloud' },
    members: { type: [memberSchema], default: [] },
    plan: {
      name: { type: String, enum: ['free', 'lite', 'pro'], default: 'free' },
      validUntil: { type: Date },
    },
  },
  { timestamps: true }
);

companySchema.index({ 'members.userId': 1 });

/** Query filter matching companies the given user may access. */
companySchema.statics.accessFilter = function accessFilter(userId) {
  return { $or: [{ ownerId: userId }, { 'members.userId': userId }] };
};

module.exports = mongoose.model('Company', companySchema);
