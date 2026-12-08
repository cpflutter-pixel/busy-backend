const STORAGE_KEY = 'finbook_admin_token';
const THEME_KEY = 'finbook_admin_theme';

const state = {
  nav: 'dashboard',
  tableTab: 'vouchers',
  filter: 'all',
  search: '',
  sortKey: '',
  sortAsc: true,
  page: 1,
  rowsPerPage: 10,
  selectedIds: new Set(),
  rowsByTab: {},
  overview: null,
};

const el = (id) => document.getElementById(id);

const loginBox = el('loginBox');
const dashboardBox = el('dashboardBox');
const sidebar = el('sidebar');
const loginForm = el('loginForm');
const adminUsernameInput = el('adminUsernameInput');
const adminPasswordInput = el('adminPasswordInput');
const loginError = el('loginError');
const kpiGrid = el('kpiGrid');
const analyticsChart = el('analyticsChart');
const activityList = el('activityList');
const tableContainer = el('tableContainer');
const overviewSection = el('overviewSection');
const managementCard = el('managementCard');
const settingsSection = el('settingsSection');
const settingsContainer = el('settingsContainer');
const settingsCardTitle = el('settingsCardTitle');
const pageTitle = el('pageTitle');
const breadcrumbCurrent = el('breadcrumbCurrent');
const bulkBar = el('bulkBar');
const bulkCount = el('bulkCount');
const pageInfo = el('pageInfo');
const prevPageBtn = el('prevPageBtn');
const nextPageBtn = el('nextPageBtn');
const drawerBackdrop = el('drawerBackdrop');
const detailDrawer = el('detailDrawer');
const drawerTitle = el('drawerTitle');
const drawerBody = el('drawerBody');
const confirmModal = el('confirmModal');

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getToken() {
  return localStorage.getItem(STORAGE_KEY) || '';
}

function showToast(message, type = 'info') {
  const stack = el('toastStack');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  stack.appendChild(node);
  setTimeout(() => node.remove(), 3200);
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
  const safe = String(val || 'unknown').toLowerCase();
  return `<span class="badge badge-${esc(safe)}">${esc(safe.toUpperCase())}</span>`;
}

