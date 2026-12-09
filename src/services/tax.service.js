/**
 * GST invoice calculation — the single source of truth.
 * Mirrored in the app (lib/features/vouchers/services/tax_calculator.dart)
 * and checked against the same fixtures (tests/fixtures/tax_cases.json).
 *
 * Order: gross = qty × rate → line discount % → bill discount (₹, spread over
 * lines by taxable value, so it lowers GST) → GST per line → other charges
 * (not taxed) → round off to the nearest rupee.
 * Same state (or unknown state) → CGST + SGST (half each); different → IGST.
 */

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * @param {object} input
 * @param {{qty:number, rate:number, discountPercent?:number, taxPercent?:number}[]} input.lines
 * @param {string} [input.companyStateCode]
 * @param {string} [input.placeOfSupply]  party state code (falls back to company)
 * @param {number} [input.billDiscount]   ₹ off before tax
 * @param {number} [input.otherCharges]   ₹ added after tax (freight etc.)
 * @param {boolean} [input.roundOff]      default true
 */
function computeInvoice(input) {
  const companyState = input.companyStateCode || null;
  const placeOfSupply = input.placeOfSupply || companyState;
  const isInterState = Boolean(companyState && placeOfSupply && companyState !== placeOfSupply);

  // 1. Gross and line discounts.
  const lines = (input.lines || []).map((l) => {
    const qty = num(l.qty);
    const rate = num(l.rate);
    const discountPercent = num(l.discountPercent);
    const taxPercent = num(l.taxPercent);
    const gross = round2(qty * rate);
    const discountAmount = round2((gross * discountPercent) / 100);
    return { ...l, qty, rate, discountPercent, taxPercent, gross, discountAmount, afterLineDiscount: round2(gross - discountAmount) };
  });
  const beforeBillDiscount = round2(lines.reduce((s, l) => s + l.afterLineDiscount, 0));

  // 2. Bill discount spread proportionally; the last line takes the paise left over.
  const billDiscount = Math.min(round2(Math.max(0, num(input.billDiscount))), beforeBillDiscount);
  let spread = 0;
  lines.forEach((l, i) => {
    let share = 0;
    if (billDiscount > 0 && beforeBillDiscount > 0) {
      share = i === lines.length - 1
        ? round2(billDiscount - spread)
        : round2((billDiscount * l.afterLineDiscount) / beforeBillDiscount);
    }
    spread = round2(spread + share);
    l.billDiscountShare = share;
    l.taxableAmount = round2(l.afterLineDiscount - share);
  });

  // 3. GST per line.
  let taxable = 0;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  for (const l of lines) {
    const tax = round2((l.taxableAmount * l.taxPercent) / 100);
    if (isInterState) {
      l.cgst = 0;
      l.sgst = 0;
      l.igst = tax;
    } else {
      l.cgst = round2(tax / 2);
      l.sgst = round2(tax - l.cgst);
      l.igst = 0;
    }
    l.taxAmount = tax;
    l.lineTotal = round2(l.taxableAmount + tax);
    taxable += l.taxableAmount;
    cgst += l.cgst;
    sgst += l.sgst;
    igst += l.igst;
  }
  taxable = round2(taxable);
  cgst = round2(cgst);
  sgst = round2(sgst);
  igst = round2(igst);
  const taxAmount = round2(cgst + sgst + igst);

  // 4. Other charges and round off.
  const otherCharges = round2(Math.max(0, num(input.otherCharges)));
  const beforeRound = round2(taxable + taxAmount + otherCharges);
  const roundOff = input.roundOff === false ? 0 : round2(Math.round(beforeRound) - beforeRound);
  const totalAmount = round2(beforeRound + roundOff);

  return {
    lines: lines.map(({ afterLineDiscount, ...rest }) => rest),
    placeOfSupply: placeOfSupply || undefined,
    isInterState,
    grossAmount: round2(lines.reduce((s, l) => s + l.gross, 0)),
    lineDiscountTotal: round2(lines.reduce((s, l) => s + l.discountAmount, 0)),
    billDiscount,
    subTotal: taxable,
    cgst,
    sgst,
    igst,
    taxAmount,
    otherCharges,
    roundOff,
    totalAmount,
  };
}

module.exports = { computeInvoice, round2 };
