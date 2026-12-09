const mongoose = require('mongoose');

/** Voucher number counter per company + financial year + voucher type. */
const voucherSeriesSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
  financialYearId: { type: mongoose.Schema.Types.ObjectId, ref: 'FinancialYear', required: true },
  voucherType: { type: String, required: true },
  // Last number issued; the next voucher gets lastNo + 1.
  lastNo: { type: Number, default: 0 },
});

voucherSeriesSchema.index({ companyId: 1, financialYearId: 1, voucherType: 1 }, { unique: true });

module.exports = mongoose.model('VoucherSeries', voucherSeriesSchema);