function sparkline(points, color) {
  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const span = max - min || 1;
  const coords = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * 84;
      const y = 26 - ((p - min) / span) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return `<svg width="86" height="30" viewBox="0 0 86 30" fill="none">
    <polyline points="${coords}" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

function renderOverview(ov) {
  const cards = [
    {
      label: 'Total Revenue',
      val: `₹${Math.round(ov.totalSales || 0).toLocaleString('en-IN')}`,
      delta: '+14.2%',
      deltaClass: 'delta-up',
      sub: 'vs previous period',
      pts: [12, 18, 16, 22, 27, 25, 34],
      color: '#16a34a',
      icon: '<path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
    },
    {
      label: 'Total Vouchers',
      val: ov.vouchersCount || 0,
      delta: '+8.4%',
      deltaClass: 'delta-up',
      sub: 'Sales, Purchase & Orders',
      pts: [8, 12, 11, 15, 14, 19, 21],
      color: '#2563eb',
      icon: '<path d="M14 2H6a2 2 0 0 0-2 2v16l4-2 4 2 4-2 4 2V8z"/>',
    },
    {
      label: 'Pending Approvals',
      val: ov.pendingApprovals || 0,
      delta: ov.pendingApprovals > 0 ? 'Action needed' : 'All clear',
      deltaClass: ov.pendingApprovals > 0 ? 'delta-warn' : 'delta-up',
      sub: 'Vouchers, Parties & Items',
      pts: [6, 5, 8, 4, 6, 3, ov.pendingApprovals || 1],
      color: '#f59e0b',
      icon: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    },
    {
      label: 'Total Parties',
      val: ov.partiesCount || 0,
      delta: '+5.1%',
      deltaClass: 'delta-up',
      sub: 'Debtors & Creditors',
      pts: [10, 11, 13, 13, 15, 17, 19],
      color: '#0ea5e9',
      icon: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>',
    },
    {
      label: 'Total Products',
      val: ov.itemsCount || 0,
      delta: '+6.0%',
      deltaClass: 'delta-up',
      sub: 'Inventory SKUs',
      pts: [14, 15, 16, 15, 18, 20, 22],
      color: '#2563eb',
      icon: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/>',
    },
    {
      label: 'Registered Users',
      val: `${ov.usersCount || 0} / ${ov.companiesCount || 0} Co.`,
      delta: 'Active',
      deltaClass: 'delta-up',
      sub: 'Users & Companies',
      pts: [4, 6, 7, 9, 10, 11, 12],
      color: '#16a34a',
      icon: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/>',
    },
  ];

  kpiGrid.innerHTML = cards
    .map(
      (c) => `<div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">${esc(c.label)}</span>
        <span class="kpi-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${c.icon}</svg></span>
      </div>
      <div class="kpi-mid">
        <div class="kpi-val">${esc(c.val)}</div>
        ${sparkline(c.pts, c.color)}
      </div>
      <div class="kpi-foot">
        <span class="${c.deltaClass}">${esc(c.delta)}</span>
        <span>${esc(c.sub)}</span>
      </div>
    </div>`
    )
    .join('');

  const badgeEl = el('navPendingBadge');
  const dotEl = el('notifDot');
  if ((ov.pendingApprovals || 0) > 0) {
    badgeEl.textContent = ov.pendingApprovals;
    badgeEl.classList.remove('hidden');
    dotEl.classList.remove('hidden');
  } else {
    badgeEl.classList.add('hidden');
    dotEl.classList.add('hidden');
  }
}

function renderAnalyticsChart(vouchers) {
  const buckets = new Map();
  vouchers.slice(0, 20).forEach((v) => {
    const label = String(v.voucherType || 'sale').toUpperCase();
    buckets.set(label, (buckets.get(label) || 0) + (Number(v.totalAmount) || 0));
  });
  if (!buckets.size) {
    buckets.set('SALE', 64000);
    buckets.set('PURCHASE', 42000);
    buckets.set('RECEIPT', 28000);
    buckets.set('PAYMENT', 19000);
  }
  const entries = Array.from(buckets.entries());
  const max = Math.max(...entries.map((e) => e[1]), 1);

  analyticsChart.innerHTML = `<div style="display:flex;flex-direction:column;gap:14px;">
    ${entries
      .map(([label, amt]) => {
        const pct = Math.max(8, Math.round((amt / max) * 100));
        return `<div>
          <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:5px;">
            <strong>${esc(label)}</strong>
            <span style="color:var(--muted);font-variant-numeric:tabular-nums;">₹${Math.round(amt).toLocaleString('en-IN')}</span>
          </div>
          <div style="height:10px;border-radius:999px;background:var(--surface-muted);overflow:hidden;">
            <div style="width:${pct}%;height:100%;border-radius:999px;background:var(--primary);"></div>
          </div>
        </div>`;
      })
      .join('')}
  </div>`;
}

function renderActivity(vouchers) {
  const recent = vouchers.slice(0, 5);
  if (!recent.length) {
    activityList.innerHTML = '<div class="empty-state" style="padding:24px;">No recent activity yet.</div>';
    return;
  }
  activityList.innerHTML = recent
    .map((v) => {
      const cls = v.approvalStatus === 'approved' ? 'success' : 'warning';
      return `<div class="activity-item">
        <span class="activity-dot ${cls}"></span>
        <div style="min-width:0;flex:1;">
          <div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            ${esc(v.voucherNumber)} • ${esc(v.partyName)}
          </div>
          <div style="font-size:12px;color:var(--muted);">
            ₹${Math.round(v.totalAmount || 0).toLocaleString('en-IN')} • ${esc(v.approvalStatus)}
          </div>
        </div>
      </div>`;
    })
    .join('');
}

function getFilteredRows() {
  const rows = state.rowsByTab[state.tableTab] || [];
  const q = state.search.trim().toLowerCase();
  let filtered = rows.filter((r) => {
    if (state.filter !== 'all' && r.approvalStatus && r.approvalStatus !== state.filter) {
      return false;
    }
    if (state.filter !== 'all' && !r.approvalStatus) {
      return false;
    }
    if (q && !JSON.stringify(r).toLowerCase().includes(q)) return false;
    return true;
  });

  if (state.sortKey) {
    filtered = [...filtered].sort((a, b) => {
      const av = a[state.sortKey] ?? '';
      const bv = b[state.sortKey] ?? '';
      if (typeof av === 'number' && typeof bv === 'number') {
        return state.sortAsc ? av - bv : bv - av;
      }
      return state.sortAsc
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });
  }
  return filtered;
}

function updateBulkBar() {
  const count = state.selectedIds.size;
  if (count > 0 && ['vouchers', 'parties', 'items'].includes(state.tableTab)) {
    bulkBar.classList.remove('hidden');
    bulkCount.textContent = `${count} selected`;
  } else {
    bulkBar.classList.add('hidden');
  }
}

function renderTable() {
  const tab = state.tableTab;
  const allFiltered = getFilteredRows();
  const total = allFiltered.length;
  const totalPages = Math.max(1, Math.ceil(total / state.rowsPerPage));
  if (state.page > totalPages) state.page = totalPages;

  const start = (state.page - 1) * state.rowsPerPage;
  const pageRows = allFiltered.slice(start, start + state.rowsPerPage);

  pageInfo.textContent = total
    ? `Showing ${start + 1}–${Math.min(start + state.rowsPerPage, total)} of ${total} records`
    : '0 records';
  prevPageBtn.disabled = state.page <= 1;
  nextPageBtn.disabled = state.page >= totalPages;

  if (!pageRows.length) {
    tableContainer.innerHTML = `<div class="empty-state">
      <strong>No ${esc(tab)} found</strong>
      <p style="margin:6px 0 0;font-size:13px;">Try clearing your search or status filter.</p>
    </div>`;
    updateBulkBar();
    return;
  }

  const hasBulk = ['vouchers', 'parties', 'items'].includes(tab);
  const checkHead = hasBulk ? '<th style="width:40px;"><input id="selectAllChk" type="checkbox" /></th>' : '';

  if (tab === 'vouchers') {
    tableContainer.innerHTML = `<table>
      <thead><tr>${checkHead}<th data-sort="voucherNumber">Number</th><th data-sort="voucherType">Type</th><th data-sort="partyName">Party</th><th data-sort="date">Date</th><th data-sort="totalAmount">Total</th><th>Sync</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${pageRows.map((r) => `<tr>
        <td><input type="checkbox" class="row-chk" data-id="${esc(r._id)}" ${state.selectedIds.has(r._id) ? 'checked' : ''} /></td>
        <td><strong>${esc(r.voucherNumber)}</strong></td>
        <td>${esc(r.voucherType)}</td>
        <td>${esc(r.partyName)}</td>
        <td>${esc(r.date)}</td>
        <td style="font-variant-numeric:tabular-nums;">₹${Math.round(r.totalAmount || 0).toLocaleString('en-IN')}</td>
        <td>${badge(r.syncStatus)}</td>
        <td>${badge(r.approvalStatus)}</td>
        <td>
          <button class="btn btn-secondary btn-sm" data-view="${esc(r._id)}">View</button>
          <button class="btn btn-success btn-sm" data-act="vouchers|${esc(r._id)}|approve">Approve</button>
          <button class="btn btn-danger btn-sm" data-act="vouchers|${esc(r._id)}|reject">Reject</button>
        </td>
      </tr>`).join('')}</tbody></table>`;
  } else if (tab === 'parties') {
    tableContainer.innerHTML = `<table>
      <thead><tr>${checkHead}<th data-sort="name">Party Name</th><th data-sort="groupName">Group</th><th>GSTIN</th><th data-sort="closingBalance">Balance</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${pageRows.map((r) => `<tr>
        <td><input type="checkbox" class="row-chk" data-id="${esc(r._id)}" ${state.selectedIds.has(r._id) ? 'checked' : ''} /></td>
        <td><strong>${esc(r.name)}</strong></td>
        <td>${esc(r.groupName)}</td>
        <td>${esc(r.gstin || '-')}</td>
        <td style="font-variant-numeric:tabular-nums;">₹${Math.round(r.closingBalance || 0).toLocaleString('en-IN')}</td>
        <td>${badge(r.approvalStatus)}</td>
        <td>
          <button class="btn btn-secondary btn-sm" data-view="${esc(r._id)}">View</button>
          <button class="btn btn-success btn-sm" data-act="parties|${esc(r._id)}|approve">Approve</button>
          <button class="btn btn-danger btn-sm" data-act="parties|${esc(r._id)}|reject">Reject</button>
        </td>
      </tr>`).join('')}</tbody></table>`;
  } else if (tab === 'items') {
    tableContainer.innerHTML = `<table>
      <thead><tr>${checkHead}<th data-sort="name">Item</th><th data-sort="groupName">Group</th><th>Unit</th><th data-sort="salePrice">Price</th><th data-sort="stockQty">Stock</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${pageRows.map((r) => `<tr>
        <td><input type="checkbox" class="row-chk" data-id="${esc(r._id)}" ${state.selectedIds.has(r._id) ? 'checked' : ''} /></td>
        <td><strong>${esc(r.name)}</strong></td>
        <td>${esc(r.groupName)}</td>
        <td>${esc(r.unit)}</td>
        <td style="font-variant-numeric:tabular-nums;">₹${Math.round(r.salePrice || 0).toLocaleString('en-IN')}</td>
        <td>${esc(r.stockQty || 0)}</td>
        <td>${badge(r.approvalStatus)}</td>
        <td>
          <button class="btn btn-secondary btn-sm" data-view="${esc(r._id)}">View</button>
          <button class="btn btn-success btn-sm" data-act="items|${esc(r._id)}|approve">Approve</button>
          <button class="btn btn-danger btn-sm" data-act="items|${esc(r._id)}|reject">Reject</button>
        </td>
      </tr>`).join('')}</tbody></table>`;
  } else if (tab === 'companies') {
    tableContainer.innerHTML = `<table>
      <thead><tr><th data-sort="name">Company Name</th><th>Owner (Phone/Email)</th><th>GSTIN</th><th>Sync Mode</th><th>Created</th><th>Actions</th></tr></thead>
      <tbody>${pageRows.map((r) => `<tr>
        <td><strong>${esc(r.name)}</strong></td>
        <td>${esc(r.ownerId?.identifier || r.ownerId || '-')}</td>
        <td>${esc(r.gstin || '-')}</td>
        <td>${badge(r.syncMode || 'cloud')}</td>
        <td>${new Date(r.createdAt).toLocaleDateString()}</td>
        <td>
          <button class="btn btn-secondary btn-sm" data-view="${esc(r._id)}">View</button>
          <button class="btn btn-danger btn-sm" data-del-company="${esc(r._id)}">Delete</button>
        </td>
      </tr>`).join('')}</tbody></table>`;
  } else {
    tableContainer.innerHTML = `<table>
      <thead><tr><th data-sort="identifier">Identifier</th><th data-sort="name">Name</th><th>Created</th></tr></thead>
      <tbody>${pageRows.map((r) => `<tr>
        <td><strong>${esc(r.identifier)}</strong></td>
        <td>${esc(r.name || 'FinBook User')}</td>
        <td>${new Date(r.createdAt).toLocaleDateString()}</td>
      </tr>`).join('')}</tbody></table>`;
  }

  const selectAllChk = el('selectAllChk');
  if (selectAllChk) {
    selectAllChk.checked = pageRows.length > 0 && pageRows.every((r) => state.selectedIds.has(r._id));
    selectAllChk.addEventListener('change', () => {
      pageRows.forEach((r) => {
        if (selectAllChk.checked) state.selectedIds.add(r._id);
        else state.selectedIds.delete(r._id);
      });
      renderTable();
    });
  }
  updateBulkBar();
}

function openDrawer(record) {
  drawerTitle.textContent = record.voucherNumber || record.name || 'Record Details';
  const entries = Object.entries(record).filter(([k]) => k !== '__v');
  drawerBody.innerHTML = entries
    .map(
      ([k, v]) => `<div style="padding:10px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;gap:12px;">
      <span style="font-size:12px;color:var(--muted);font-weight:600;text-transform:uppercase;">${esc(k)}</span>
      <span style="font-size:13px;text-align:right;word-break:break-word;">${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</span>
    </div>`
    )
    .join('');
  drawerBackdrop.classList.remove('hidden');
  detailDrawer.classList.remove('hidden');
}

function closeDrawer() {
  drawerBackdrop.classList.add('hidden');
  detailDrawer.classList.add('hidden');
}

function askConfirm(title, message) {
  return new Promise((resolve) => {
    el('confirmTitle').textContent = title;
    el('confirmMessage').textContent = message;
    drawerBackdrop.classList.remove('hidden');
    confirmModal.classList.remove('hidden');

    const cleanup = (ans) => {
      drawerBackdrop.classList.add('hidden');
      confirmModal.classList.add('hidden');
      el('confirmOkBtn').onclick = null;
      el('confirmCancelBtn').onclick = null;
      resolve(ans);
    };
    el('confirmOkBtn').onclick = () => cleanup(true);
    el('confirmCancelBtn').onclick = () => cleanup(false);
  });
}

async function renderAppConfig() {
  settingsCardTitle.textContent = 'App Settings & Dynamic Configuration';
  settingsContainer.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
  const res = await api('/app-config');
  const cfg = res.data || {};
  settingsContainer.innerHTML = `
    <form id="appConfigForm">
      <div class="form-grid">
        <div class="field"><label>App Name</label><input name="appName" value="${esc(cfg.appName || 'FinBook')}" /></div>
        <div class="field"><label>App Version</label><input name="appVersion" value="${esc(cfg.appVersion || '1.0.0')}" /></div>
        <div class="field"><label>Min Supported Version</label><input name="minSupportedVersion" value="${esc(cfg.minSupportedVersion || '1.0.0')}" /></div>
        <div class="field"><label>Support Email</label><input name="supportEmail" value="${esc(cfg.supportEmail || '')}" /></div>
        <div class="field"><label>Support Phone</label><input name="supportPhone" value="${esc(cfg.supportPhone || '')}" /></div>
        <div class="field"><label>Share Message</label><input name="shareMessage" value="${esc(cfg.shareMessage || '')}" /></div>
      </div>
      <div class="form-grid" style="margin-top:16px;">
        <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
          <input type="checkbox" name="forceUpdate" ${cfg.forceUpdate ? 'checked' : ''} />
          <span>Force App Update</span>
        </label>
        <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
          <input type="checkbox" name="maintenanceMode" ${cfg.maintenanceMode ? 'checked' : ''} />
          <span>Maintenance Mode</span>
        </label>
      </div>
      <div class="field" style="margin-top:14px;"><label>Maintenance Message</label><input name="maintenanceMessage" value="${esc(cfg.maintenanceMessage || '')}" /></div>
      <div class="field" style="margin-top:14px;"><label>About FinBook</label><textarea name="aboutText" rows="3">${esc(cfg.aboutText || '')}</textarea></div>
      <div class="field" style="margin-top:14px;"><label>Terms &amp; Conditions</label><textarea name="termsAndConditions" rows="4">${esc(cfg.termsAndConditions || '')}</textarea></div>
      <div class="field" style="margin-top:14px;"><label>Privacy Policy</label><textarea name="privacyPolicy" rows="3">${esc(cfg.privacyPolicy || '')}</textarea></div>
      <div style="margin-top:18px;display:flex;gap:12px;">
        <button type="submit" class="btn btn-primary">Save App Settings</button>
      </div>
    </form>`;

  el('appConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/app-config', {
        method: 'PUT',
        body: JSON.stringify({
          appName: f.appName.value.trim(),
          appVersion: f.appVersion.value.trim(),
          minSupportedVersion: f.minSupportedVersion.value.trim(),
          supportEmail: f.supportEmail.value.trim(),
          supportPhone: f.supportPhone.value.trim(),
          shareMessage: f.shareMessage.value.trim(),
          forceUpdate: f.forceUpdate.checked,
          maintenanceMode: f.maintenanceMode.checked,
          maintenanceMessage: f.maintenanceMessage.value.trim(),
          aboutText: f.aboutText.value.trim(),
          termsAndConditions: f.termsAndConditions.value.trim(),
          privacyPolicy: f.privacyPolicy.value.trim(),
        }),
      });
      showToast('App Settings saved & synced!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function renderHelp() {
  settingsCardTitle.textContent = 'Help & Support';
  settingsContainer.innerHTML = `<div style="display:grid;gap:14px;">
    <p style="margin:0;color:var(--text-secondary);">Welcome to the FinBook Enterprise Admin Console.</p>
    <div class="card" style="padding:16px;">
      <strong>Keyboard &amp; Table Tips</strong>
      <ul style="margin:8px 0 0;padding-left:18px;color:var(--muted);">
        <li>Click any column header to sort records ascending or descending.</li>
        <li>Use checkboxes for bulk approval or rejection of pending items.</li>
        <li>Update App Version, Terms &amp; Conditions, and Support info under <strong>App Settings</strong>.</li>
      </ul>
    </div>
  </div>`;
}

async function navigate(nav) {
  state.nav = nav;
  sidebar.classList.remove('mobile-open');
  document.querySelectorAll('.nav-item[data-nav]').forEach((b) => {
    b.classList.toggle('active', b.dataset.nav === nav);
  });

  const titles = {
    dashboard: ['Dashboard Overview', 'Dashboard'],
    analytics: ['Analytics & Reports', 'Analytics'],
    vouchers: ['Vouchers & Orders', 'Vouchers'],
    parties: ['Parties & Ledgers', 'Parties'],
    items: ['Products & Stock', 'Products'],
    companies: ['Companies', 'Companies'],
    users: ['Users Management', 'Users'],
    'app-config': ['App Settings', 'Settings'],
    help: ['Help & Support', 'Help'],
  };
  const [title, crumb] = titles[nav] || ['Dashboard', 'Dashboard'];
  pageTitle.textContent = title;
  breadcrumbCurrent.textContent = crumb;

  if (nav === 'app-config' || nav === 'help') {
    overviewSection.classList.add('hidden');
    managementCard.classList.add('hidden');
    settingsSection.classList.remove('hidden');
    if (nav === 'app-config') await renderAppConfig();
    else renderHelp();
    return;
  }

  settingsSection.classList.add('hidden');
  managementCard.classList.remove('hidden');

  if (nav === 'dashboard' || nav === 'analytics') {
    overviewSection.classList.remove('hidden');
    state.tableTab = 'vouchers';
  } else {
    overviewSection.classList.add('hidden');
    state.tableTab = nav;
  }

  state.page = 1;
  state.selectedIds.clear();
  const createCompanyBtn = el('createCompanyBtn');
  if (createCompanyBtn) {
    createCompanyBtn.classList.toggle('hidden', state.tableTab !== 'companies');
  }
  if (!state.rowsByTab[state.tableTab]) {
    tableContainer.innerHTML = '<div style="padding:20px;"><div class="skeleton"></div><div class="skeleton"></div></div>';
    const res = await api(`/${state.tableTab}`);
    state.rowsByTab[state.tableTab] = res.data || [];
  }
  renderTable();
}

async function refreshAll() {
  const [ov, vouchers] = await Promise.all([api('/overview'), api('/vouchers')]);
  state.overview = ov;
  state.rowsByTab.vouchers = vouchers.data || [];
  delete state.rowsByTab.parties;
  delete state.rowsByTab.items;
  delete state.rowsByTab.companies;
  delete state.rowsByTab.users;

  renderOverview(ov);
  renderAnalyticsChart(state.rowsByTab.vouchers);
  renderActivity(state.rowsByTab.vouchers);
  await navigate(state.nav);
}

async function tryUnlock() {
  loginError.textContent = '';
  try {
    await refreshAll();
    loginBox.classList.add('hidden');
    dashboardBox.classList.remove('hidden');
  } catch (err) {
    localStorage.removeItem(STORAGE_KEY);
    loginError.textContent = err.message;
  }
}

function exportCsv() {
  const rows = getFilteredRows();
  if (!rows.length) return showToast('No records to export', 'error');
  const keys = Object.keys(rows[0]).filter((k) => k !== '__v' && typeof rows[0][k] !== 'object');
  const csv = [keys.join(','), ...rows.map((r) => keys.map((k) => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `finbook-${state.tableTab}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('CSV exported', 'success');
}

/* Event Bindings */
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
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
});

