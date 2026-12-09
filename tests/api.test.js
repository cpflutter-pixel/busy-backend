const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const request = require('supertest');

process.env.JWT_SECRET = 'test_secret_that_is_definitely_longer_than_32_chars';
process.env.ADMIN_KEY = 'test-admin-key-123';
process.env.FIXED_DEV_OTP = '1234';
process.env.OTP_RATE_LIMIT = '1000';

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
