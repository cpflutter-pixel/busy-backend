/**
 * Report builders. Every report is computed from vouchers (their postings are
 * deterministic, see voucher.service RULES) plus the masters, so reports always
 * agree with party balances and stock.
 *
 * Each builder gets { parties, items, vouchers, company, params } where
 * vouchers are all live (not cancelled / rejected) vouchers sorted oldest
 * first, and params = { from, to, partyId, itemId } (dates YYYY-MM-DD).
 * It returns { title?, rows, totals } with
 *   row   = { id, primaryLabel, secondaryLabel, amountLabel, badge?, drilldown? }
 *   total = { label, value }
 *   drilldown = { kind, params } — the app opens that report with those params.
 */

const CASH_GROUP = 'Cash-in-Hand';
const BANK_GROUP = 'Bank Accounts';

const TYPE_LABELS = {
  sale: 'Sale',
  purchase: 'Purchase',
  salesReturn: 'Sales Return',
  purchaseReturn: 'Purchase Return',
  salesOrder: 'Sales Order',
  payment: 'Payment',
  receipt: 'Receipt',
  stockTransfer: 'Stock Transfer',
  stockTransferJournal: 'Stock Journal',
};

// Same signs as voucher.service RULES (+ = Dr for parties, + = stock in).
const RULES = {
  sale: { party: +1, stock: -1 },
  purchase: { party: -1, stock: +1 },
  salesReturn: { party: -1, stock: +1 },
  purchaseReturn: { party: +1, stock: -1 },
  receipt: { party: -1, account: +1 },
  payment: { party: +1, account: -1 },
};

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const money = (n) =>
  `₹${Math.abs(round2(n)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const drCr = (n) => (round2(n) === 0 ? '₹0.00' : `${money(n)} ${n > 0 ? 'Dr' : 'Cr'}`);
const qtyText = (n) => String(round2(n));
const isCashBank = (p) => p.groupName === CASH_GROUP || p.groupName === BANK_GROUP;

function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}
function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const inRange = (v, { from, to }) => (!from || v.date >= from) && (!to || v.date <= to);
const upTo = (v, { to }) => !to || v.date <= to;
const before = (v, { from }) => from && v.date < from;

/** Party balance changes made by a voucher: [{ partyId, delta }]. */
function partyMoves(v) {
  const rule = RULES[v.voucherType];
  if (!rule) return [];
  const out = [];
  const amount = Number(v.totalAmount) || 0;
  if (rule.party && v.partyId) out.push({ partyId: String(v.partyId), delta: rule.party * amount });
  if (rule.account && v.accountId) out.push({ partyId: String(v.accountId), delta: rule.account * amount });
  return out;
}

/** Stock changes made by a voucher: [{ itemId, delta, rate, line }]. */
function stockMoves(v) {
  const rule = RULES[v.voucherType];
  if (!rule || !rule.stock) return [];
  return (v.items || [])
    .filter((l) => l.itemId)
    .map((l) => ({ itemId: String(l.itemId), delta: rule.stock * (Number(l.qty) || 0), rate: l.rate, line: l }));
}

/** GST figures of a voucher, also for vouchers saved before the breakdown existed. */
function gstOf(v) {
  const tax = Number(v.taxAmount) || 0;
  const taxable = v.subTotal || round2((Number(v.totalAmount) || 0) - tax - (v.otherCharges || 0) - (v.roundOff || 0));
  let { cgst = 0, sgst = 0, igst = 0 } = v;
  if (!cgst && !sgst && !igst && tax) {
    if (v.isInterState) igst = tax;
    else {
      cgst = round2(tax / 2);
      sgst = round2(tax - cgst);
    }
  }
  return { taxable, tax, cgst, sgst, igst };
}

// ---------------------------------------------------------------- ledgers

/** Ledger of one or more accounts: opening at `from`, entries in range, running balance. */
function ledgerFor(ids, ctx) {
  const set = new Set(ids.map(String));
  const { parties, vouchers, params } = ctx;
  let opening = parties.filter((p) => set.has(String(p._id))).reduce((s, p) => s + (p.openingBalance || 0), 0);
  const entries = [];
  for (const v of vouchers) {
    if (!upTo(v, params)) continue;
    for (const m of partyMoves(v)) {
      if (!set.has(m.partyId)) continue;
      if (before(v, params)) opening += m.delta;
      else entries.push({ v, delta: m.delta, partyId: m.partyId });
    }
  }
  return { opening: round2(opening), entries };
}

function ledgerRows(ids, ctx, { showAccount = false } = {}) {
  const byId = new Map(ctx.parties.map((p) => [String(p._id), p]));
  const { opening, entries } = ledgerFor(ids, ctx);
  let running = opening;
  let dr = 0;
  let cr = 0;
  const rows = [
    {
      id: 'opening',
      primaryLabel: 'Opening balance',
      secondaryLabel: ctx.params.from ? `as on ${ctx.params.from}` : 'Opening',
      amountLabel: drCr(opening),
    },
  ];
  for (const { v, delta, partyId } of entries) {
    running = round2(running + delta);
    if (delta >= 0) dr += delta;
    else cr -= delta;
    const other = String(v.partyId) === partyId ? v.accountName : v.partyName;
    rows.push({
      id: `${v._id}-${partyId}`,
      primaryLabel: `${v.voucherNumber} • ${TYPE_LABELS[v.voucherType] || v.voucherType}`,
      secondaryLabel: [
        v.date,
        showAccount ? byId.get(partyId)?.name : null,
        other ? `with ${other}` : null,
        `Bal ${drCr(running)}`,
      ].filter(Boolean).join(' • '),
      amountLabel: `${money(delta)} ${delta >= 0 ? 'Dr' : 'Cr'}`,
      drilldown: { kind: 'voucher', params: { id: String(v._id) } },
    });
  }
  return {
    rows,
    totals: [
      { label: 'Opening', value: drCr(opening) },
      { label: 'Debit', value: money(dr) },
      { label: 'Credit', value: money(cr) },
      { label: 'Closing', value: drCr(running) },
    ],
  };
}

/** Balance of each party as on `to`. */
function balancesAsOn(ctx) {
  const bal = new Map(ctx.parties.map((p) => [String(p._id), p.openingBalance || 0]));
  for (const v of ctx.vouchers) {
    if (!upTo(v, ctx.params)) continue;
    for (const m of partyMoves(v)) if (bal.has(m.partyId)) bal.set(m.partyId, bal.get(m.partyId) + m.delta);
  }
  return bal;
}

function accountLedger(ctx) {
  const { partyId } = ctx.params;
  if (partyId) {
    const party = ctx.parties.find((p) => String(p._id) === String(partyId));
    if (!party) return { title: 'Account Ledger', rows: [], totals: [] };
    return { title: party.name, ...ledgerRows([party._id], ctx) };
  }
  const bal = balancesAsOn(ctx);
  let dr = 0;
  let cr = 0;
  const rows = ctx.parties.map((p) => {
    const b = round2(bal.get(String(p._id)) || 0);
    if (b > 0) dr += b;
    else cr -= b;
    return {
      id: String(p._id),
      primaryLabel: p.name,
      secondaryLabel: `${p.groupName}${p.gstin ? ` • ${p.gstin}` : ''}`,
      amountLabel: drCr(b),
      drilldown: { kind: 'accountLedger', params: { partyId: String(p._id) } },
    };
  });
  return { rows, totals: [{ label: 'Total Dr', value: money(dr) }, { label: 'Total Cr', value: money(cr) }] };
}

function groupBook(group, title) {
  return (ctx) => {
    const accounts = ctx.parties.filter((p) => p.groupName === group);
    if (!accounts.length) {
      return { title, rows: [], totals: [], message: `No account in group "${group}" yet.` };
    }
    return { title, ...ledgerRows(accounts.map((a) => a._id), ctx, { showAccount: accounts.length > 1 }) };
  };
}

/** Double-entry lines of one voucher; virtual accounts for sales, purchase, GST. */
function journalLines(v, partyGroup) {
  const total = Number(v.totalAmount) || 0;
  const { taxable, tax } = gstOf(v);
  const extra = round2(total - taxable - tax); // freight + round off
  const lines = [];
  const add = (group, amount) => amount && lines.push({ group, amount: round2(amount) }); // + Dr, − Cr
  switch (v.voucherType) {
    case 'sale':
      add(partyGroup(v.partyId), total); add('Sales Accounts', -(taxable + extra)); add('Duties & Taxes', -tax); break;
    case 'salesReturn':
      add(partyGroup(v.partyId), -total); add('Sales Accounts', taxable + extra); add('Duties & Taxes', tax); break;
    case 'purchase':
      add(partyGroup(v.partyId), -total); add('Purchase Accounts', taxable + extra); add('Duties & Taxes', tax); break;
    case 'purchaseReturn':
      add(partyGroup(v.partyId), total); add('Purchase Accounts', -(taxable + extra)); add('Duties & Taxes', -tax); break;
    case 'receipt':
      add(partyGroup(v.partyId), -total); add(v.accountId ? partyGroup(v.accountId) : 'Suspense (no cash/bank account)', total); break;
    case 'payment':
      add(partyGroup(v.partyId), total); add(v.accountId ? partyGroup(v.accountId) : 'Suspense (no cash/bank account)', -total); break;
    default:
  }
  return lines;
}

function trialBalance(ctx) {
  const groupOf = new Map(ctx.parties.map((p) => [String(p._id), p.groupName]));
  const partyGroup = (id) => groupOf.get(String(id)) || 'Unknown party';
  const groups = new Map();
  const add = (g, n) => groups.set(g, (groups.get(g) || 0) + n);
  let openingDiff = 0;
  for (const p of ctx.parties) {
    if (p.openingBalance) {
      add(p.groupName, p.openingBalance);
      openingDiff -= p.openingBalance;
    }
  }
  if (round2(openingDiff)) add('Difference in opening balances', openingDiff);
  for (const v of ctx.vouchers) {
    if (!upTo(v, ctx.params)) continue;
    for (const l of journalLines(v, partyGroup)) add(l.group, l.amount);
  }
  let dr = 0;
  let cr = 0;
  const rows = [...groups.entries()]
    .map(([g, n]) => [g, round2(n)])
    .filter(([, n]) => n !== 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([g, n]) => {
      if (n > 0) dr += n;
      else cr -= n;
      const count = ctx.parties.filter((p) => p.groupName === g).length;
      return {
        id: g,
        primaryLabel: g,
        secondaryLabel: count ? `${count} account(s)` : 'Computed from vouchers',
        amountLabel: drCr(n),
      };
    });
  return {
    rows,
    totals: [
      { label: 'Total Dr', value: money(dr) },
      { label: 'Total Cr', value: money(cr) },
      { label: 'Difference', value: money(dr - cr) },
    ],
  };
}

// ---------------------------------------------------------------- day book

function dayBook(ctx) {
  const list = ctx.vouchers.filter((v) => inRange(v, ctx.params)).reverse();
  const sums = {};
  for (const v of list) sums[v.voucherType] = (sums[v.voucherType] || 0) + (v.totalAmount || 0);
  return {
    rows: list.map((v) => ({
      id: String(v._id),
      primaryLabel: `${v.voucherNumber} • ${v.partyName}`,
      secondaryLabel: `${v.date} • ${TYPE_LABELS[v.voucherType] || v.voucherType}`,
      amountLabel: money(v.totalAmount),
      badge: v.approvalStatus,
      drilldown: { kind: 'voucher', params: { id: String(v._id) } },
    })),
    totals: [
      { label: 'Vouchers', value: String(list.length) },
      ...Object.entries(sums).map(([t, n]) => ({ label: TYPE_LABELS[t] || t, value: money(n) })),
    ],
  };
}

function dailySummary(ctx) {
  const days = new Map();
  const keys = ['sale', 'purchase', 'receipt', 'payment'];
  for (const v of ctx.vouchers) {
    if (!inRange(v, ctx.params) || !keys.includes(v.voucherType)) continue;
    const d = days.get(v.date) || { sale: 0, purchase: 0, receipt: 0, payment: 0, count: 0 };
    d[v.voucherType] += v.totalAmount || 0;
    d.count += 1;
    days.set(v.date, d);
  }
  const total = { sale: 0, purchase: 0, receipt: 0, payment: 0 };
  const rows = [...days.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, d]) => {
      for (const k of keys) total[k] += d[k];
      return {
        id: date,
        primaryLabel: date,
        secondaryLabel: `Purchase ${money(d.purchase)} • In ${money(d.receipt)} • Out ${money(d.payment)}`,
        amountLabel: `Sale ${money(d.sale)}`,
        badge: `${d.count}`,
        drilldown: { kind: 'dayBook', params: { from: date, to: date } },
      };
    });
  return {
    rows,
    totals: [
      { label: 'Sales', value: money(total.sale) },
      { label: 'Purchase', value: money(total.purchase) },
      { label: 'Receipts', value: money(total.receipt) },
      { label: 'Payments', value: money(total.payment) },
    ],
  };
}

// ------------------------------------------------------------ outstanding

/**
 * Open bills per party as on `to`, by FIFO: payments settle the oldest bills
 * first. Positive = receivable (party owes us), negative = payable.
 */
function openBills(ctx) {
  const result = [];
  const docsByParty = new Map();
  for (const p of ctx.parties) {
    if (isCashBank(p)) continue;
    const docs = [];
    if (p.openingBalance) {
      docs.push({ id: `opening-${p._id}`, ref: 'Opening', date: ctx.fyStart || '0000-01-01', amount: p.openingBalance });
    }
    docsByParty.set(String(p._id), docs);
  }
  for (const v of ctx.vouchers) {
    if (!upTo(v, ctx.params)) continue;
    for (const m of partyMoves(v)) {
      const docs = docsByParty.get(m.partyId);
      if (docs) docs.push({ id: String(v._id), ref: v.voucherNumber, type: v.voucherType, date: v.date, amount: m.delta });
    }
  }
  for (const p of ctx.parties) {
    const docs = docsByParty.get(String(p._id));
    if (!docs) continue;
    const queue = [];
    for (const d of docs) {
      let amt = round2(d.amount);
      while (amt && queue.length && Math.sign(queue[0].left) !== Math.sign(amt)) {
        const head = queue[0];
        const used = Math.min(Math.abs(head.left), Math.abs(amt));
        head.left = round2(head.left - Math.sign(head.left) * used);
        amt = round2(amt - Math.sign(amt) * used);
        if (!head.left) queue.shift();
      }
      if (amt) queue.push({ ...d, left: amt });
    }
    for (const b of queue) {
      result.push({ party: p, ...b, due: addDays(b.date, p.creditDays || 0) });
    }
  }
  return result;
}

function billsReceivablePayable(ctx) {
  const asOn = ctx.params.to || new Date().toISOString().slice(0, 10);
  const bills = openBills(ctx).sort((a, b) => a.due.localeCompare(b.due));
  let rec = 0;
  let pay = 0;
  const rows = bills.map((b) => {
    if (b.left > 0) rec += b.left;
    else pay -= b.left;
    const overdue = daysBetween(b.due, asOn);
    const isBill = ['sale', 'purchase', 'purchaseReturn', 'salesReturn'].includes(b.type) || b.ref === 'Opening';
    return {
      id: `${b.id}-${b.party._id}`,
      primaryLabel: `${b.party.name} • ${b.ref}`,
      secondaryLabel: `${b.date} • due ${b.due}${isBill ? '' : ' • on account'}`,
      amountLabel: `${money(b.left)} ${b.left > 0 ? 'Receivable' : 'Payable'}`,
      badge: overdue > 0 ? `${overdue}d overdue` : 'not due',
      drilldown: { kind: 'accountLedger', params: { partyId: String(b.party._id) } },
    };
  });
  return {
    rows,
    totals: [
      { label: 'Receivable', value: money(rec) },
      { label: 'Payable', value: money(pay) },
    ],
  };
}

const BUCKETS = [
  ['Not due', (d) => d <= 0],
  ['1-30 days', (d) => d >= 1 && d <= 30],
  ['31-60 days', (d) => d >= 31 && d <= 60],
  ['61-90 days', (d) => d >= 61 && d <= 90],
  ['90+ days', (d) => d > 90],
];

function billsAgeing(ctx) {
  const asOn = ctx.params.to || new Date().toISOString().slice(0, 10);
  const perParty = new Map();
  const totals = BUCKETS.map(() => 0);
  for (const b of openBills(ctx)) {
    if (b.left <= 0) continue; // ageing of receivables
    const overdue = daysBetween(b.due, asOn);
    const i = BUCKETS.findIndex(([, test]) => test(overdue));
    const row = perParty.get(String(b.party._id)) || { party: b.party, buckets: BUCKETS.map(() => 0) };
    row.buckets[i] += b.left;
    totals[i] += b.left;
    perParty.set(String(b.party._id), row);
  }
  const rows = [...perParty.values()]
    .sort((a, b) => b.buckets.reduce((s, n) => s + n, 0) - a.buckets.reduce((s, n) => s + n, 0))
    .map(({ party, buckets }) => ({
      id: String(party._id),
      primaryLabel: party.name,
      secondaryLabel: BUCKETS.map(([label], i) => (buckets[i] ? `${label}: ${money(buckets[i])}` : null))
        .filter(Boolean)
        .join(' • '),
      amountLabel: money(buckets.reduce((s, n) => s + n, 0)),
      badge: buckets[4] ? '90+' : buckets[3] ? '61-90' : undefined,
      drilldown: { kind: 'accountLedger', params: { partyId: String(party._id) } },
    }));
  return { rows, totals: BUCKETS.map(([label], i) => ({ label, value: money(totals[i]) })) };
}

function pendingSummary(ctx) {
  const list = ctx.vouchers
    .filter((v) => v.voucherType === 'salesOrder' && !v.convertedToId && inRange(v, ctx.params))
    .reverse();
  return {
    rows: list.map((v) => ({
      id: String(v._id),
      primaryLabel: `${v.voucherNumber} • ${v.partyName}`,
      secondaryLabel: `${v.date} • ${(v.items || []).length} item(s)`,
      amountLabel: money(v.totalAmount),
      badge: daysBetween(v.date, ctx.params.to || v.date) > 7 ? 'old' : undefined,
      drilldown: { kind: 'voucher', params: { id: String(v._id) } },
    })),
    totals: [
      { label: 'Pending orders', value: String(list.length) },
      { label: 'Value', value: money(list.reduce((s, v) => s + (v.totalAmount || 0), 0)) },
    ],
  };
}

// ---------------------------------------------------------------- stock

const rateOf = (i) => i.purchasePrice || i.openingRate || 0;

function stockAsOn(ctx) {
  const qty = new Map(ctx.items.map((i) => [String(i._id), i.openingStock || 0]));
  for (const v of ctx.vouchers) {
    if (!upTo(v, ctx.params)) continue;
    for (const m of stockMoves(v)) if (qty.has(m.itemId)) qty.set(m.itemId, qty.get(m.itemId) + m.delta);
  }
  return qty;
}

function stockStatus(ctx) {
  const qty = stockAsOn(ctx);
  let value = 0;
  let noRate = 0;
  let low = 0;
  const rows = ctx.items.map((i) => {
    const q = round2(qty.get(String(i._id)) || 0);
    const rate = rateOf(i);
    const val = round2(q * rate);
    value += val;
    if (!rate) noRate += 1;
    const isLow = i.reorderLevel > 0 && q <= i.reorderLevel;
    if (isLow) low += 1;
    return {
      id: String(i._id),
      primaryLabel: i.name,
      secondaryLabel: `${i.groupName} • ${rate ? `${money(rate)}/${i.unit}` : 'no purchase rate'} • value ${money(val)}`,
      amountLabel: `${qtyText(q)} ${i.unit}`,
      badge: q < 0 ? 'negative' : isLow ? 'low' : undefined,
      drilldown: { kind: 'stockLedger', params: { itemId: String(i._id) } },
    };
  });
  return {
    rows,
    totals: [
      { label: 'Stock value (purchase rate)', value: money(value) },
      { label: 'Low stock items', value: String(low) },
      ...(noRate ? [{ label: 'Items without rate', value: String(noRate) }] : []),
    ],
  };
}

function stockLedger(ctx) {
  const { itemId } = ctx.params;
  if (!itemId) {
    const res = stockStatus(ctx);
    return { ...res, message: 'Tap an item to see its movements.' };
  }
  const item = ctx.items.find((i) => String(i._id) === String(itemId));
  if (!item) return { title: 'Stock Ledger', rows: [], totals: [] };
  let opening = item.openingStock || 0;
  let inQty = 0;
  let outQty = 0;
  const moves = [];
  for (const v of ctx.vouchers) {
    if (!upTo(v, ctx.params)) continue;
    for (const m of stockMoves(v)) {
      if (m.itemId !== String(itemId)) continue;
      if (before(v, ctx.params)) opening += m.delta;
      else moves.push({ v, m });
    }
  }
  let running = round2(opening);
  const rows = [
    { id: 'opening', primaryLabel: 'Opening stock', secondaryLabel: ctx.params.from || 'Opening', amountLabel: `${qtyText(opening)} ${item.unit}` },
  ];
  for (const { v, m } of moves) {
    running = round2(running + m.delta);
    if (m.delta > 0) inQty += m.delta;
    else outQty -= m.delta;
    rows.push({
      id: `${v._id}-${rows.length}`,
      primaryLabel: `${v.voucherNumber} • ${TYPE_LABELS[v.voucherType]}`,
      secondaryLabel: `${v.date} • ${v.partyName} • @ ${money(m.rate || 0)} • Bal ${qtyText(running)}`,
      amountLabel: `${m.delta > 0 ? '+' : '−'}${qtyText(Math.abs(m.delta))} ${item.unit}`,
      drilldown: { kind: 'voucher', params: { id: String(v._id) } },
    });
  }
  return {
    title: item.name,
    rows,
    totals: [
      { label: 'Opening', value: `${qtyText(opening)} ${item.unit}` },
      { label: 'In', value: qtyText(inQty) },
      { label: 'Out', value: qtyText(outQty) },
      { label: 'Closing', value: `${qtyText(running)} ${item.unit}` },
    ],
  };
}

function invDayBook(ctx) {
  const rows = [];
  let inQty = 0;
  let outQty = 0;
  for (const v of [...ctx.vouchers].reverse()) {
    if (!inRange(v, ctx.params)) continue;
    for (const m of stockMoves(v)) {
      if (m.delta > 0) inQty += m.delta;
      else outQty -= m.delta;
      rows.push({
        id: `${v._id}-${rows.length}`,
        primaryLabel: m.line.itemName,
        secondaryLabel: `${v.date} • ${v.voucherNumber} • ${v.partyName}`,
        amountLabel: `${m.delta > 0 ? 'In' : 'Out'} ${qtyText(Math.abs(m.delta))} ${m.line.unit || ''}`.trim(),
        drilldown: { kind: 'stockLedger', params: { itemId: m.itemId } },
      });
    }
  }
  return { rows, totals: [{ label: 'Qty in', value: qtyText(inQty) }, { label: 'Qty out', value: qtyText(outQty) }] };
}

function partyItemDetails(ctx) {
  const map = new Map();
  for (const v of ctx.vouchers) {
    if (!inRange(v, ctx.params) || !['sale', 'purchase', 'salesReturn', 'purchaseReturn'].includes(v.voucherType)) continue;
    const sign = v.voucherType.endsWith('Return') ? -1 : 1;
    const kind = v.voucherType.startsWith('sale') ? 'Sold' : 'Bought';
    for (const l of v.items || []) {
      const key = `${v.partyId}|${l.itemId}|${kind}`;
      const r = map.get(key) || { party: v.partyName, partyId: String(v.partyId), item: l.itemName, unit: l.unit, kind, qty: 0, amount: 0 };
      r.qty += sign * (l.qty || 0);
      r.amount += sign * (l.taxableAmount ?? (l.qty || 0) * (l.rate || 0));
      map.set(key, r);
    }
  }
  const rows = [...map.entries()]
    .sort(([, a], [, b]) => a.party.localeCompare(b.party) || b.amount - a.amount)
    .map(([key, r]) => ({
      id: key,
      primaryLabel: `${r.party} • ${r.item}`,
      secondaryLabel: `${r.kind} ${qtyText(r.qty)} ${r.unit || ''}`.trim(),
      amountLabel: money(r.amount),
      drilldown: { kind: 'accountLedger', params: { partyId: r.partyId } },
    }));
  return { rows, totals: [{ label: 'Lines', value: String(rows.length) }] };
}

// ------------------------------------------------------------------ GST

function gstFiling(ctx) {
  const partyById = new Map(ctx.parties.map((p) => [String(p._id), p]));
  const buckets = new Map(); // `${side}|${rate}|${b2b}`
  const side = { sale: ['Outward', 1], salesReturn: ['Outward', -1], purchase: ['Inward', 1], purchaseReturn: ['Inward', -1] };
  const totals = { Outward: { taxable: 0, tax: 0 }, Inward: { taxable: 0, tax: 0 } };
  for (const v of ctx.vouchers) {
    const s = side[v.voucherType];
    if (!s || !inRange(v, ctx.params)) continue;
    const [name, sign] = s;
    const party = partyById.get(String(v.partyId));
    const b2b = Boolean(party && party.gstin);
    const g = gstOf(v);
    const lines = (v.items || []).length ? v.items : [{ taxPercent: 0, taxableAmount: g.taxable }];
    for (const l of lines) {
      const taxable = l.taxableAmount ?? round2((l.qty || 0) * (l.rate || 0));
      const tax = round2((taxable * (l.taxPercent || 0)) / 100);
      let { cgst = 0, sgst = 0, igst = 0 } = l;
      if (!cgst && !sgst && !igst && tax) {
        if (v.isInterState) igst = tax;
        else { cgst = round2(tax / 2); sgst = round2(tax - cgst); }
      }
      const key = `${name}|${l.taxPercent || 0}|${b2b ? 'B2B' : 'B2C'}`;
      const r = buckets.get(key) || { name, rate: l.taxPercent || 0, b2b, taxable: 0, cgst: 0, sgst: 0, igst: 0, count: new Set() };
      r.taxable += sign * taxable;
      r.cgst += sign * cgst;
      r.sgst += sign * sgst;
      r.igst += sign * igst;
      r.count.add(String(v._id));
      buckets.set(key, r);
      totals[name].taxable += sign * taxable;
      totals[name].tax += sign * (cgst + sgst + igst);
    }
  }
  const rows = [...buckets.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.rate - b.rate || Number(b.b2b) - Number(a.b2b))
    .map((r) => ({
      id: `${r.name}-${r.rate}-${r.b2b}`,
      primaryLabel: `${r.name === 'Outward' ? 'Sales (GSTR-1)' : 'Purchase (ITC)'} • ${r.rate}% • ${r.b2b ? 'B2B' : 'B2C'}`,
      secondaryLabel: `${r.count.size} voucher(s) • Taxable ${money(r.taxable)} • ${r.igst ? `IGST ${money(r.igst)}` : `CGST ${money(r.cgst)} + SGST ${money(r.sgst)}`}`,
      amountLabel: `Tax ${money(r.cgst + r.sgst + r.igst)}`,
    }));
  const net = round2(totals.Outward.tax - totals.Inward.tax);
  return {
    rows,
    totals: [
      { label: 'Output tax', value: money(totals.Outward.tax) },
      { label: 'Input tax credit', value: money(totals.Inward.tax) },
      { label: net >= 0 ? 'Net GST payable' : 'ITC carried forward', value: money(net) },
    ],
  };
}

// --------------------------------------------------------- top / inactive

function topReports(ctx) {
  const byParty = new Map();
  const byItem = new Map();
  for (const v of ctx.vouchers) {
    if (!inRange(v, ctx.params) || !['sale', 'salesReturn'].includes(v.voucherType)) continue;
    const sign = v.voucherType === 'sale' ? 1 : -1;
    const p = byParty.get(String(v.partyId)) || { name: v.partyName, id: String(v.partyId), amount: 0 };
    p.amount += sign * (v.totalAmount || 0);
    byParty.set(p.id, p);
    for (const l of v.items || []) {
      const i = byItem.get(String(l.itemId)) || { name: l.itemName, id: String(l.itemId), unit: l.unit, qty: 0, amount: 0 };
      i.qty += sign * (l.qty || 0);
      i.amount += sign * (l.taxableAmount ?? (l.qty || 0) * (l.rate || 0));
      byItem.set(i.id, i);
    }
  }
  const topP = [...byParty.values()].sort((a, b) => b.amount - a.amount).slice(0, 10);
  const topI = [...byItem.values()].sort((a, b) => b.amount - a.amount).slice(0, 10);
  return {
    rows: [
      ...topP.map((p, n) => ({
        id: `party-${p.id}`,
        primaryLabel: `#${n + 1} ${p.name}`,
        secondaryLabel: 'Top customer (net sales)',
        amountLabel: money(p.amount),
        drilldown: { kind: 'accountLedger', params: { partyId: p.id } },
      })),
      ...topI.map((i, n) => ({
        id: `item-${i.id}`,
        primaryLabel: `#${n + 1} ${i.name}`,
        secondaryLabel: `Top item • ${qtyText(i.qty)} ${i.unit || ''} sold`.trim(),
        amountLabel: money(i.amount),
        drilldown: { kind: 'stockLedger', params: { itemId: i.id } },
      })),
    ],
    totals: [
      { label: 'Customers', value: String(byParty.size) },
      { label: 'Items sold', value: String(byItem.size) },
    ],
  };
}