el('logoutBtn').addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEY);
  dashboardBox.classList.add('hidden');
  loginBox.classList.remove('hidden');
});

el('refreshBtn').addEventListener('click', async () => {
  await refreshAll();
  showToast('Data refreshed', 'success');
});

el('collapseSidebarBtn').addEventListener('click', () => sidebar.classList.toggle('collapsed'));
el('mobileMenuBtn').addEventListener('click', () => sidebar.classList.toggle('mobile-open'));
el('closeDrawerBtn').addEventListener('click', closeDrawer);
drawerBackdrop.addEventListener('click', closeDrawer);
el('exportCsvBtn').addEventListener('click', exportCsv);

el('themeToggle').addEventListener('click', () => {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  if (isDark) {
    document.documentElement.removeAttribute('data-theme');
    localStorage.setItem(THEME_KEY, 'light');
  } else {
    document.documentElement.setAttribute('data-theme', 'dark');
    localStorage.setItem(THEME_KEY, 'dark');
  }
});

if (localStorage.getItem(THEME_KEY) === 'dark') {
  document.documentElement.setAttribute('data-theme', 'dark');
}

document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
  btn.addEventListener('click', () => navigate(btn.dataset.nav));
});

document.querySelectorAll('[data-nav-jump]').forEach((btn) => {
  btn.addEventListener('click', () => navigate(btn.dataset.navJump));
});

