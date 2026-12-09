const mongoose = require('mongoose');

/**
 * Per-company lookup lists: account groups, item groups and units.
 * `isSystem` rows are the seeded defaults and cannot be renamed or deleted.
 */
const KINDS = ['accountGroup', 'itemGroup', 'unit'];

const lookupSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    kind: { type: String, enum: KINDS, required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    key: { type: String, required: true }, // lower-cased name, for uniqueness
    isSystem: { type: Boolean, default: false },
  },
  { timestamps: true }
);

lookupSchema.index({ companyId: 1, kind: 1, key: 1 }, { unique: true });
lookupSchema.pre('validate', function setKey(next) {
  if (this.name) this.key = this.name.trim().toLowerCase();
  next();
});
lookupSchema.statics.KINDS = KINDS;

module.exports = mongoose.model('MasterLookup', lookupSchema);
