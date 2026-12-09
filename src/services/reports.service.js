/**
 * Report builders shared by the reports route. Each returns
 * `[{ id, primaryLabel, secondaryLabel, amountLabel, badge? }]`.
 * Only reports with real data are listed in SUPPORTED_REPORTS; the app
 * shows "coming soon" for the rest instead of unrelated data.
 */
const SUPPORTED_REPORTS = [
  'accountLedger',
  'trialBalance',
  'dayBook',
  'stockStatus',
  'gstFiling',
  'pendingSummary',
];

const inr = (n) => `₹${Math.round(Math.abs(Number(n) || 0)).toLocaleString('en-IN')}`;
const drCr = (n) => `${inr(n)} ${(Number(n) || 0) >= 0 ? 'Dr' : 'Cr'}`;

const TYPE_LABELS = {
  sale: 'Sale',
  purchase: 'Purchase',
  salesReturn: 'Sales Return',
  salesOrder: 'Sales Order',
  payment: 'Payment',
  receipt: 'Receipt',
  stockTransfer: 'Stock Transfer',
  stockTransferJournal: 'Stock Journal',
};

function accountLedger(parties) {
  return parties.map((p) => ({
    id: String(p._id),
    primaryLabel: p.name,
    secondaryLabel: `${p.groupName} • ${p.gstin || 'No GSTIN'}`,
    amountLabel: drCr(p.closingBalance),
  }));
}

function trialBalance(parties) {
  const groups = new Map();
  for (const p of parties) {
    groups.set(p.groupName, (groups.get(p.groupName) || 0) + (p.closingBalance || 0));
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([group, total]) => ({
      id: group,
      primaryLabel: group,
      secondaryLabel: `${parties.filter((p) => p.groupName === group).length} account(s)`,
      amountLabel: drCr(total),
    }));
}

function dayBook(vouchers) {
  return vouchers.map((v) => ({
    id: String(v._id),
    primaryLabel: `${v.voucherNumber} • ${v.partyName}`,
    secondaryLabel: `${v.date} • ${TYPE_LABELS[v.voucherType] || v.voucherType}`,
    amountLabel: inr(v.totalAmount),
    badge: v.approvalStatus,
  }));
}

function stockStatus(items) {
  return items.map((i) => ({
    id: String(i._id),
    primaryLabel: i.name,
    secondaryLabel: `${i.groupName} • HSN ${i.hsnCode || 'N/A'} • ${inr(i.salePrice)}/${i.unit}`,
    amountLabel: `${i.stockQty} ${i.unit}`,
    badge: inr((i.salePrice || 0) * (i.stockQty || 0)),
  }));
}

function gstFiling(vouchers) {
  const byType = new Map();
  for (const v of vouchers) {
    const row = byType.get(v.voucherType) || { taxable: 0, tax: 0, count: 0 };
    row.tax += v.taxAmount || 0;
    row.taxable += (v.totalAmount || 0) - (v.taxAmount || 0);
    row.count += 1;
    byType.set(v.voucherType, row);
  }
  return ['sale', 'salesReturn', 'purchase']
    .filter((t) => byType.has(t))
    .map((t) => {
      const r = byType.get(t);
      return {
        id: t,
        primaryLabel: `${TYPE_LABELS[t]} GST Summary`,
        secondaryLabel: `${r.count} voucher(s) • Taxable: ${inr(r.taxable)}`,
        amountLabel: `Tax: ${inr(r.tax)}`,
      };
    });
}

function pendingSummary(vouchers) {
  return dayBook(
    vouchers.filter((v) => v.voucherType === 'salesOrder' && !v.convertedToId)
  );
}

module.exports = {
  SUPPORTED_REPORTS,
  accountLedger,
  trialBalance,
  dayBook,
  stockStatus,
  gstFiling,
  pendingSummary,
};