function inactiveReports(ctx) {
  const activeParties = new Set();
  const activeItems = new Set();
  for (const v of ctx.vouchers) {
    if (!inRange(v, ctx.params)) continue;
    if (v.partyId) activeParties.add(String(v.partyId));
    if (v.accountId) activeParties.add(String(v.accountId));
    for (const l of v.items || []) activeItems.add(String(l.itemId));
  }
  const parties = ctx.parties.filter((p) => !isCashBank(p) && p.isActive !== false && !activeParties.has(String(p._id)));
  const items = ctx.items.filter((i) => i.isActive !== false && !activeItems.has(String(i._id)));
  return {
    rows: [
      ...parties.map((p) => ({
        id: `party-${p._id}`,
        primaryLabel: p.name,
        secondaryLabel: `Party • ${p.groupName} • no vouchers in this period`,
        amountLabel: drCr(p.closingBalance || 0),
        drilldown: { kind: 'accountLedger', params: { partyId: String(p._id) } },
      })),
      ...items.map((i) => ({
        id: `item-${i._id}`,
        primaryLabel: i.name,
        secondaryLabel: `Item • ${i.groupName} • no movement in this period`,
        amountLabel: `${qtyText(i.stockQty || 0)} ${i.unit}`,
        drilldown: { kind: 'stockLedger', params: { itemId: String(i._id) } },
      })),
    ],
    totals: [
      { label: 'Inactive parties', value: String(parties.length) },
      { label: 'Inactive items', value: String(items.length) },
    ],
  };
}

const BUILDERS = {
  accountLedger,
  dayBook,
  trialBalance,
  cashBook: groupBook(CASH_GROUP, 'Cash Book'),
  bankBook: groupBook(BANK_GROUP, 'Bank Book'),
  dailySummary,
  billsReceivablePayable,
  billsAgeing,
  pendingSummary,
  stockStatus,
  stockLedger,
  invDayBook,
  partyItemDetails,
  gstFiling,
  topReports,
  inactiveReports,
};
const SUPPORTED_REPORTS = Object.keys(BUILDERS);

function buildReport(kind, ctx) {
  const res = BUILDERS[kind](ctx);
  return { totals: [], ...res };
}

module.exports = { SUPPORTED_REPORTS, buildReport, openBills, journalLines, money };
