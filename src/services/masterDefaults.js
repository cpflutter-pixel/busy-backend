const MasterLookup = require('../models/MasterLookup');

const DEFAULTS = {
  accountGroup: [
    'Sundry Debtors',
    'Sundry Creditors',
    'Cash-in-Hand',
    'Bank Accounts',
    'Sales Accounts',
    'Purchase Accounts',
    'Duties & Taxes',
    'Direct Expenses',
    'Indirect Expenses',
    'Direct Incomes',
    'Indirect Incomes',
    'Capital Account',
    'Loans (Liability)',
    'Fixed Assets',
  ],
  itemGroup: ['General'],
  unit: ['Pcs', 'Nos', 'Box', 'Kg', 'Gm', 'Ltr', 'Ml', 'Mtr', 'Dozen', 'Pkt', 'Set', 'Bag'],
};

/** Seeds missing default groups/units for a company (idempotent). */
async function ensureDefaults(companyId) {
  const ops = [];
  for (const [kind, names] of Object.entries(DEFAULTS)) {
    for (const name of names) {
      ops.push({
        updateOne: {
          filter: { companyId, kind, key: name.toLowerCase() },
          update: { $setOnInsert: { companyId, kind, name, key: name.toLowerCase(), isSystem: true } },
          upsert: true,
        },
      });
    }
  }
  await MasterLookup.bulkWrite(ops, { ordered: false });
}

/** Returns the canonical stored name, or null if it is not in the list. */
async function resolveLookup(companyId, kind, name) {
  if (!name || !String(name).trim()) return null;
  const row = await MasterLookup.findOne({
    companyId,
    kind,
    key: String(name).trim().toLowerCase(),
  }).lean();
  return row ? row.name : null;
}

module.exports = { DEFAULTS, ensureDefaults, resolveLookup };
