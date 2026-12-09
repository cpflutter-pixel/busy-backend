/**
 * Rights and plans shared by the server and the app (the app reads them from
 * GET /companies → myRights, and GET /settings/plans).
 */

const RIGHTS = {
  sales: 'Sales vouchers',
  purchase: 'Purchase vouchers',
  salesOrder: 'Sales orders',
  returns: 'Sales / purchase returns',
  receiptPayment: 'Receipts & payments',
  masterCreate: 'Create / edit parties & items',
  masterApprove: 'Approve parties & items',
  voucherApprove: 'Approve / reject vouchers',
  reports: 'Reports',
  gstReports: 'GST reports',
};
const RIGHT_KEYS = Object.keys(RIGHTS);

/** Rights a new "user" member gets until the admin changes them. */
const DEFAULT_USER_RIGHTS = {
  sales: true,
  purchase: true,
  salesOrder: true,
  returns: true,
  receiptPayment: true,
  masterCreate: true,
  masterApprove: false,
  voucherApprove: false,
  reports: true,
  gstReports: false,
};

const FULL_RIGHTS = Object.fromEntries(RIGHT_KEYS.map((k) => [k, true]));

/** Right needed to create / edit / cancel a voucher of each type. */
const VOUCHER_RIGHT = {
  sale: 'sales',
  purchase: 'purchase',
  salesOrder: 'salesOrder',
  salesReturn: 'returns',
  purchaseReturn: 'returns',
  receipt: 'receiptPayment',
  payment: 'receiptPayment',
  stockTransfer: 'purchase',
  stockTransferJournal: 'purchase',
};

/** Plans. No payment gateway: users request an upgrade, the admin approves. */
const PLANS = {
  free: { label: 'Free', priceLabel: '₹0', maxUsers: 2, features: ['1 user + owner', 'All vouchers & reports', 'Offline mode'] },
  lite: { label: 'Lite', priceLabel: 'Contact us', maxUsers: 5, features: ['Up to 5 users', 'User rights', 'GST reports'] },
  pro: { label: 'Pro', priceLabel: 'Contact us', maxUsers: 25, features: ['Up to 25 users', 'Priority support', 'Everything in Lite'] },
};

/** Role + effective rights of a user in a company document. */
function membershipOf(company, userId) {
  const uid = String(userId);
  if (String(company.ownerId) === uid) return { role: 'owner', rights: { ...FULL_RIGHTS } };
  const m = (company.members || []).find((x) => String(x.userId) === uid);
  if (!m) return null;
  if (m.role === 'owner' || m.role === 'admin') return { role: m.role, rights: { ...FULL_RIGHTS } };
  const stored = m.rights instanceof Map ? Object.fromEntries(m.rights) : m.rights || {};
  const rights = {};
  for (const k of RIGHT_KEYS) rights[k] = typeof stored[k] === 'boolean' ? stored[k] : DEFAULT_USER_RIGHTS[k];
  return { role: m.role || 'user', rights };
}

/** Plan of a company with its expiry state. */
function planOf(company) {
  const name = PLANS[company.plan?.name] ? company.plan.name : 'free';
  const validUntil = company.plan?.validUntil || null;
  const expired = Boolean(name !== 'free' && validUntil && new Date(validUntil) < new Date());
  return { name, ...PLANS[name], validUntil, expired };
}

module.exports = {
  RIGHTS,
  RIGHT_KEYS,
  DEFAULT_USER_RIGHTS,
  FULL_RIGHTS,
  VOUCHER_RIGHT,
  PLANS,
  membershipOf,
  planOf,
};
