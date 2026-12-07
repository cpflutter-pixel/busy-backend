const mongoose = require('mongoose');

const userRightsSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, unique: true },
    rights: {
      type: Map,
      of: Boolean,
      default: {
        salesListing: true,
        purchaseListing: true,
        salesOrder: true,
        salesReturn: true,
        receiptPayment: true,
        masterApproval: false,
        gstReports: true,
      },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('UserRights', userRightsSchema);
