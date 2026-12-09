const mongoose = require('mongoose');

/** Single document with app-wide switches, edited from the Admin Console. */
const appConfigSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'main', unique: true },
    minSupportedVersion: { type: String, default: '1.0.0' },
    latestVersion: { type: String, default: '1.0.0' },
    updateUrl: { type: String, default: '' },
    maintenanceMode: { type: Boolean, default: false },
    maintenanceMessage: { type: String, default: 'We are updating FinBook. Please try again in a few minutes.' },
    supportContact: { type: String, default: '' },
  },
  { timestamps: true }
);

appConfigSchema.statics.get = async function get() {
  return this.findOneAndUpdate(
    { key: 'main' },
    { $setOnInsert: { key: 'main' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
};

module.exports = mongoose.model('AppConfig', appConfigSchema);
