const STORAGE_KEY = 'finbook_admin_key';
let currentTab = 'vouchers';

const loginBox = document.getElementById('loginBox');
const dashboardBox = document.getElementById('dashboardBox');
const adminKeyInput = document.getElementById('adminKeyInput');
const loginError = document.getElementById('loginError');
const refreshBtn = document.getElementById('refreshBtn');
const logoutBtn = document.getElementById('logoutBtn');
const kpiGrid = document.getElementById('kpiGrid');
const tableContainer = document.getElementById('tableContainer');
const companyForm = document.getElementById('companyForm');

/** Escapes text before it is placed inside HTML (prevents XSS). */
function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inr(n) {
  return `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
}

function getKey() {
  return sessionStorage.getItem(STORAGE_KEY) || '';
}

async function api(path, options = {}) {
  const res = await fetch(`/api/v1/admin${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-admin-key': getKey(),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Request failed (${res.status})`);
  return data;
}

function badge(val) {
  const safe = esc(val || '');
  return `<span class="badge badge-${safe}">${safe.toUpperCase()}</span>`;
}

async function loadOverview() {
  const ov = await api('/overview');
  const cards = [
    ['Total Sales', inr(ov.totalSales)],
    ['Pending Approvals', ov.pendingApprovals],
    ['Vouchers', ov.vouchersCount],
    ['Parties', ov.partiesCount],
    ['Items', ov.itemsCount],
    ['Companies', ov.companiesCount],
    ['Users', ov.usersCount],
  ];
  kpiGrid.innerHTML = cards
    .map(
      ([t, v]) =>
        `<div class="card" style="margin:0"><div class="kpi-title">${esc(t)}</div><div class="kpi-val">${esc(v)}</div></div>`
    )
    .join('');
}

async function runAction(fn) {
  try {
    await fn();
    await refreshAll();
  } catch (err) {
    alert(err.message);
  }
}

function renderCompanies(rows) {
  return `<table>
    <thead><tr><th>Company</th><th>Owner</th><th>Members</th><th>Financial Years</th><th>Actions</th></tr></thead>
    <tbody>${rows
      .map((r) => {
        const members = (r.members || [])
          .filter((m) => m.role !== 'owner')
          .map(
            (m) =>
              `<span class="chip">${esc(m.identifier)} (${esc(m.role)}) <button title="Remove" data-act="removeMember|${esc(r._id)}|${esc(m.userId)}">×</button></span>`
          )
          .join('');
        const years = (r.financialYears || [])
          .map((fy) => `<span class="chip">${esc(fy.label)}${fy.isActive ? ' ✓' : ''}</span>`)
          .join('');
        return `<tr>
          <td><b>${esc(r.name)}</b><div class="muted">GSTIN: ${esc(r.gstin || '-')}</div></td>
          <td>${esc(r.owner?.identifier || '-')}</td>
          <td>${members || '<span class="muted">Owner only</span>'}</td>
          <td>${years || '<span class="muted">None</span>'}</td>
          <td>
            <button class="btn btn-primary" data-act="addMember|${esc(r._id)}">Add user</button>
            <button class="btn btn-success" data-act="addFy|${esc(r._id)}">Add FY</button>
            <button class="btn btn-primary" data-act="editCompany|${esc(r._id)}">Edit</button>
          </td>
        </tr>`;
      })
      .join('')}</tbody></table>`;
}

let lastRows = [];

function renderTable(tab, rows) {
  lastRows = rows;
  companyForm.classList.toggle('hidden', tab !== 'companies');
  if (!rows.length) {
    tableContainer.innerHTML = '<p style="color:#64748b">No records found.</p>';
    return;
  }

  if (tab === 'vouchers') {
    tableContainer.innerHTML = `<table>
      <thead><tr><th>Number</th><th>Type</th><th>Party</th><th>Date</th><th>Total</th><th>Sync</th><th>Approval</th><th>Actions</th></tr></thead>
      <tbody>${rows
        .map(
          (r) => `<tr>
        <td><b>${esc(r.voucherNumber)}</b></td>
        <td>${esc(r.voucherType)}</td>
        <td>${esc(r.partyName)}</td>
        <td>${esc(r.date)}</td>
        <td>${inr(r.totalAmount)}</td>
        <td>${badge(r.syncStatus)}</td>
        <td>${badge(r.approvalStatus)}</td>
        <td>${
          r.approvalStatus === 'cancelled'
            ? '<span class="muted">Cancelled</span>'
            : `<button class="btn btn-success" data-act="status|vouchers|${esc(r._id)}|approve">Approve</button>
               <button class="btn btn-danger" data-act="status|vouchers|${esc(r._id)}|reject">Reject</button>`
        }</td>
      </tr>`
        )
        .join('')}</tbody></table>`;
  } else if (tab === 'parties') {
    tableContainer.innerHTML = `<table>
      <thead><tr><th>Name</th><th>Group</th><th>GSTIN</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${rows
        .map(
          (r) => `<tr>
        <td><b>${esc(r.name)}</b></td>
        <td>${esc(r.groupName)}</td>
        <td>${esc(r.gstin || '-')}</td>
        <td>${inr(r.closingBalance)}</td>
        <td>${badge(r.approvalStatus)}</td>
        <td>
          <button class="btn btn-success" data-act="status|parties|${esc(r._id)}|approve">Approve</button>
          <button class="btn btn-danger" data-act="status|parties|${esc(r._id)}|reject">Reject</button>
        </td>
      </tr>`
        )
        .join('')}</tbody></table>`;
  } else if (tab === 'items') {
    tableContainer.innerHTML = `<table>
      <thead><tr><th>Item</th><th>Group</th><th>Unit</th><th>Price</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${rows
        .map(
          (r) => `<tr>
        <td><b>${esc(r.name)}</b></td>
        <td>${esc(r.groupName)}</td>
        <td>${esc(r.unit)}</td>
        <td>${inr(r.salePrice)}</td>
        <td>${esc(r.stockQty || 0)}</td>
        <td>${badge(r.approvalStatus)}</td>
        <td>
          <button class="btn btn-success" data-act="status|items|${esc(r._id)}|approve">Approve</button>
          <button class="btn btn-danger" data-act="status|items|${esc(r._id)}|reject">Reject</button>
        </td>
      </tr>`
        )
        .join('')}</tbody></table>`;
  } else if (tab === 'companies') {
    tableContainer.innerHTML = renderCompanies(rows);
  } else {
    tableContainer.innerHTML = `<table>
      <thead><tr><th>Identifier</th><th>Name</th><th>Created</th></tr></thead>
      <tbody>${rows
        .map(
          (r) => `<tr>
        <td><b>${esc(r.identifier)}</b></td>
        <td>${esc(r.name || '-')}</td>
        <td>${esc(new Date(r.createdAt).toLocaleDateString())}</td>
      </tr>`
        )
        .join('')}</tbody></table>`;
  }
}

async function loadTab(tab) {
  currentTab = tab;
  document
    .querySelectorAll('.tab')
    .forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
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
    sessionStorage.removeItem(STORAGE_KEY);
    loginError.textContent = err.message;
  }
}

