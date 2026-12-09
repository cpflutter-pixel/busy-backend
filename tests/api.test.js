const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const request = require('supertest');

process.env.JWT_SECRET = 'test_secret_that_is_definitely_longer_than_32_chars';
process.env.ADMIN_KEY = 'test-admin-key-123';
process.env.FIXED_DEV_OTP = '1234';
process.env.OTP_RATE_LIMIT = '1000';
process.env.API_RATE_LIMIT = '100000';

const app = require('../src/app');

let mongo;
const admin = { 'x-admin-key': process.env.ADMIN_KEY };

async function login(identifier) {
  await request(app).post('/api/v1/auth/request-otp').send({ identifier }).expect(200);
  const res = await request(app)
    .post('/api/v1/auth/verify-otp')
    .send({ identifier, otp: '1234' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.accessToken}` };
}

async function createCompany(ownerIdentifier, name = 'Shree Traders') {
  const res = await request(app)
    .post('/api/v1/admin/companies')
    .set(admin)
    .send({ name, ownerIdentifier, fyStartYear: 2026, stateCode: '24' })
    .expect(201);
  return String(res.body.data._id);
}

beforeAll(async () => {
  // Replica set so voucher transactions run exactly as on Atlas.
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all(
    Object.values(mongoose.connection.collections).map((c) => c.deleteMany({}))
  );
});

describe('auth', () => {
  test('wrong OTP is rejected and locks after 5 attempts', async () => {
    const identifier = 'a@example.com';
    await request(app).post('/api/v1/auth/request-otp').send({ identifier }).expect(200);
    for (let i = 0; i < 5; i += 1) {
      await request(app).post('/api/v1/auth/verify-otp').send({ identifier, otp: '0000' }).expect(401);
    }
    const res = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ identifier, otp: '1234' })
      .expect(401);
    expect(res.body.message).toMatch(/Too many/);
  });

  test('invalid identifier is rejected', async () => {
    await request(app).post('/api/v1/auth/request-otp').send({ identifier: '123' }).expect(400);
  });
});

describe('companies', () => {
  test('new user gets no auto-created company', async () => {
    const auth = await login('new@example.com');
    const res = await request(app).get('/api/v1/companies').set(auth).expect(200);
    expect(res.body.data).toEqual([]);
  });

  test('admin-created company is visible to owner and assigned member only', async () => {
    const companyId = await createCompany('owner@example.com');
    const owner = await login('owner@example.com');
    const staff = await login('staff@example.com');

    let res = await request(app).get('/api/v1/companies').set(owner).expect(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].financialYears[0].label).toBe('FY 2026-27');

    res = await request(app).get('/api/v1/companies').set(staff).expect(200);
    expect(res.body.data).toHaveLength(0);

    await request(app)
      .post(`/api/v1/admin/companies/${companyId}/members`)
      .set(admin)
      .send({ identifier: 'staff@example.com' })
      .expect(201);
    res = await request(app).get('/api/v1/companies').set(staff).expect(200);
    expect(res.body.data).toHaveLength(1);
  });

  test('admin requires the key', async () => {
    await request(app).get('/api/v1/admin/overview').expect(401);
    await request(app).get('/api/v1/admin/overview?key=test-admin-key-123').expect(401);
  });

  test('duplicate FY is rejected', async () => {
    const companyId = await createCompany('owner@example.com');
    await request(app)
      .post(`/api/v1/admin/companies/${companyId}/financial-years`)
      .set(admin)
      .send({ startYear: 2026 })
      .expect(409);
    await request(app)
      .post(`/api/v1/admin/companies/${companyId}/financial-years`)
      .set(admin)
      .send({ startYear: 2027 })
      .expect(201);
  });
});

describe('company access guard', () => {
  test('another user cannot read or change company data', async () => {
    const companyId = await createCompany('owner@example.com');
    const owner = await login('owner@example.com');
    const stranger = await login('stranger@example.com');

    const party = await request(app)
      .post('/api/v1/masters/parties')
      .set(owner)
      .send({ companyId, name: 'Ramesh Stores', groupName: 'Sundry Debtors' })
      .expect(201);
    const partyId = party.body.data._id;

    await request(app).get(`/api/v1/masters/parties?companyId=${companyId}`).set(stranger).expect(403);
    await request(app)
      .put(`/api/v1/masters/parties/${partyId}`)
      .set(stranger)
      .send({ companyId, name: 'Hacked' })
      .expect(403);
    await request(app).get(`/api/v1/dashboard/summary?companyId=${companyId}`).set(stranger).expect(403);
    await request(app).get(`/api/v1/reports/dayBook?companyId=${companyId}`).set(stranger).expect(403);

    // Stranger with their own company still cannot touch the owner's record by id.
    const otherCompany = await createCompany('stranger@example.com', 'Other Co');
    await request(app)
      .delete(`/api/v1/masters/parties/${partyId}?companyId=${otherCompany}`)
      .set(stranger)
      .expect(404);
  });

  test('mass assignment of companyId is ignored', async () => {
    const companyId = await createCompany('owner@example.com');
    const otherCompany = await createCompany('other@example.com', 'Other Co');
    const owner = await login('owner@example.com');
    const res = await request(app)
      .post(`/api/v1/masters/items?companyId=${companyId}`)
      .set(owner)
      .send({ name: 'Pen', companyId: otherCompany, unit: 'Pcs' });
    expect(res.status).toBe(400);

    const ok = await request(app)
      .post('/api/v1/masters/items')
      .set(owner)
      .send({ companyId, name: 'Pen', unit: 'Pcs', approvalStatus: 'approved', _id: 'x', createdAt: 1 })
      .expect(201);
    expect(String(ok.body.data.companyId)).toBe(companyId);
  });
});

async function setupBooks() {
  const companyId = await createCompany('owner@example.com');
  const owner = await login('owner@example.com');
  const mk = async (path, body) =>
    (await request(app).post(`/api/v1/masters/${path}`).set(owner).send({ companyId, ...body }).expect(201))
      .body.data._id;
  const partyId = await mk('parties', { name: 'Ramesh Stores', groupName: 'Sundry Debtors' });
  const cashId = await mk('parties', { name: 'Cash', groupName: 'Cash-in-Hand', openingBalance: 1000 });
  const itemId = await mk('items', { name: 'Pen', unit: 'Pcs', salePrice: 10, openingStock: 20 });
  const get = async (path, id) =>
    (await request(app).get(`/api/v1/masters/${path}?companyId=${companyId}`).set(owner).expect(200))
      .body.data.find((r) => r._id === id);
  const voucher = (body, status = 201) =>
    request(app).post('/api/v1/vouchers').set(owner).send({ companyId, date: '2026-12-01', ...body }).expect(status);
  return { companyId, owner, partyId, cashId, itemId, get, voucher };
}

describe('vouchers & posting engine', () => {
  test('sale reduces stock and raises party balance; totals computed on server', async () => {
    const b = await setupBooks();
    const res = await b.voucher({
      voucherType: 'sale',
      partyId: b.partyId,
      totalAmount: 1, // ignored
      items: [{ itemId: b.itemId, qty: 5, rate: 100, taxPercent: 18 }],
    });
    expect(res.body.data.totalAmount).toBe(590);
    expect(res.body.data.taxAmount).toBe(90);
    expect(res.body.data.voucherNumber).toBe('INV/26-27/0001');
    expect((await b.get('items', b.itemId)).stockQty).toBe(15);
    expect((await b.get('parties', b.partyId)).closingBalance).toBe(590);

    const second = await b.voucher({
      voucherType: 'sale',
      partyId: b.partyId,
      items: [{ itemId: b.itemId, qty: 1, rate: 10 }],
    });
    expect(second.body.data.voucherNumber).toBe('INV/26-27/0002');
  });

  test('cancel and reject reverse exactly; approve re-posts', async () => {
    const b = await setupBooks();
    const id = (
      await b.voucher({ voucherType: 'purchase', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 10, rate: 5 }] })
    ).body.data._id;
    expect((await b.get('items', b.itemId)).stockQty).toBe(30);

    const approval = (status) =>
      request(app).patch(`/api/v1/vouchers/${id}/approval`).set(b.owner).send({ companyId: b.companyId, status });
    await approval('rejected').expect(200);
    expect((await b.get('items', b.itemId)).stockQty).toBe(20);
    await approval('approved').expect(200);
    expect((await b.get('items', b.itemId)).stockQty).toBe(30);

    await request(app).post(`/api/v1/vouchers/${id}/cancel`).set(b.owner).send({ companyId: b.companyId }).expect(200);
    expect((await b.get('items', b.itemId)).stockQty).toBe(20);
    expect((await b.get('parties', b.partyId)).closingBalance).toBe(0);
    await request(app).post(`/api/v1/vouchers/${id}/cancel`).set(b.owner).send({ companyId: b.companyId }).expect(409);
  });

  test('edit reverses old effects and applies new ones', async () => {
    const b = await setupBooks();
    const id = (
      await b.voucher({ voucherType: 'sale', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 5, rate: 100 }] })
    ).body.data._id;
    await request(app)
      .put(`/api/v1/vouchers/${id}`)
      .set(b.owner)
      .send({ companyId: b.companyId, date: '2026-12-02', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 2, rate: 100 }] })
      .expect(200);
    expect((await b.get('items', b.itemId)).stockQty).toBe(18);
    expect((await b.get('parties', b.partyId)).closingBalance).toBe(200);
  });

  test('receipt moves money from party to cash account', async () => {
    const b = await setupBooks();
    await b.voucher({ voucherType: 'sale', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 5, rate: 100 }] });
    await b.voucher({ voucherType: 'receipt', partyId: b.partyId, accountId: b.cashId, totalAmount: 300 });
    expect((await b.get('parties', b.partyId)).closingBalance).toBe(200);
    expect((await b.get('parties', b.cashId)).closingBalance).toBe(1300);
  });

  test('purchase return reduces stock and party payable', async () => {
    const b = await setupBooks();
    await b.voucher({ voucherType: 'purchaseReturn', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 3, rate: 10 }] });
    expect((await b.get('items', b.itemId)).stockQty).toBe(17);
    expect((await b.get('parties', b.partyId)).closingBalance).toBe(30);
  });

  test('validation: party, master items, FY date, amount', async () => {
    const b = await setupBooks();
    await b.voucher({ voucherType: 'sale', items: [{ itemId: b.itemId, qty: 1, rate: 1 }] }, 400);
    await b.voucher({ voucherType: 'sale', partyId: b.partyId, items: [{ itemName: 'Free text', qty: 1, rate: 1 }] }, 400);
    await b.voucher({ voucherType: 'sale', partyId: b.partyId, date: '2025-01-01', items: [{ itemId: b.itemId, qty: 1, rate: 1 }] }, 400);
    await b.voucher({ voucherType: 'receipt', partyId: b.partyId, totalAmount: 0 }, 400);
    await b.voucher({ voucherType: 'sale', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 0, rate: 1 }] }, 400);
  });

  test('retried upload with the same clientId does not duplicate', async () => {
    const b = await setupBooks();
    const body = { voucherType: 'sale', partyId: b.partyId, clientId: 'vch_1', items: [{ itemId: b.itemId, qty: 1, rate: 10 }] };
    const first = await b.voucher(body, 201);
    const again = await b.voucher(body, 200);
    expect(again.body.data._id).toBe(first.body.data._id);
    expect((await b.get('items', b.itemId)).stockQty).toBe(19);
  });

  test('sales order converts only once and posts the sale', async () => {
    const b = await setupBooks();
    const order = await b.voucher({ voucherType: 'salesOrder', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 4, rate: 10 }] });
    expect((await b.get('items', b.itemId)).stockQty).toBe(20); // orders do not move stock
    const id = order.body.data._id;
    const sale = await request(app).post(`/api/v1/vouchers/${id}/convert`).set(b.owner).send({ companyId: b.companyId }).expect(201);
    expect(sale.body.data.voucherType).toBe('sale');
    expect((await b.get('items', b.itemId)).stockQty).toBe(16);
    await request(app).post(`/api/v1/vouchers/${id}/convert`).set(b.owner).send({ companyId: b.companyId }).expect(409);
  });

  test('converted sale keeps the order discounts and charges', async () => {
    const b = await setupBooks();
    const order = await b.voucher({
      voucherType: 'salesOrder',
      partyId: b.partyId,
      billDiscount: 5,
      otherCharges: 20,
      items: [{ itemId: b.itemId, qty: 4, rate: 100, taxPercent: 18, discountPercent: 10 }],
    });
    const sale = await request(app)
      .post(`/api/v1/vouchers/${order.body.data._id}/convert`)
      .set(b.owner)
      .send({ companyId: b.companyId, date: order.body.data.date })
      .expect(201);
    const s = sale.body.data;
    expect(s.totalAmount).toBe(order.body.data.totalAmount);
    expect(s.billDiscount).toBe(5);
    expect(s.otherCharges).toBe(20);
    expect(s.items[0].discountPercent).toBe(10);
    expect(s.date).toBe(order.body.data.date);
  });

  test('party/item used in vouchers cannot be deleted; opening edit shifts balance', async () => {
    const b = await setupBooks();
    await b.voucher({ voucherType: 'sale', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 5, rate: 10 }] });
    await request(app).delete(`/api/v1/masters/parties/${b.partyId}?companyId=${b.companyId}`).set(b.owner).expect(409);
    await request(app).delete(`/api/v1/masters/items/${b.itemId}?companyId=${b.companyId}`).set(b.owner).expect(409);

    await request(app)
      .put(`/api/v1/masters/items/${b.itemId}`)
      .set(b.owner)
      .send({ companyId: b.companyId, name: 'Pen', openingStock: 25, stockQty: 999 })
      .expect(200);
    expect((await b.get('items', b.itemId)).stockQty).toBe(20); // 15 + (25 - 20); stockQty ignored
  });
});

describe('dashboard & reports', () => {
  test('summary respects date range; unsupported reports return 404', async () => {
    const b = await setupBooks();
    for (const [date, rate] of [
      ['2026-11-10', 1000],
      ['2026-12-05', 500],
    ]) {
      await b.voucher({ voucherType: 'sale', partyId: b.partyId, date, items: [{ itemId: b.itemId, qty: 1, rate }] });
    }
    const { companyId, owner } = b;

    let res = await request(app)
      .get(`/api/v1/dashboard/summary?companyId=${companyId}&from=2026-12-01&to=2026-12-31`)
      .set(owner)
      .expect(200);
    expect(res.body.salesTotal).toBe(500);

    res = await request(app).get(`/api/v1/dashboard/summary?companyId=${companyId}`).set(owner).expect(200);
    expect(res.body.salesTotal).toBe(1500);
    expect(res.body.receivablesTotal).toBe(1500);
    expect(res.body.cashBalance).toBe(1000);

    res = await request(app).get(`/api/v1/reports/dayBook?companyId=${companyId}`).set(owner).expect(200);
    expect(res.body.rows).toHaveLength(2);

    await request(app).get(`/api/v1/reports/bcnStockReport?companyId=${companyId}`).set(owner).expect(404);
  });
});

describe('P3 masters', () => {
  test('groups and units are seeded; custom ones can be added, renamed and protected', async () => {
    const b = await setupBooks();
    const list = async (path) =>
      (await request(app).get(`/api/v1/masters/${path}?companyId=${b.companyId}`).set(b.owner).expect(200)).body.data;
    expect((await list('account-groups')).map((g) => g.name)).toContain('Sundry Creditors');
    expect((await list('units')).map((u) => u.name)).toContain('Kg');

    const g = await request(app).post('/api/v1/masters/item-groups').set(b.owner)
      .send({ companyId: b.companyId, name: 'Stationery' }).expect(201);
    await request(app).post('/api/v1/masters/item-groups').set(b.owner)
      .send({ companyId: b.companyId, name: 'stationery' }).expect(409);
    const item = await request(app).post('/api/v1/masters/items').set(b.owner)
      .send({ companyId: b.companyId, name: 'Notebook', groupName: 'stationery', unit: 'pcs' }).expect(201);
    expect(item.body.data.groupName).toBe('Stationery');
    expect(item.body.data.unit).toBe('Pcs');

    await request(app).delete(`/api/v1/masters/item-groups/${g.body.data._id}?companyId=${b.companyId}`)
      .set(b.owner).expect(409);
    await request(app).put(`/api/v1/masters/item-groups/${g.body.data._id}`).set(b.owner)
      .send({ companyId: b.companyId, name: 'Office' }).expect(200);
    expect((await b.get('items', item.body.data._id)).groupName).toBe('Office');

    const sys = (await list('units')).find((u) => u.name === 'Pcs');
    await request(app).delete(`/api/v1/masters/units/${sys._id}?companyId=${b.companyId}`).set(b.owner).expect(409);
  });

  test('party validation: unknown group, bad GSTIN, duplicate name; GSTIN fills state', async () => {
    const b = await setupBooks();
    const post = (body, code) =>
      request(app).post('/api/v1/masters/parties').set(b.owner).send({ companyId: b.companyId, ...body }).expect(code);
    await post({ name: 'X', groupName: 'Nope' }, 400);
    await post({ name: 'X', gstin: '24ABCDE1234F1Z' }, 400);
    await post({ name: 'ramesh stores' }, 409);
    const ok = await post({ name: 'Mehta', gstin: '24abcde1234f1z5', creditDays: 30, pincode: '380001' }, 201);
    expect(ok.body.data.stateCode).toBe('24');
    expect(ok.body.data.gstRegType).toBe('regular');
    await post({ name: 'Y', gstin: '24ABCDE1234F1Z5', stateCode: '27' }, 400);
  });

  test('item fields and filters', async () => {
    const b = await setupBooks();
    await request(app).post('/api/v1/masters/items').set(b.owner)
      .send({ companyId: b.companyId, name: 'Old', gstRate: 7 }).expect(400);
    await request(app).post('/api/v1/masters/items').set(b.owner)
      .send({ companyId: b.companyId, name: 'Old', gstRate: 5, mrp: 50, reorderLevel: 3, isActive: false }).expect(201);
    const active = await request(app).get(`/api/v1/masters/items?companyId=${b.companyId}&active=true`).set(b.owner);
    expect(active.body.data.map((i) => i.name)).toEqual(['Pen']);
  });
});

describe('inactive masters', () => {
  test('inactive item is refused in a new voucher', async () => {
    const b = await setupBooks();
    await request(app).put(`/api/v1/masters/items/${b.itemId}`).set(b.owner)
      .send({ companyId: b.companyId, isActive: false }).expect(200);
    const res = await b.voucher(
      { voucherType: 'sale', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 1, rate: 10 }] },
      400
    );
    expect(res.body.message).toMatch(/inactive/);
  });
});

describe('P4 GST on vouchers', () => {
  test('same state → CGST+SGST; other state → IGST; discounts, freight and round off', async () => {
    const b = await setupBooks();
    const local = await b.voucher({
      voucherType: 'sale',
      partyId: b.partyId, // no state → company state (24)
      items: [{ itemId: b.itemId, qty: 5, rate: 100, taxPercent: 18 }],
    });
    expect([local.body.data.cgst, local.body.data.sgst, local.body.data.igst]).toEqual([45, 45, 0]);
    expect(local.body.data.placeOfSupply).toBe('24');

    const outside = (
      await request(app).post('/api/v1/masters/parties').set(b.owner)
        .send({ companyId: b.companyId, name: 'Pune Traders', gstin: '27ABCDE1234F1Z5' }).expect(201)
    ).body.data._id;
    const res = await b.voucher({
      voucherType: 'sale',
      partyId: outside,
      billDiscount: 10,
      otherCharges: 20.3,
      items: [{ itemId: b.itemId, qty: 2, rate: 105, discountPercent: 10, taxPercent: 12 }],
    });
    const v = res.body.data;
    // 210 − 21 (10%) = 189 − 10 bill discount = 179 taxable; IGST 21.48; +20.3 = 220.78 → 221
    expect(v.isInterState).toBe(true);
    expect([v.subTotal, v.igst, v.cgst, v.roundOff, v.totalAmount]).toEqual([179, 21.48, 0, 0.22, 221]);
    expect((await b.get('parties', outside)).closingBalance).toBe(221);

    await b.voucher(
      { voucherType: 'sale', partyId: outside, items: [{ itemId: b.itemId, qty: 1, rate: 1, discountPercent: 120 }] },
      400
    );
  });
});

describe('P5 idempotent master upload', () => {
  test('same clientId returns the existing party instead of a duplicate', async () => {
    const b = await setupBooks();
    const body = { companyId: b.companyId, name: 'Offline Party', clientId: 'party_123' };
    const first = await request(app).post('/api/v1/masters/parties').set(b.owner).send(body).expect(201);
    const again = await request(app).post('/api/v1/masters/parties').set(b.owner).send(body).expect(200);
    expect(again.body.data._id).toBe(first.body.data._id);
  });
});

describe('P6 reports', () => {
  async function books() {
    const b = await setupBooks(); // Ramesh (debtor), Cash opening 1000, Pen opening 20
    const supplier = (
      await request(app).post('/api/v1/masters/parties').set(b.owner)
        .send({ companyId: b.companyId, name: 'Supplier', groupName: 'Sundry Creditors', openingBalance: -500 }).expect(201)
    ).body.data._id;
    await request(app).put(`/api/v1/masters/parties/${b.partyId}`).set(b.owner)
      .send({ companyId: b.companyId, openingBalance: 200, creditDays: 10 }).expect(200);
    await request(app).put(`/api/v1/masters/items/${b.itemId}`).set(b.owner)
      .send({ companyId: b.companyId, purchasePrice: 8 }).expect(200);
    const v = (body, date) => b.voucher({ ...body, ...(date ? { date } : {}) });
    await v({ voucherType: 'sale', partyId: b.partyId, items: [{ itemId: b.itemId, qty: 5, rate: 100, taxPercent: 18 }] }, '2026-11-01'); // 590
    await v({ voucherType: 'receipt', partyId: b.partyId, accountId: b.cashId, totalAmount: 300 }, '2026-11-20');
    await v({ voucherType: 'purchase', partyId: supplier, items: [{ itemId: b.itemId, qty: 10, rate: 8, taxPercent: 5 }] }, '2026-11-25'); // 84
    await v({ voucherType: 'payment', partyId: supplier, accountId: b.cashId, totalAmount: 100 }, '2026-12-01');
    const get = async (kind, q = '') =>
      (await request(app).get(`/api/v1/reports/${kind}?companyId=${b.companyId}${q}`).set(b.owner).expect(200)).body;
    return { ...b, supplier, get };
  }

  test('ledger has opening, running balance and matches the party balance', async () => {
    const b = await books();
    const all = await b.get('accountLedger', `&partyId=${b.partyId}`);
    const t = Object.fromEntries(all.totals.map((x) => [x.label, x.value]));
    expect(t.Opening).toBe('₹200.00 Dr');
    expect(t.Closing).toBe('₹490.00 Dr'); // 200 + 590 − 300
    expect((await b.get('accountLedger', `&partyId=${b.partyId}&from=2026-11-15`)).totals[0].value).toBe('₹790.00 Dr');
    const cash = await b.get('cashBook');
    expect(cash.totals.find((x) => x.label === 'Closing').value).toBe('₹1,200.00 Dr'); // 1000 + 300 − 100
  });

  test('trial balance balances', async () => {
    const b = await books();
    const tb = await b.get('trialBalance');
    expect(tb.totals.find((x) => x.label === 'Difference').value).toBe('₹0.00');
    expect(tb.rows.map((r) => r.primaryLabel)).toEqual(
      expect.arrayContaining(['Sales Accounts', 'Purchase Accounts', 'Duties & Taxes', 'Cash-in-Hand'])
    );
  });

  test('bills: FIFO matching, due dates and ageing', async () => {
    const b = await books();
    const bills = await b.get('billsReceivablePayable', '&to=2026-12-09');
    const t = Object.fromEntries(bills.totals.map((x) => [x.label, x.value]));
    expect(t.Receivable).toBe('₹490.00'); // receipt 300 cleared opening 200 + 100 of the sale
    expect(t.Payable).toBe('₹484.00'); // 500 opening + 84 − 100
    const ramesh = bills.rows.find((r) => r.primaryLabel.startsWith('Ramesh'));
    expect(ramesh.amountLabel).toBe('₹490.00 Receivable');
    expect(ramesh.secondaryLabel).toContain('due 2026-11-11');
    const ageing = await b.get('billsAgeing', '&to=2026-12-09');
    expect(ageing.totals.find((x) => x.label === '1-30 days').value).toBe('₹490.00');
  });

  test('stock status value, stock ledger, GST summary', async () => {
    const b = await books();
    const stock = await b.get('stockStatus');
    expect(stock.rows[0].amountLabel).toBe('25 Pcs'); // 20 − 5 + 10
    expect(stock.totals[0].value).toBe('₹200.00'); // 25 × 8
    const led = await b.get('stockLedger', `&itemId=${b.itemId}&from=2026-11-10`);
    expect(led.totals.find((x) => x.label === 'Opening').value).toBe('15 Pcs');
    const gst = await b.get('gstFiling');
    const g = Object.fromEntries(gst.totals.map((x) => [x.label, x.value]));
    expect(g['Output tax']).toBe('₹90.00');
    expect(g['Input tax credit']).toBe('₹4.00');
    expect(g['Net GST payable']).toBe('₹86.00');
  });

  test('every listed report runs', async () => {
    const b = await books();
    for (const kind of require('../src/services/reports.service').SUPPORTED_REPORTS) {
      const r = await b.get(kind, '&from=2026-04-01&to=2027-03-31');
      expect(Array.isArray(r.rows)).toBe(true);
    }
  });
});

describe('P7 rights, plans, notifications, config, profile', () => {
  async function withStaff(rights) {
    const b = await setupBooks();
    await request(app).post(`/api/v1/admin/companies/${b.companyId}/members`).set(admin)
      .send({ identifier: 'staff@example.com', rights }).expect(201);
    const staff = await login('staff@example.com');
    return { ...b, staff };
  }

  test('rights are enforced on the server and reported to the app', async () => {
    const b = await withStaff({ purchase: false });
    const list = await request(app).get('/api/v1/companies').set(b.staff).expect(200);
    expect(list.body.data[0].myRole).toBe('user');
    expect(list.body.data[0].myRights.purchase).toBe(false);
    expect(list.body.data[0].myRights.voucherApprove).toBe(false);

    const send = (body) => request(app).post('/api/v1/vouchers').set(b.staff)
      .send({ companyId: b.companyId, date: '2026-12-01', partyId: b.partyId, ...body });
    await send({ voucherType: 'purchase', items: [{ itemId: b.itemId, qty: 1, rate: 1 }] }).expect(403);
    const sale = await send({ voucherType: 'sale', items: [{ itemId: b.itemId, qty: 1, rate: 10 }] }).expect(201);
    await request(app).patch(`/api/v1/vouchers/${sale.body.data._id}/approval`).set(b.staff)
      .send({ companyId: b.companyId, status: 'approved' }).expect(403);
    await request(app).get(`/api/v1/reports/gstFiling?companyId=${b.companyId}`).set(b.staff).expect(403);
    // Staff cannot set their own rights any more.
    await request(app).put('/api/v1/settings/user-rights').set(b.staff)
      .send({ companyId: b.companyId, rights: { purchase: true } }).expect(404);
    // New master by a non-approver stays pending even if "approved" is sent.
    const p = await request(app).post('/api/v1/masters/parties').set(b.staff)
      .send({ companyId: b.companyId, name: 'Staff Party', approvalStatus: 'approved' }).expect(201);
    expect(p.body.data.approvalStatus).toBe('pending');

    // Owner approves the voucher → staff gets a notification.
    await request(app).patch(`/api/v1/vouchers/${sale.body.data._id}/approval`).set(b.owner)
      .send({ companyId: b.companyId, status: 'rejected' }).expect(200);
    const n = await request(app).get(`/api/v1/settings/notifications?companyId=${b.companyId}`).set(b.staff).expect(200);
    expect(n.body.unread).toBe(1);
    expect(n.body.data[0].title).toBe('Voucher rejected');
    await request(app).post('/api/v1/settings/notifications/read').set(b.staff).send({ companyId: b.companyId }).expect(200);
    const n2 = await request(app).get(`/api/v1/settings/notifications?companyId=${b.companyId}`).set(b.staff).expect(200);
    expect(n2.body.unread).toBe(0);

    // Admin grants the right.
    const staffUser = list.body.data[0];
    const members = (await request(app).get('/api/v1/admin/companies').set(admin)).body.data
      .find((c) => String(c._id) === b.companyId).members;
    const staffId = members.find((m) => m.identifier === 'staff@example.com').userId;
    await request(app).patch(`/api/v1/admin/companies/${b.companyId}/members/${staffId}`).set(admin)
      .send({ rights: { purchase: true } }).expect(200);
    await send({ voucherType: 'purchase', items: [{ itemId: b.itemId, qty: 1, rate: 1 }] }).expect(201);
    expect(staffUser).toBeTruthy();
  });

  test('plan user limit, upgrade request, expired plan is read-only', async () => {
    const b = await withStaff();
    await request(app).post(`/api/v1/admin/companies/${b.companyId}/members`).set(admin)
      .send({ identifier: 'third@example.com' }).expect(409); // free = 2 users

    await request(app).post('/api/v1/settings/upgrade-request').set(b.owner)
      .send({ companyId: b.companyId, plan: 'lite' }).expect(201);
    const reqs = (await request(app).get('/api/v1/admin/upgrade-requests').set(admin)).body.data;
    await request(app).patch(`/api/v1/admin/upgrade-requests/${reqs[0]._id}`).set(admin)
      .send({ status: 'approved' }).expect(200);
    const sub = await request(app).get(`/api/v1/settings/subscription?companyId=${b.companyId}`).set(b.owner).expect(200);
    expect(sub.body.data.name).toBe('lite');
    await request(app).post(`/api/v1/admin/companies/${b.companyId}/members`).set(admin)
      .send({ identifier: 'third@example.com' }).expect(201);

    await request(app).patch(`/api/v1/admin/companies/${b.companyId}/plan`).set(admin)
      .send({ plan: 'lite', validUntil: '2020-01-01' }).expect(200);
    const blocked = await b.voucher({ voucherType: 'receipt', partyId: b.partyId, totalAmount: 5 }, 402);
    expect(blocked.body.code || blocked.body.message).toBeTruthy();
    await request(app).get(`/api/v1/dashboard/summary?companyId=${b.companyId}`).set(b.owner).expect(200);
    await request(app).post('/api/v1/settings/upgrade-request').set(b.owner)
      .send({ companyId: b.companyId, plan: 'pro' }).expect(201);
  });

  test('app config is public and editable by admin; profile can be updated', async () => {
    const pub = await request(app).get('/api/v1/app-config').expect(200);
    expect(pub.body.data.maintenanceMode).toBe(false);
    await request(app).put('/api/v1/admin/app-config').set(admin).send({ minSupportedVersion: 'x' }).expect(400);
    await request(app).put('/api/v1/admin/app-config').set(admin)
      .send({ minSupportedVersion: '1.2.0', maintenanceMode: true }).expect(200);
    expect((await request(app).get('/api/v1/app-config')).body.data.minSupportedVersion).toBe('1.2.0');
    await request(app).put('/api/v1/admin/app-config').set(admin).send({ maintenanceMode: false }).expect(200);

    const me = await login('owner@example.com');
    await request(app).put('/api/v1/auth/me').set(me).send({ name: 'Ramesh Shah', email: 'bad' }).expect(400);
    const ok = await request(app).put('/api/v1/auth/me').set(me).send({ name: 'Ramesh Shah' }).expect(200);
    expect(ok.body.data.name).toBe('Ramesh Shah');
  });
});
