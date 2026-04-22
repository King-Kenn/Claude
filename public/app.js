// SMS Recovery Dashboard — vanilla JS, no framework

const API = '/api';

// ── State ─────────────────────────────────────────────────────────────────────
let state = {
  page: 'overview',
  clients: [],
  campaigns: [],
  activeCampaignId: null,
  leads: [],
  appointments: [],
  sales: [],
  stats: null,
};

// ── Routing ───────────────────────────────────────────────────────────────────
function navigate(page, campaignId = null) {
  state.page = page;
  if (campaignId) state.activeCampaignId = campaignId;

  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('#sidebar nav a').forEach(a => a.classList.remove('active'));

  const pageEl = document.getElementById(`page-${page}`);
  if (pageEl) pageEl.classList.add('active');

  const navEl = document.querySelector(`[data-page="${page}"]`);
  if (navEl) navEl.classList.add('active');

  switch (page) {
    case 'overview': loadOverview(); break;
    case 'campaigns': loadCampaigns(); break;
    case 'campaign-detail': loadCampaignDetail(state.activeCampaignId); break;
    case 'clients': loadClients(); break;
  }
}

// ── API helpers ───────────────────────────────────────────────────────────────
async function api(method, path, body) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(API + path, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

async function apiUpload(path, formData) {
  const res = await fetch(API + path, { method: 'POST', body: formData });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

// ── Formatting helpers ────────────────────────────────────────────────────────
const fmt = {
  gbp: (n) => '£' + Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  pct: (n) => n + '%',
  date: (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—',
  time: (d) => d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—',
  name: (l) => [l.first_name, l.last_name].filter(Boolean).join(' ') || l.phone,
};

function badge(status) {
  return `<span class="badge badge-${status}">${status}</span>`;
}

// ── Overview page ─────────────────────────────────────────────────────────────
async function loadOverview() {
  const [campaigns, clients] = await Promise.all([
    api('GET', '/campaigns'),
    api('GET', '/clients'),
  ]);
  state.campaigns = campaigns;
  state.clients = clients;

  // Aggregate stats across all active campaigns
  const statsPromises = campaigns.filter(c => c.status === 'active')
    .map(c => api('GET', `/campaigns/${c.id}/stats`));
  const allStats = await Promise.all(statsPromises);

  const totals = allStats.reduce((acc, s) => ({
    total_leads: acc.total_leads + s.total_leads,
    appointed: acc.appointed + s.appointed,
    sales_count: acc.sales_count + s.sales_count,
    total_revenue_share: acc.total_revenue_share + s.total_revenue_share,
  }), { total_leads: 0, appointed: 0, sales_count: 0, total_revenue_share: 0 });

  document.getElementById('kpi-leads').textContent = totals.total_leads;
  document.getElementById('kpi-appointments').textContent = totals.appointed;
  document.getElementById('kpi-sales').textContent = totals.sales_count;
  document.getElementById('kpi-revenue').textContent = fmt.gbp(totals.total_revenue_share);

  const tbody = document.getElementById('overview-campaigns');
  tbody.innerHTML = campaigns.slice(0, 10).map(c => `
    <tr onclick="navigate('campaign-detail', '${c.id}')">
      <td><strong>${c.name}</strong></td>
      <td>${c.business_name}</td>
      <td>${badge(c.status)}</td>
      <td>${fmt.date(c.launched_at)}</td>
    </tr>
  `).join('') || `<tr><td colspan="4" class="empty">No campaigns yet</td></tr>`;
}

// ── Campaigns page ────────────────────────────────────────────────────────────
async function loadCampaigns() {
  const [campaigns, clients] = await Promise.all([
    api('GET', '/campaigns'),
    api('GET', '/clients'),
  ]);
  state.campaigns = campaigns;
  state.clients = clients;

  // Populate client select in new campaign modal
  const sel = document.getElementById('nc-client');
  sel.innerHTML = clients.map(c => `<option value="${c.id}">${c.business_name} (${c.name})</option>`).join('');

  const tbody = document.getElementById('campaigns-tbody');
  tbody.innerHTML = campaigns.map(c => `
    <tr onclick="navigate('campaign-detail', '${c.id}')">
      <td><strong>${c.name}</strong></td>
      <td>${c.business_name}</td>
      <td>${badge(c.status)}</td>
      <td>${fmt.date(c.launched_at)}</td>
      <td onclick="event.stopPropagation()">
        ${c.status === 'draft' || c.status === 'paused'
          ? `<button class="btn btn-primary btn-sm" onclick="launchCampaign('${c.id}')">Launch</button>`
          : ''}
        ${c.status === 'active'
          ? `<button class="btn btn-secondary btn-sm" onclick="pauseCampaign('${c.id}')">Pause</button>`
          : ''}
      </td>
    </tr>
  `).join('') || `<tr><td colspan="5" class="empty">No campaigns yet — create one to get started</td></tr>`;
}

async function launchCampaign(id) {
  await api('POST', `/campaigns/${id}/launch`);
  loadCampaigns();
}
async function pauseCampaign(id) {
  await api('POST', `/campaigns/${id}/pause`);
  loadCampaigns();
}

// ── Campaign detail page ──────────────────────────────────────────────────────
async function loadCampaignDetail(id) {
  const [campaign, stats, leads, appointments, sales] = await Promise.all([
    api('GET', `/campaigns/${id}`),
    api('GET', `/campaigns/${id}/stats`),
    api('GET', `/campaigns/${id}/leads`),
    api('GET', `/campaigns/${id}/appointments`),
    api('GET', `/campaigns/${id}/sales`),
  ]);
  state.stats = stats;
  state.leads = leads;
  state.appointments = appointments;
  state.sales = sales;

  document.getElementById('detail-name').textContent = campaign.name;
  document.getElementById('detail-client').textContent = campaign.business_name;
  document.getElementById('detail-status').innerHTML = badge(campaign.status);

  // KPIs
  document.getElementById('d-leads').textContent = stats.total_leads;
  document.getElementById('d-replied').textContent = stats.replied + ' (' + stats.reply_rate + '%)';
  document.getElementById('d-appointed').textContent = stats.appointed;
  document.getElementById('d-revenue').textContent = fmt.gbp(stats.total_revenue_share);

  // Leads table
  const leadsBody = document.getElementById('leads-tbody');
  leadsBody.innerHTML = leads.map(l => `
    <tr onclick="openConversation('${l.id}', '${fmt.name(l)}', '${l.phone}', '${l.status}')">
      <td>${fmt.name(l)}</td>
      <td class="font-mono text-muted">${l.phone}</td>
      <td>${badge(l.status)}</td>
      <td>${fmt.date(l.contacted_at)}</td>
      <td>${fmt.date(l.replied_at)}</td>
      <td onclick="event.stopPropagation()">
        ${l.status === 'appointed'
          ? `<button class="btn btn-green btn-sm" onclick="openLogSale('${l.id}', '${fmt.name(l)}', '${campaign.revenue_share_pct}')">Log Sale</button>`
          : ''}
      </td>
    </tr>
  `).join('') || `<tr><td colspan="6" class="empty">No leads imported yet</td></tr>`;

  // Sales table
  const salesBody = document.getElementById('sales-tbody');
  salesBody.innerHTML = sales.map(s => `
    <tr>
      <td>${fmt.name(s)}</td>
      <td class="text-green">${fmt.gbp(s.sale_amount)}</td>
      <td class="text-amber">${fmt.gbp(s.revenue_share_amount)}</td>
      <td class="text-muted">${s.revenue_share_pct}%</td>
      <td>${fmt.date(s.closed_at)}</td>
      <td class="text-muted">${s.notes || '—'}</td>
    </tr>
  `).join('') || `<tr><td colspan="6" class="empty">No closed sales recorded yet</td></tr>`;

  // Store current campaign id for import
  document.getElementById('import-campaign-id').value = id;
  document.getElementById('detail-launch-btn').style.display =
    campaign.status === 'draft' || campaign.status === 'paused' ? '' : 'none';
  document.getElementById('detail-pause-btn').style.display =
    campaign.status === 'active' ? '' : 'none';
  document.getElementById('detail-launch-btn').onclick = () => launchCampaign(id).then(() => loadCampaignDetail(id));
  document.getElementById('detail-pause-btn').onclick = () => pauseCampaign(id).then(() => loadCampaignDetail(id));
}

// ── Conversation panel ────────────────────────────────────────────────────────
async function openConversation(leadId, name, phone, status) {
  const panel = document.getElementById('conv-panel');
  panel.classList.add('open');

  document.getElementById('conv-lead-name').textContent = name;
  document.getElementById('conv-lead-meta').textContent = `${phone} · ${status}`;

  const messages = await api('GET', `/leads/${leadId}/conversation`);
  const container = document.getElementById('conv-messages');
  container.innerHTML = messages.length === 0
    ? '<p class="empty">No messages yet</p>'
    : messages.map(m => `
      <div class="msg ${m.direction === 'outbound' ? 'msg-out' : 'msg-in'}">
        ${m.body}
        <time>${fmt.time(m.sent_at)}</time>
      </div>
    `).join('');
  container.scrollTop = container.scrollHeight;

  // Log sale button in footer
  document.getElementById('conv-log-sale').onclick = () => {
    closeConversation();
    openLogSale(leadId, name, null);
  };
}

function closeConversation() {
  document.getElementById('conv-panel').classList.remove('open');
}

// ── Clients page ──────────────────────────────────────────────────────────────
async function loadClients() {
  const clients = await api('GET', '/clients');
  state.clients = clients;

  const tbody = document.getElementById('clients-tbody');
  tbody.innerHTML = clients.map(c => `
    <tr>
      <td><strong>${c.business_name}</strong></td>
      <td>${c.name}</td>
      <td>${c.business_type}</td>
      <td>${c.revenue_share_pct}%</td>
      <td>${c.contact_email || '—'}</td>
      <td>${c.calendly_link ? `<a href="${c.calendly_link}" target="_blank" class="tag">Link</a>` : '—'}</td>
    </tr>
  `).join('') || `<tr><td colspan="6" class="empty">No clients yet</td></tr>`;
}

// ── Modals ────────────────────────────────────────────────────────────────────
function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

// New client
document.getElementById('form-new-client').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  await api('POST', '/clients', Object.fromEntries(fd));
  closeModal('modal-new-client');
  e.target.reset();
  loadClients();
});

// New campaign
document.getElementById('form-new-campaign').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  await api('POST', '/campaigns', Object.fromEntries(fd));
  closeModal('modal-new-campaign');
  e.target.reset();
  loadCampaigns();
});