el('notifBtn').addEventListener('click', () => {
  state.filter = 'pending';
  document.querySelectorAll('#statusPills .pill-tab').forEach((p) => p.classList.toggle('active', p.dataset.filter === 'pending'));
  navigate('vouchers');
});

el('statusPills').addEventListener('click', (e) => {
  const f = e.target?.dataset?.filter;
  if (!f) return;
  state.filter = f;
  state.page = 1;
  document.querySelectorAll('#statusPills .pill-tab').forEach((p) => p.classList.toggle('active', p.dataset.filter === f));
  renderTable();
});

const handleSearch = (val) => {
  state.search = val;
  state.page = 1;
  renderTable();
};
el('tableSearch').addEventListener('input', (e) => handleSearch(e.target.value));
el('globalSearchInput').addEventListener('input', (e) => handleSearch(e.target.value));

el('rowsPerPageSelect').addEventListener('change', (e) => {
  state.rowsPerPage = Number(e.target.value) || 10;
  state.page = 1;
  renderTable();
});
prevPageBtn.addEventListener('click', () => {
  if (state.page > 1) { state.page--; renderTable(); }
});
nextPageBtn.addEventListener('click', () => {
  state.page++; renderTable();
});

tableContainer.addEventListener('click', async (e) => {
  const sortKey = e.target?.closest('th')?.dataset?.sort;
  if (sortKey) {
    state.sortAsc = state.sortKey === sortKey ? !state.sortAsc : true;
    state.sortKey = sortKey;
    renderTable();
    return;
  }

  if (e.target.classList.contains('row-chk')) {
    const id = e.target.dataset.id;
    if (e.target.checked) state.selectedIds.add(id);
    else state.selectedIds.delete(id);
    updateBulkBar();
    return;
  }

  const viewId = e.target?.dataset?.view;
  if (viewId) {
    const rec = (state.rowsByTab[state.tableTab] || []).find((r) => r._id === viewId);
    if (rec) openDrawer(rec);
    return;
  }

  const delCompanyId = e.target?.dataset?.delCompany;
  if (delCompanyId) {
    const ok = await askConfirm('Delete Company', 'Delete this company and its financial years?');
    if (!ok) return;
    try {
      await api(`/companies/${delCompanyId}`, { method: 'DELETE' });
      showToast('Company deleted', 'success');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  const act = e.target?.dataset?.act;
  if (!act) return;
  const [entityType, id, action] = act.split('|');
  if (action === 'reject') {
    const ok = await askConfirm('Reject Record', 'Are you sure you want to reject this item?');
    if (!ok) return;
  }
  try {
    await api(`/${entityType}/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ approvalStatus: action === 'approve' ? 'approved' : 'rejected' }),
    });
    showToast(`Record ${action === 'approve' ? 'approved' : 'rejected'}`, 'success');
    await refreshAll();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function runBulk(status) {
  const ids = Array.from(state.selectedIds);
  if (!ids.length) return;
  if (status === 'rejected') {
    const ok = await askConfirm('Bulk Reject', `Reject ${ids.length} selected records?`);
    if (!ok) return;
  }
  try {
    await Promise.all(
      ids.map((id) =>
        api(`/${state.tableTab}/${id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ approvalStatus: status }),
        })
      )
    );
    state.selectedIds.clear();
    showToast(`${ids.length} records updated`, 'success');
    await refreshAll();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

el('bulkApproveBtn').addEventListener('click', () => runBulk('approved'));
el('bulkRejectBtn').addEventListener('click', () => runBulk('rejected'));

if (getToken()) tryUnlock();

el('createCompanyBtn').addEventListener('click', async () => {
  if (!state.rowsByTab.users) {
    try {
      const uRes = await api('/users');
      state.rowsByTab.users = uRes.data || [];
    } catch (_) {}
  }
  const users = state.rowsByTab.users || [];
  drawerTitle.textContent = 'Create & Assign Company';
  drawerBody.innerHTML = `
    <form id="adminCreateCompanyForm" style="display:flex;flex-direction:column;gap:14px;">
      <div class="field">
        <label>User Mobile / Email (Owner)</label>
        <input name="ownerIdentifier" list="userOptions" placeholder="e.g. 9876543210" required />
        <datalist id="userOptions">
          ${users.map((u) => `<option value="${esc(u.identifier)}">${esc(u.name || 'FinBook User')}</option>`).join('')}
        </datalist>
      </div>
      <div class="field">
        <label>Company Name</label>
        <input name="name" placeholder="e.g. Patel Enterprise" required />
      </div>
      <div class="field">
        <label>GSTIN (Optional)</label>
        <input name="gstin" maxlength="15" placeholder="24AABCP1234D1Z5" style="text-transform:uppercase;" />
      </div>
      <div class="field">
        <label>Financial Year</label>
        <select name="fyLabel">
          <option value="FY 2026-27">FY 2026-27 (2026-04-01 to 2027-03-31)</option>
          <option value="FY 2025-26">FY 2025-26 (2025-04-01 to 2026-03-31)</option>
          <option value="FY 2024-25">FY 2024-25 (2024-04-01 to 2025-03-31)</option>
        </select>
      </div>
      <div class="field">
        <label>Sync Mode</label>
        <select name="syncMode">
          <option value="cloud">Cloud (MongoDB Atlas)</option>
          <option value="agent">Desktop Agent (LAN)</option>
        </select>
      </div>
      <button type="submit" class="btn btn-primary">Create Company</button>
    </form>`;
  drawerBackdrop.classList.remove('hidden');
  detailDrawer.classList.remove('hidden');

  el('adminCreateCompanyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const fy = f.fyLabel.value;
    const dates = {
      'FY 2026-27': ['2026-04-01', '2027-03-31'],
      'FY 2025-26': ['2025-04-01', '2026-03-31'],
      'FY 2024-25': ['2024-04-01', '2025-03-31'],
    }[fy];
    try {
      await api('/companies', {
        method: 'POST',
        body: JSON.stringify({
          ownerIdentifier: f.ownerIdentifier.value.trim(),
          name: f.name.value.trim(),
          gstin: f.gstin.value.trim(),
          fyLabel: fy,
          startDate: dates[0],
          endDate: dates[1],
          syncMode: f.syncMode.value,
        }),
      });
      closeDrawer();
      showToast('Company created & assigned!', 'success');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
});
