const { computeInvoice } = require('../src/services/tax.service');
const cases = require('./fixtures/tax_cases.json');

describe('GST calculation (shared fixtures)', () => {
  test.each(cases.map((c) => [c.name, c]))('%s', (_name, c) => {
    const r = computeInvoice(c.input);
    for (const [k, v] of Object.entries(c.expect)) expect([k, r[k]]).toEqual([k, v]);
    // Totals always add up.
    expect(Math.round((r.subTotal + r.taxAmount + r.otherCharges + r.roundOff) * 100) / 100).toBe(r.totalAmount);
  });
});