// Log sale
function openLogSale(leadId, name, revSharePct) {
  document.getElementById('sale-lead-id').value = leadId;
  document.getElementById('sale-lead-name').textContent = name;
  if (revSharePct) document.getElementById('sale-rev-pct').textContent = revSharePct + '%';
  openModal('modal-log-sale');
}

document.getElementById('form-log-sale').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const data = Object.fromEntries(fd);
  await api('POST', '/sales', data);
  closeModal('modal-log-sale');
  e.target.reset();
  if (state.activeCampaignId) loadCampaignDetail(state.activeCampaignId);
  alert(`Sale logged successfully.`);
});

// CSV import
document.getElementById('form-import-leads').addEventListener('submit', async (e) => {
  e.preventDefault();
  const campId = document.getElementById('import-campaign-id').value;
  const file = document.getElementById('import-file').files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  const result = await apiUpload(`/campaigns/${campId}/leads/import`, fd);
  closeModal('modal-import');
  e.target.reset();
  alert(`Imported: ${result.imported} leads. Skipped: ${result.skipped}.${result.errors.length ? '\n\nErrors:\n' + result.errors.join('\n') : ''}`);
  if (state.activeCampaignId) loadCampaignDetail(state.activeCampaignId);
});

// Close modals on overlay click
document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.classList.remove('open');
  });
});

// ── Init ──────────────────────────────────────────────────────────────────────
document.querySelectorAll('#sidebar nav a[data-page]').forEach(a => {
  a.addEventListener('click', (e) => {
    e.preventDefault();
    navigate(a.dataset.page);
  });
});

navigate('overview');
