const STORAGE_KEY = 'finbook_admin_token';
let currentTab = 'vouchers';

const loginBox = document.getElementById('loginBox');
const dashboardBox = document.getElementById('dashboardBox');
const loginForm = document.getElementById('loginForm');
const adminUsernameInput = document.getElementById('adminUsernameInput');
const adminPasswordInput = document.getElementById('adminPasswordInput');
const loginError = document.getElementById('loginError');
const refreshBtn = document.getElementById('refreshBtn');
const logoutBtn = document.getElementById('logoutBtn');
const kpiGrid = document.getElementById('kpiGrid');
const tableContainer = document.getElementById('tableContainer');

function getToken() {
  return localStorage.getItem(STORAGE_KEY) || '';
}

async function api(path, options = {}) {
  const res = await fetch(`/api/v1/admin${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-admin-token': getToken(),
      ...(options.headers || {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Request failed');
  return data;
}

function badge(val) {
  const safe = String(val || '');
  return `<span class="badge badge-${safe}">${safe.toUpperCase()}</span>`;
}

async function loadOverview() {
  const ov = await api('/overview');
  const cards = [
    ['Total Sales', `₹${Math.round(ov.totalSales)}`],
    ['Pending Approvals', ov.pendingApprovals],
    ['Vouchers', ov.vouchersCount],
    ['Parties', ov.partiesCount],
    ['Items', ov.itemsCount],
    ['Companies', ov.companiesCount],
    ['Users', ov.usersCount],
  ];
  kpiGrid.innerHTML = cards
    .map(([t, v]) => `<div class="card" style="margin:0"><div class="kpi-title">${t}</div><div class="kpi-val">${v}</div></div>`)
    .join('');
}

async function updateStatus(entityType, id, payload) {
  await api(`/${entityType}/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  await refreshAll();
}

function renderTable(tab, rows) {
  if (!rows.length) {
    tableContainer.innerHTML = '<p style="color:#64748b">No records found.</p>';
    return;
  }

  if (tab === 'vouchers') {
    tableContainer.innerHTML = `<table>
      <thead><tr><th>Number</th><th>Type</th><th>Party</th><th>Date</th><th>Total</th><th>Sync</th><th>Approval</th><th>Actions</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><b>${r.voucherNumber}</b></td>
        <td>${r.voucherType}</td>
        <td>${r.partyName}</td>
        <td>${r.date}</td>
        <td>₹${Math.round(r.totalAmount)}</td>
        <td>${badge(r.syncStatus)}</td>
        <td>${badge(r.approvalStatus)}</td>
        <td>
          <button class="btn btn-success" data-act="vouchers|${r._id}|approve">Approve</button>
          <button class="btn btn-danger" data-act="vouchers|${r._id}|reject">Reject</button>
          <button class="btn btn-primary" data-act="vouchers|${r._id}|sync">Mark Synced</button>
        </td>
      </tr>`).join('')}</tbody></table>`;
  } else if (tab === 'parties') {
    tableContainer.innerHTML = `<table>
      <thead><tr><th>Name</th><th>Group</th><th>GSTIN</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><b>${r.name}</b></td>
        <td>${r.groupName}</td>
        <td>${r.gstin || '-'}</td>
        <td>₹${Math.round(r.closingBalance || 0)}</td>
        <td>${badge(r.approvalStatus)}</td>
        <td>
          <button class="btn btn-success" data-act="parties|${r._id}|approve">Approve</button>
          <button class="btn btn-danger" data-act="parties|${r._id}|reject">Reject</button>
        </td>
      </tr>`).join('')}</tbody></table>`;
  } else if (tab === 'items') {
    tableContainer.innerHTML = `<table>
      <thead><tr><th>Item</th><th>Group</th><th>Unit</th><th>Price</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><b>${r.name}</b></td>
        <td>${r.groupName}</td>
        <td>${r.unit}</td>
        <td>₹${Math.round(r.salePrice || 0)}</td>
        <td>${r.stockQty || 0}</td>
        <td>${badge(r.approvalStatus)}</td>
        <td>
          <button class="btn btn-success" data-act="items|${r._id}|approve">Approve</button>
          <button class="btn btn-danger" data-act="items|${r._id}|reject">Reject</button>
        </td>
      </tr>`).join('')}</tbody></table>`;
  } else if (tab === 'companies') {
    tableContainer.innerHTML = `<table>
      <thead><tr><th>Company Name</th><th>GSTIN</th><th>Sync Mode</th><th>Created</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><b>${r.name}</b></td>
        <td>${r.gstin || '-'}</td>
        <td>${r.syncMode || 'cloud'}</td>
        <td>${new Date(r.createdAt).toLocaleDateString()}</td>
      </tr>`).join('')}</tbody></table>`;
  } else {
    tableContainer.innerHTML = `<table>
      <thead><tr><th>Identifier</th><th>Name</th><th>Created</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><b>${r.identifier}</b></td>
        <td>${r.name || 'FinBook User'}</td>
        <td>${new Date(r.createdAt).toLocaleDateString()}</td>
      </tr>`).join('')}</tbody></table>`;
  }
}

async function loadTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  tableContainer.innerHTML = 'Loading...';
  const res = await api(`/${tab}`);
  renderTable(tab, res.data || []);
}

async function refreshAll() {
  await loadOverview();
  await loadTab(currentTab);
}

async function tryUnlock() {
  loginError.textContent = '';
  try {
    await refreshAll();
    loginBox.classList.add('hidden');
    dashboardBox.classList.remove('hidden');
    refreshBtn.classList.remove('hidden');
    logoutBtn.classList.remove('hidden');
  } catch (err) {
    loginError.textContent = err.message;
  }
}

async function signIn() {
  loginError.textContent = '';
  try {
    const res = await fetch('/api/v1/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: adminUsernameInput.value.trim(),
        password: adminPasswordInput.value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || 'Invalid credentials');
    localStorage.setItem(STORAGE_KEY, data.token);
    await tryUnlock();
  } catch (err) {
    loginError.textContent = err.message;
  }
}

loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  signIn();
});

refreshBtn.addEventListener('click', refreshAll);

logoutBtn.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEY);
  dashboardBox.classList.add('hidden');
  refreshBtn.classList.add('hidden');
  logoutBtn.classList.add('hidden');
  loginBox.classList.remove('hidden');
});

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => loadTab(btn.dataset.tab));
});

tableContainer.addEventListener('click', (e) => {
  const act = e.target?.dataset?.act;
  if (!act) return;
  const [entityType, id, action] = act.split('|');
  if (action === 'approve') updateStatus(entityType, id, { approvalStatus: 'approved' });
  if (action === 'reject') updateStatus(entityType, id, { approvalStatus: 'rejected' });
  if (action === 'sync') updateStatus(entityType, id, { syncStatus: 'synced' });
});

if (getToken()) tryUnlock();
