const mongoose = require('mongoose');

/** In-app notification. userId null = everyone in the company. */
const notificationSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    title: { type: String, required: true, maxlength: 120 },
    body: { type: String, required: true, maxlength: 500 },
    // Optional deep link for the app: { route: 'voucher' | 'party' | 'item' | 'plan', refId }
    route: { type: String },
    refId: { type: String },
    readBy: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  },
  { timestamps: true }
);
notificationSchema.index({ companyId: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
