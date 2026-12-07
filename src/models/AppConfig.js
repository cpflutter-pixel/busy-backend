const mongoose = require('mongoose');

const appConfigSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'global', unique: true },
    appName: { type: String, default: 'FinBook' },
    appVersion: { type: String, default: '1.0.0' },
    minSupportedVersion: { type: String, default: '1.0.0' },
    forceUpdate: { type: Boolean, default: false },
    maintenanceMode: { type: Boolean, default: false },
    maintenanceMessage: {
      type: String,
      default: 'Scheduled maintenance is in progress. Please try again shortly.',
    },
    supportEmail: { type: String, default: 'support@finbook.app' },
    supportPhone: { type: String, default: '+91 98765 43210' },
    aboutText: {
      type: String,
      default:
        'FinBook is a modern cloud & offline GST accounting, billing, and inventory management app.',
    },
    termsAndConditions: {
      type: String,
      default:
        '1. Your accounting data is stored securely in your company database.\n2. Keep your Admin Key and App Lock PIN confidential.\n3. Cloud sync requires an active internet connection.',
    },
    privacyPolicy: {
      type: String,
      default:
        'FinBook encrypts all API traffic over HTTPS and does not share your business ledger data with third parties.',
    },
    shareMessage: {
      type: String,
      default: 'Try FinBook Accounting & GST App for your business!',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AppConfig', appConfigSchema);