document.getElementById('loginBtn').addEventListener('click', () => {
  sessionStorage.setItem(STORAGE_KEY, adminKeyInput.value.trim());
  adminKeyInput.value = '';
  tryUnlock();
});

refreshBtn.addEventListener('click', () => runAction(async () => {}));

logoutBtn.addEventListener('click', () => {
  sessionStorage.removeItem(STORAGE_KEY);
  dashboardBox.classList.add('hidden');
  refreshBtn.classList.add('hidden');
  logoutBtn.classList.add('hidden');
  loginBox.classList.remove('hidden');
});

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => loadTab(btn.dataset.tab).catch((e) => alert(e.message)));
});

document.getElementById('cfSubmit').addEventListener('click', async () => {
  const msg = document.getElementById('cfMsg');
  msg.className = 'msg';
  msg.textContent = 'Creating...';
  const body = {
    name: document.getElementById('cfName').value.trim(),
    gstin: document.getElementById('cfGstin').value.trim(),
    stateCode: document.getElementById('cfState').value.trim(),
    address: document.getElementById('cfAddress').value.trim(),
    ownerIdentifier: document.getElementById('cfOwner').value.trim(),
  };
  const fy = document.getElementById('cfFy').value.trim();
  if (fy) body.fyStartYear = Number(fy);
  try {
    await api('/companies', { method: 'POST', body: JSON.stringify(body) });
    msg.className = 'msg ok';
    msg.textContent = `Company "${body.name}" created for ${body.ownerIdentifier}. The user can tap Refresh in the app.`;
    ['cfName', 'cfGstin', 'cfAddress', 'cfOwner', 'cfFy'].forEach((id) => {
      document.getElementById(id).value = '';
    });
    await refreshAll();
  } catch (err) {
    msg.className = 'msg error';
    msg.textContent = err.message;
  }
});

tableContainer.addEventListener('click', (e) => {
  const act = e.target?.dataset?.act;
  if (!act) return;
  const [kind, ...args] = act.split('|');

  if (kind === 'status') {
    const [entityType, id, action] = args;
    const payload = { approvalStatus: action === 'approve' ? 'approved' : 'rejected' };
    runAction(() =>
      api(`/${entityType}/${id}/status`, { method: 'PATCH', body: JSON.stringify(payload) })
    );
  } else if (kind === 'addMember') {
    const identifier = prompt('User email or 10-digit mobile number:');
    if (!identifier) return;
    const role = confirm('Give this user ADMIN role? (OK = admin, Cancel = normal user)')
      ? 'admin'
      : 'user';
    runAction(() =>
      api(`/companies/${args[0]}/members`, {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim(), role }),
      })
    );
  } else if (kind === 'removeMember') {
    if (!confirm('Remove this user from the company?')) return;
    runAction(() => api(`/companies/${args[0]}/members/${args[1]}`, { method: 'DELETE' }));
  } else if (kind === 'addFy') {
    const year = prompt('Financial year START year (e.g. 2027 for FY 2027-28):');
    if (!year) return;
    runAction(() =>
      api(`/companies/${args[0]}/financial-years`, {
        method: 'POST',
        body: JSON.stringify({ startYear: Number(year) }),
      })
    );
  } else if (kind === 'editCompany') {
    const company = lastRows.find((c) => String(c._id) === args[0]);
    if (!company) return;
    const name = prompt('Company name:', company.name);
    if (name === null) return;
    const gstin = prompt('GSTIN (leave blank if none):', company.gstin || '');
    if (gstin === null) return;
    const stateCode = gstin.trim()
      ? ''
      : prompt('State code (e.g. 24 for Gujarat):', company.stateCode || '');
    if (stateCode === null) return;
    const address = prompt('Address:', company.address || '');
    if (address === null) return;
    runAction(() =>
      api(`/companies/${args[0]}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim(), gstin: gstin.trim(), stateCode: stateCode.trim(), address: address.trim() }),
      })
    );
  }
});

if (getKey()) tryUnlock();
