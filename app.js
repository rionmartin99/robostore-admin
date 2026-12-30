(() => {
  'use strict';

  const API_URL = 'https://script.google.com/macros/s/AKfycbxBeaJ7cqXLvgnADdU9gPD2CHPajrjCsSvBVaexAmw2gKe4EceeorekBeZ0clYBaK2V/exec';
  const STORAGE_TOKEN = 'robostore_admin_token_v1';
  const STORAGE_ORDERS_CACHE = 'robostore_admin_orders_cache_v1';
  const STORAGE_AUTO_REFRESH = 'robostore_admin_auto_refresh_v1';
  const DEFAULT_STATUSES = [
    'Pending Payment',
    'Paid',
    'Verified',
    'Processing',
    'Shipped',
    'Completed',
    'Cancelled',
    'Refunded'
  ];

  const THEME_PRESETS = [
    { id: 'slate-gold',       name: 'Slate & Gold',       bg: '#0f172a', surface: '#1e293b', accent: '#facc15' },
    { id: 'daylight-cobalt',  name: 'Daylight Cobalt',    bg: '#f6f7f9', surface: '#ffffff', accent: '#1d4ed8' },
    { id: 'emerald-lab',      name: 'Emerald Lab',        bg: '#f4f7f5', surface: '#ffffff', accent: '#047857' },
    { id: 'ocean-dark',       name: 'Ocean Dark',         bg: '#0b1929', surface: '#132a42', accent: '#38bdf8' },
    { id: 'crimson-workshop', name: 'Crimson Workshop',   bg: '#f8f7f7', surface: '#ffffff', accent: '#b91c1c' },
    { id: 'graphite-amber',   name: 'Graphite & Amber',   bg: '#171717', surface: '#262626', accent: '#f59e0b' }
  ];

  const state = {
    token: '',
    version: '2.0.0',
    activeTab: 'orders',
    orders: [],
    statuses: DEFAULT_STATUSES.slice(),
    summary: null,
    topItems: [],
    fetchedAt: '',
    filterStatus: 'All',
    filterPeriod: 'all',
    searchQuery: '',
    selectedOrderRef: '',
    receiptCache: new Map(), // orderRef -> { dataUrl, fileUrl, fileName, tooLarge, size, error }
    catalog: null,
    catalogSearch: '',
    editingProductId: '',
    uploadingImage: false,
    editingFeatured: null, // { rowNumber, originalTitle, items: [{id, qty}] }
    uploadingFpImage: false,
    uploadingQrImage: false,
    uploadingBrandIcon: false,
    selectedThemePreset: 'slate-gold',
    autoRefresh: localStorage.getItem(STORAGE_AUTO_REFRESH) !== '0',
    autoRefreshTimer: null,
    deferredInstall: null,
    isOffline: !navigator.onLine,
    holdTimer: null
  };

  const $ = (id) => document.getElementById(id);

  // --- Utilities ---
  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    const s = String(url || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^data:image\//i.test(s)) return s;
    return '';
  }

  function formatCurrency(amount) {
    const n = Number(amount) || 0;
    return new Intl.NumberFormat('en-PH', {
      style: 'currency',
      currency: 'PHP',
      minimumFractionDigits: 2
    }).format(n);
  }

  function formatDateShort(iso) {
    const ms = Date.parse(iso || '');
    if (isNaN(ms)) return iso || '—';
    return new Date(ms).toLocaleString('en-PH', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  function formatDateFull(iso) {
    const ms = Date.parse(iso || '');
    if (isNaN(ms)) return iso || '—';
    return new Date(ms).toLocaleString('en-PH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function getBadgeClass(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'paid') return 'badge-paid';
    if (s === 'verified') return 'badge-verified';
    if (s === 'processing') return 'badge-processing';
    if (s === 'shipped') return 'badge-shipped';
    if (s === 'completed') return 'badge-completed';
    if (s === 'cancelled' || s === 'refunded') return 'badge-cancelled';
    return 'badge-pending';
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('visible'), 2800);
  }

  function copyText(text, label) {
    const val = String(text || '').trim();
    if (!val) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(val)
        .then(() => showToast(`${label} copied`))
        .catch(() => fallbackCopy(val, label));
    } else {
      fallbackCopy(val, label);
    }
  }

  function fallbackCopy(val, label) {
    const ta = document.createElement('textarea');
    ta.value = val;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(`${label} copied`);
    } catch (_) {
      showToast('Could not copy');
    }
    ta.remove();
  }

  function saveCache() {
    try {
      localStorage.setItem(STORAGE_ORDERS_CACHE, JSON.stringify({
        orders: state.orders,
        statuses: state.statuses,
        summary: state.summary,
        topItems: state.topItems,
        fetchedAt: state.fetchedAt,
        version: state.version
      }));
      updateCacheInfo();
    } catch (_) {}
  }

  function loadCache() {
    try {
      const raw = localStorage.getItem(STORAGE_ORDERS_CACHE);
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (d && Array.isArray(d.orders)) {
        state.orders = d.orders;
        state.statuses = Array.isArray(d.statuses) && d.statuses.length ? d.statuses : DEFAULT_STATUSES.slice();
        state.summary = d.summary || null;
        state.topItems = Array.isArray(d.topItems) ? d.topItems : [];
        state.fetchedAt = d.fetchedAt || '';
        state.version = d.version || state.version;
        return true;
      }
    } catch (_) {}
    return false;
  }

  function updateCacheInfo() {
    const info = $('settings-cache-info');
    if (!info) return;
    if (!state.orders.length) {
      info.textContent = 'None';
    } else {
      info.textContent = `${state.orders.length} orders${state.fetchedAt ? ' (synced ' + formatDateShort(state.fetchedAt) + ')' : ''}`;
    }
    const ver = $('settings-version');
    if (ver) ver.textContent = state.version ? 'v' + state.version : '—';
  }

  function setOnlineState() {
    state.isOffline = !navigator.onLine;
    const banner = $('offline-banner');
    if (banner) {
      banner.classList.toggle('hidden', !state.isOffline);
    }
  }

  // --- API Client (uses text/plain to bypass CORS preflight on Apps Script) ---
  async function apiPost(action, payload = {}) {
    const body = Object.assign({ action }, payload);
    if (state.token && !body.token) body.token = state.token;
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow'
    });
    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status}.`);
    }
    let data;
    try {
      data = await res.json();
    } catch (_) {
      throw new Error('Unexpected response from server. Verify the Apps Script deployment URL.');
    }
    return data;
  }

  // --- Auth Flow ---
  function showAuthScreen(mode, errMsg) {
    $('app-shell').classList.add('hidden');
    $('auth-screen').classList.remove('hidden');
    $('auth-loading').classList.add('hidden');
    $('setup-form').classList.toggle('hidden', mode !== 'setup');
    $('login-form').classList.toggle('hidden', mode !== 'login');
    $('auth-retry-wrap').classList.toggle('hidden', mode !== 'error');
    const errEl = $('auth-error');
    if (errMsg) {
      $('auth-error-text').textContent = errMsg;
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }
  }

  function showAppShell() {
    $('auth-screen').classList.add('hidden');
    $('app-shell').classList.remove('hidden');
    setOnlineState();
    updateCacheInfo();
    configureAutoRefresh();
  }

  function configureAutoRefresh() {
    if (state.autoRefreshTimer) {
      clearInterval(state.autoRefreshTimer);
      state.autoRefreshTimer = null;
    }
    if (!state.autoRefresh || !state.token) return;
    state.autoRefreshTimer = setInterval(async () => {
      if (document.hidden || !navigator.onLine || !state.token) return;
      const prevCount = state.orders.length;
      const prevRefs = new Set(state.orders.map((o) => o.orderRef));
      try {
        const res = await apiPost('adminGetOrders');
        if (!res || !res.ok || !Array.isArray(res.orders)) return;
        const newOrders = res.orders.filter((o) => o.orderRef && !prevRefs.has(o.orderRef));
        state.orders = res.orders;
        state.statuses = Array.isArray(res.statuses) && res.statuses.length ? res.statuses : state.statuses;
        state.summary = res.summary || null;
        state.topItems = Array.isArray(res.topItems) ? res.topItems : state.topItems;
        state.fetchedAt = res.fetchedAt || new Date().toISOString();
        saveCache();
        if (state.activeTab === 'orders') renderOrdersAll();
        if (prevCount > 0 && newOrders.length > 0) {
          showToast(`${newOrders.length} new order${newOrders.length > 1 ? 's' : ''} received`);
        }
      } catch (_) {}
    }, 60000);
  }

  async function bootstrapAuth() {
    $('auth-loading').classList.remove('hidden');
    $('setup-form').classList.add('hidden');
    $('login-form').classList.add('hidden');
    $('auth-retry-wrap').classList.add('hidden');
    $('auth-error').classList.add('hidden');

    state.token = localStorage.getItem(STORAGE_TOKEN) || '';

    // Fast offline recovery if already signed in and cache exists
    if (!navigator.onLine && state.token) {
      const hasCache = loadCache();
      showAppShell();
      renderOrdersAll();
      if (!hasCache) {
        showOrdersError('You are offline and no cached orders are stored yet.');
      }
      return;
    }

    try {
      if (state.token) {
        const verify = await apiPost('adminVerify', { token: state.token });
        if (verify && verify.ok) {
          loadCache();
          showAppShell();
          if (state.orders.length) renderOrdersAll();
          await fetchOrders();
          return;
        }
        if (verify && verify.configured === false) {
          clearSession();
          showAuthScreen('setup');
          return;
        }
        clearSession();
        showAuthScreen('login', verify && verify.error ? verify.error : 'Please sign in again.');
        return;
      }

      const status = await apiPost('adminStatus');
      if (!status || !status.ok) {
        throw new Error((status && status.error) || 'Could not reach RoboStore server.');
      }
      state.version = status.version || state.version;
      showAuthScreen(status.configured ? 'login' : 'setup');
    } catch (err) {
      showAuthScreen('error', err.message || 'Could not connect to server.');
    }
  }

  function clearSession() {
    state.token = '';
    if (state.autoRefreshTimer) {
      clearInterval(state.autoRefreshTimer);
      state.autoRefreshTimer = null;
    }
    localStorage.removeItem(STORAGE_TOKEN);
  }

  async function handleSetupSubmit(e) {
    e.preventDefault();
    const pin = $('setup-pin').value.trim();
    const confirm = $('setup-pin-confirm').value.trim();
    const errEl = $('auth-error');
    errEl.classList.add('hidden');

    if (pin.length < 6) {
      $('auth-error-text').textContent = 'Passcode must be at least 6 characters long.';
      errEl.classList.remove('hidden');
      return;
    }
    if (pin !== confirm) {
      $('auth-error-text').textContent = 'Passcodes do not match.';
      errEl.classList.remove('hidden');
      return;
    }

    const btn = $('setup-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Setting up...';
    try {
      const res = await apiPost('adminSetup', { pin });
      if (!res || !res.ok) {
        throw new Error((res && res.error) || 'Could not set passcode.');
      }
      state.token = res.token;
      localStorage.setItem(STORAGE_TOKEN, state.token);
      $('setup-pin').value = '';
      $('setup-pin-confirm').value = '';
      showAppShell();
      showToast('Admin passcode created');
      await fetchOrders();
    } catch (err) {
      $('auth-error-text').textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create passcode and open dashboard';
    }
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    const pin = $('login-pin').value.trim();
    const errEl = $('auth-error');
    errEl.classList.add('hidden');
    if (!pin) return;

    const btn = $('login-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const res = await apiPost('adminLogin', { pin });
      if (!res || !res.ok) {
        if (res && res.configured === false) {
          showAuthScreen('setup');
          return;
        }
        throw new Error((res && res.error) || 'Incorrect passcode.');
      }
      state.token = res.token;
      localStorage.setItem(STORAGE_TOKEN, state.token);
      $('login-pin').value = '';
      loadCache();
      showAppShell();
      if (state.orders.length) renderOrdersAll();
      await fetchOrders();
    } catch (err) {
      $('auth-error-text').textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  }

  async function handleLogout() {
    const oldToken = state.token;
    clearSession();
    state.selectedOrderRef = '';
    $('orders-layout').classList.remove('has-selection');
    showAuthScreen('login');
    showToast('Signed out');
    if (oldToken && navigator.onLine) {
      apiPost('adminLogout', { token: oldToken }).catch(() => {});
    }
  }

  async function handleChangePin(e) {
    e.preventDefault();
    const cur = $('cur-pin').value.trim();
    const next = $('new-pin').value.trim();
    const confirm = $('new-pin-confirm').value.trim();
    const msg = $('pin-msg');
    msg.className = 'alert hidden';

    if (next.length < 6) {
      msg.textContent = 'New passcode must be at least 6 characters long.';
      msg.className = 'alert alert-error';
      return;
    }
    if (next !== confirm) {
      msg.textContent = 'New passcodes do not match.';
      msg.className = 'alert alert-error';
      return;
    }

    const btn = $('change-pin-btn');
    btn.disabled = true;
    btn.textContent = 'Updating...';
    try {
      const res = await apiPost('adminChangePin', { currentPin: cur, newPin: next });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Could not update passcode.');
      }
      if (res.token) {
        state.token = res.token;
        localStorage.setItem(STORAGE_TOKEN, state.token);
      }
      $('change-pin-form').reset();
      msg.textContent = 'Passcode updated. Other devices were signed out.';
      msg.className = 'alert alert-info';
      showToast('Passcode updated');
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'alert alert-error';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Update passcode';
    }
  }

  function handleUnauthorized(msg) {
    clearSession();
    showAuthScreen('login', msg || 'Session expired. Please sign in again.');
  }

  // --- Orders Data ---
  async function fetchOrders(showFeedback = false) {
    const refreshBtn = $('refresh-btn');
    refreshBtn.disabled = true;
    const isInitial = state.orders.length === 0;
    if (isInitial) {
      $('orders-loading').classList.remove('hidden');
      $('orders-error').classList.add('hidden');
      $('orders-empty').classList.add('hidden');
      $('orders-table-wrap').classList.add('hidden');
      $('orders-mobile-list').classList.add('hidden');
    }

    try {
      const res = await apiPost('adminGetOrders');
      if (!res || !res.ok) {
        if (res && res.unauthorized) {
          handleUnauthorized(res.error);
          return;
        }
        throw new Error((res && res.error) || 'Failed to fetch orders.');
      }

      state.orders = Array.isArray(res.orders) ? res.orders : [];
      state.statuses = Array.isArray(res.statuses) && res.statuses.length ? res.statuses : DEFAULT_STATUSES.slice();
      state.summary = res.summary || null;
      state.topItems = Array.isArray(res.topItems) ? res.topItems : [];
      state.fetchedAt = res.fetchedAt || new Date().toISOString();
      state.version = res.version || state.version;

      // Clear stale selection if deleted elsewhere
      if (state.selectedOrderRef && !state.orders.some(o => o.orderRef === state.selectedOrderRef)) {
        state.selectedOrderRef = '';
        $('orders-layout').classList.remove('has-selection');
      }

      saveCache();
      renderOrdersAll();
      if (showFeedback) showToast('Orders refreshed');
    } catch (err) {
      if (isInitial) {
        showOrdersError(err.message || 'Check your connection and retry.');
      } else {
        showToast('Refresh failed: ' + err.message);
      }
    } finally {
      $('orders-loading').classList.add('hidden');
      refreshBtn.disabled = false;
    }
  }

  function showOrdersError(message) {
    $('orders-loading').classList.add('hidden');
    $('orders-empty').classList.add('hidden');
    $('orders-table-wrap').classList.add('hidden');
    $('orders-mobile-list').classList.add('hidden');
    $('orders-error-text').textContent = message;
    $('orders-error').classList.remove('hidden');
  }

  function computeSummaryFallback() {
    const counts = {};
    let paidRev = 0;
    let awaiting = 0;
    let completed = 0;
    let inProg = 0;
    state.orders.forEach((o) => {
      counts[o.paymentStatus] = (counts[o.paymentStatus] || 0) + 1;
      if (['Paid', 'Verified', 'Processing', 'Shipped', 'Completed'].includes(o.paymentStatus)) {
        paidRev += Number(o.totalFee) || 0;
      }
      if (o.paymentStatus === 'Paid') awaiting++;
      if (o.paymentStatus === 'Completed') completed++;
      if (['Verified', 'Processing', 'Shipped'].includes(o.paymentStatus)) inProg++;
    });
    return {
      totalOrders: state.orders.length,
      todayOrders: 0,
      awaitingVerification: awaiting,
      pendingPayment: counts['Pending Payment'] || 0,
      paidRevenue: paidRev,
      todayRevenue: 0,
      completed,
      processing: inProg,
      productCount: state.catalog ? state.catalog.products.length : 0,
      statusCounts: counts
    };
  }

  function matchesPeriod(order) {
    if (state.filterPeriod === 'all') return true;
    const ms = Date.parse(order.timestamp || '');
    if (isNaN(ms)) return false;
    const now = Date.now();
    if (state.filterPeriod === 'today') {
      const a = new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
      const b = new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
      return a === b;
    }
    const days = state.filterPeriod === '7d' ? 7 : 30;
    return (now - ms) <= days * 86400000;
  }

  function getPeriodOrders() {
    return state.orders.filter(matchesPeriod);
  }

  function getFilteredOrders() {
    const q = state.searchQuery.trim().toLowerCase();
    return getPeriodOrders().filter((o) => {
      if (state.filterStatus !== 'All' && o.paymentStatus !== state.filterStatus) {
        return false;
      }
      if (!q) return true;
      return [o.orderRef, o.name, o.contact, o.address, o.items, o.paymentStatus, o.adminNotes, o.customerNote, o.paymentRef]
        .some((field) => String(field || '').toLowerCase().includes(q));
    });
  }

  function computeSummaryForPeriod(list) {
    const counts = {};
    let paidRev = 0;
    let awaiting = 0;
    let completed = 0;
    let inProg = 0;
    let todayCount = 0;
    let todayRev = 0;
    const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
    list.forEach((o) => {
      counts[o.paymentStatus] = (counts[o.paymentStatus] || 0) + 1;
      const cancelled = o.paymentStatus === 'Cancelled' || o.paymentStatus === 'Refunded';
      if (['Paid', 'Verified', 'Processing', 'Shipped', 'Completed'].includes(o.paymentStatus)) {
        paidRev += Number(o.totalFee) || 0;
      }
      if (o.paymentStatus === 'Paid') awaiting++;
      if (o.paymentStatus === 'Completed') completed++;
      if (['Verified', 'Processing', 'Shipped'].includes(o.paymentStatus)) inProg++;
      const ms = Date.parse(o.timestamp || '');
      if (!isNaN(ms) && new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) === todayKey) {
        todayCount++;
        if (!cancelled) todayRev += Number(o.totalFee) || 0;
      }
    });
    return {
      totalOrders: list.length,
      todayOrders: todayCount,
      awaitingVerification: awaiting,
      pendingPayment: counts['Pending Payment'] || 0,
      paidRevenue: paidRev,
      todayRevenue: todayRev,
      completed,
      processing: inProg,
      productCount: state.summary ? state.summary.productCount : (state.catalog ? state.catalog.products.length : 0),
      statusCounts: counts
    };
  }

  function renderOrdersAll() {
    const periodOrders = getPeriodOrders();
    const s = state.filterPeriod === 'all' && state.summary ? state.summary : computeSummaryForPeriod(periodOrders);
    $('sum-total-orders').textContent = String(s.totalOrders || 0);
    $('sum-today-orders').textContent = `${s.todayOrders || 0} today`;
    $('sum-awaiting').textContent = String(s.awaitingVerification || 0);
    $('sum-pending').textContent = `${s.pendingPayment || 0} pending payment`;
    $('sum-paid-rev').textContent = formatCurrency(s.paidRevenue || 0);
    $('sum-today-rev').textContent = `${formatCurrency(s.todayRevenue || 0)} today`;
    $('sum-completed').textContent = String(s.completed || 0);
    $('sum-in-progress').textContent = `${s.processing || 0} in progress`;

    $('nav-orders-count').textContent = String(state.orders.length);
    if (typeof s.productCount === 'number') {
      $('nav-catalog-count').textContent = String(s.productCount);
    }
    $('sync-meta').textContent = state.fetchedAt ? `Synced ${formatDateShort(state.fetchedAt)}` : 'Not synced yet';

    renderStatusChips(s.statusCounts || {});
    renderOrdersList();
    renderOrderDetail();
  }

  function renderStatusChips(statusCounts) {
    const chips = ['All'].concat(state.statuses.filter((st) => st === 'Pending Payment' || st === 'Paid' || st === 'Verified' || st === 'Processing' || st === 'Shipped' || st === 'Completed' || (statusCounts[st] || 0) > 0));
    const html = chips.map((st) => {
      const count = st === 'All' ? state.orders.length : (statusCounts[st] || 0);
      const active = state.filterStatus === st ? 'active' : '';
      return `<button type="button" class="chip ${active}" role="tab" aria-selected="${state.filterStatus === st}" data-status="${escapeHtml(st)}"><span>${escapeHtml(st)}</span><span class="chip-count">${count}</span></button>`;
    }).join('');
    $('status-chips').innerHTML = html;
  }

  function renderOrdersList() {
    $('orders-error').classList.add('hidden');
    const filtered = getFilteredOrders();
    const tbody = $('orders-tbody');
    const mobileList = $('orders-mobile-list');

    if (filtered.length === 0) {
      $('orders-table-wrap').classList.add('hidden');
      mobileList.classList.add('hidden');
      const hasFilters = state.filterStatus !== 'All' || state.searchQuery.trim() !== '';
      $('orders-empty-title').textContent = hasFilters ? 'No matching orders' : 'No orders yet';
      $('orders-empty-text').textContent = hasFilters
        ? 'Try a different search term or reset your status filter.'
        : 'When customers place orders on RoboStore, they will appear here.';
      $('orders-clear-filter-btn').classList.toggle('hidden', !hasFilters);
      $('orders-empty').classList.remove('hidden');
      return;
    }

    $('orders-empty').classList.add('hidden');
    $('orders-table-wrap').classList.remove('hidden');
    mobileList.classList.remove('hidden');

    tbody.innerHTML = filtered.map((o) => {
      const selected = o.orderRef === state.selectedOrderRef ? 'selected' : '';
      const receiptFlag = o.screenshotUrl
        ? `<span class="order-receipt-flag"><svg class="icon icon-sm" style="width:12px;height:12px;" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>Receipt attached</span>`
        : '';
      return `
        <tr class="order-row ${selected}" data-ref="${escapeHtml(o.orderRef)}">
          <td>
            <span class="order-ref-cell">${escapeHtml(o.orderRef || '—')}</span>
            <span class="order-date-sub">${escapeHtml(formatDateShort(o.timestamp))}</span>
          </td>
          <td>
            <div class="order-customer-name">${escapeHtml(o.name || 'Unnamed customer')}</div>
            <span class="order-items-preview">${escapeHtml(o.items || 'No items listed')}</span>
            ${receiptFlag}
          </td>
          <td>
            <span class="badge ${getBadgeClass(o.paymentStatus)}"><span class="badge-dot"></span>${escapeHtml(o.paymentStatus)}</span>
          </td>
          <td class="num">
            <span class="order-amount">${escapeHtml(formatCurrency(o.totalFee))}</span>
          </td>
        </tr>`;
    }).join('');

    mobileList.innerHTML = filtered.map((o) => {
      const selected = o.orderRef === state.selectedOrderRef ? 'selected' : '';
      return `
        <button type="button" class="order-card-row ${selected}" data-ref="${escapeHtml(o.orderRef)}">
          <div class="order-card-top">
            <span class="order-ref-cell">${escapeHtml(o.orderRef || '—')}</span>
            <span class="badge ${getBadgeClass(o.paymentStatus)}"><span class="badge-dot"></span>${escapeHtml(o.paymentStatus)}</span>
          </div>
          <div class="order-card-mid">
            <span class="order-customer-name">${escapeHtml(o.name || 'Unnamed customer')}</span>
            <span class="order-amount">${escapeHtml(formatCurrency(o.totalFee))}</span>
          </div>
          <div class="order-card-bottom">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(o.items || 'No items listed')}</span>
            <span class="tabular" style="flex-shrink:0;">${escapeHtml(formatDateShort(o.timestamp))}</span>
          </div>
        </button>`;
    }).join('');
  }

  function selectOrder(orderRef) {
    state.selectedOrderRef = orderRef;
    $('orders-layout').classList.add('has-selection');
    renderOrdersList();
    renderOrderDetail();
    const order = state.orders.find((o) => o.orderRef === orderRef);
    if (order && (order.screenshotFileId || order.screenshotUrl) && !state.receiptCache.has(orderRef) && navigator.onLine) {
      loadReceipt(order);
    }
  }

  function closeOrderDetail() {
    state.selectedOrderRef = '';
    $('orders-layout').classList.remove('has-selection');
    renderOrdersList();
    renderOrderDetail();
  }

  function renderOrderDetail() {
    const emptyEl = $('detail-empty');
    const contentEl = $('detail-content');
    const order = state.orders.find((o) => o.orderRef === state.selectedOrderRef);

    if (!order) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      contentEl.innerHTML = '';
      return;
    }

    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    const items = Array.isArray(order.parsedItems) && order.parsedItems.length
      ? order.parsedItems
      : (order.items ? [{ name: order.items, qty: 1 }] : []);

    const itemsHtml = items.map((it) => `
      <li>
        <span>${escapeHtml(it.name)}</span>
        <span class="item-qty">x${escapeHtml(it.qty)}</span>
      </li>`).join('');

    const statusOptions = state.statuses.map((st) => `
      <option value="${escapeHtml(st)}" ${st === order.paymentStatus ? 'selected' : ''}>${escapeHtml(st)}</option>`).join('');

    const safeDriveUrl = safeUrl(order.screenshotUrl);
    const receiptState = state.receiptCache.get(order.orderRef);
    let receiptInner = '';
    if (!order.screenshotUrl) {
      receiptInner = `<div class="receipt-placeholder">No payment screenshot uploaded yet.</div>`;
    } else if (receiptState && receiptState.loading) {
      receiptInner = `<div class="receipt-placeholder" style="display:flex;align-items:center;gap:8px;"><span class="spinner"></span><span>Loading receipt from Drive...</span></div>`;
    } else if (receiptState && receiptState.dataUrl) {
      receiptInner = `<img src="${safeUrl(receiptState.dataUrl)}" alt="Payment receipt for ${escapeHtml(order.orderRef)}" class="receipt-img" id="detail-receipt-img">`;
    } else if (receiptState && receiptState.tooLarge) {
      receiptInner = `<div class="receipt-placeholder">Receipt is large (${escapeHtml(formatBytes(receiptState.size))}). Open directly in Google Drive to view full quality.</div>`;
    } else if (receiptState && receiptState.error) {
      receiptInner = `<div class="receipt-placeholder">${escapeHtml(receiptState.error)}</div>`;
    } else if (!navigator.onLine) {
      receiptInner = `<div class="receipt-placeholder">Offline — reconnect to load this receipt preview.</div>`;
    } else {
      receiptInner = `<div class="receipt-placeholder">Click "Load preview" to fetch this receipt from Drive.</div>`;
    }

    const receiptActions = order.screenshotUrl ? `
      <div class="receipt-actions">
        <button id="btn-load-receipt" type="button" class="btn btn-sm">${receiptState && receiptState.dataUrl ? 'Reload preview' : 'Load preview'}</button>
        ${safeDriveUrl ? `<a href="${escapeHtml(safeDriveUrl)}" target="_blank" rel="noopener" class="btn btn-sm">Open in Drive</a>` : ''}
      </div>` : '';

    contentEl.innerHTML = `
      <div class="detail-back-bar">
        <button id="detail-back-btn" type="button" class="btn btn-ghost btn-sm">
          <svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
          <span>Back to orders</span>
        </button>
      </div>

      <div class="detail-header">
        <div>
          <h2 class="detail-ref">${escapeHtml(order.orderRef || 'No reference')}</h2>
          <p class="detail-time">Placed ${escapeHtml(formatDateFull(order.timestamp))}${order.updatedAt ? ' — updated ' + escapeHtml(formatDateShort(order.updatedAt)) : ''}</p>
        </div>
        <button id="btn-copy-ref" type="button" class="btn btn-sm" title="Copy order reference">Copy ref</button>
      </div>

      <div class="detail-section">
        <div class="detail-section-head">
          <h3 class="detail-section-title">Quick actions</h3>
        </div>
        <div class="quick-actions-row">
          ${order.paymentStatus === 'Paid' ? `<button id="btn-quick-verify" type="button" class="btn btn-primary btn-sm">Verify and process</button>` : ''}
          ${order.contact ? `<a href="tel:${escapeHtml(order.contact.replace(/[^+\d]/g, ''))}" class="btn btn-sm">Call</a>` : ''}
          ${order.contact ? `<a href="sms:${escapeHtml(order.contact.replace(/[^+\d]/g, ''))}" class="btn btn-sm">SMS</a>` : ''}
          <button id="btn-copy-update-msg" type="button" class="btn btn-sm">Copy update</button>
          <button id="btn-print-slip" type="button" class="btn btn-sm">Print slip</button>
        </div>
        <div class="kv-list">
          <div class="kv-row">
            <div>
              <div class="kv-label">Name</div>
              <div class="kv-val" style="font-weight:600;">${escapeHtml(order.name || '—')}</div>
            </div>
          </div>
          <div class="kv-row">
            <div>
              <div class="kv-label">Contact number</div>
              <div class="kv-val mono">${escapeHtml(order.contact || '—')}</div>
            </div>
            ${order.contact ? `<button id="btn-copy-contact" type="button" class="btn btn-sm">Copy</button>` : ''}
          </div>
          <div class="kv-row">
            <div>
              <div class="kv-label">Delivery address</div>
              <div class="kv-val">${escapeHtml(order.address || '—')}</div>
            </div>
            ${order.address ? `<button id="btn-copy-address" type="button" class="btn btn-sm">Copy</button>` : ''}
          </div>
        </div>
      </div>

      <div class="detail-section">
        <div class="detail-section-head">
          <h3 class="detail-section-title">Items ordered</h3>
          <span class="badge ${getBadgeClass(order.paymentStatus)}"><span class="badge-dot"></span>${escapeHtml(order.paymentStatus)}</span>
        </div>
        <ul class="items-list">${itemsHtml || '<li><span>No items recorded</span></li>'}</ul>
        <div class="total-row">
          <span>Total fee</span>
          <span>${escapeHtml(formatCurrency(order.totalFee))}</span>
        </div>
        ${items.length ? `<div style="margin-top:10px;display:flex;justify-content:flex-end;"><button id="btn-copy-items" type="button" class="btn btn-sm">Copy items</button></div>` : ''}
      </div>

      <div class="detail-section">
        <div class="detail-section-head">
          <h3 class="detail-section-title">Payment receipt</h3>
          ${order.stockDeducted ? `<span class="badge badge-completed"><span class="badge-dot"></span>Stock deducted</span>` : ''}
        </div>
        ${order.paymentRef ? `
          <div class="kv-row" style="margin-bottom:10px;">
            <div>
              <div class="kv-label">Payment reference #</div>
              <div class="kv-val mono" style="font-weight:700;">${escapeHtml(order.paymentRef)}</div>
            </div>
            <button id="btn-copy-payref" type="button" class="btn btn-sm">Copy</button>
          </div>` : ''}
        <div class="receipt-box">${receiptInner}</div>
        ${receiptActions}
      </div>

      <div class="detail-section">
        <div class="detail-section-head">
          <h3 class="detail-section-title">Status and notes</h3>
        </div>
        <form id="order-update-form" class="status-controls">
          <div class="field">
            <label for="detail-status-select">Fulfillment status</label>
            <select id="detail-status-select" class="select">${statusOptions}</select>
          </div>
          <div class="field">
            <label for="detail-customer-note">Customer update (visible in Order Tracker)</label>
            <input id="detail-customer-note" type="text" class="input" placeholder="e.g. Ready for pickup, or courier tracking #" value="${escapeHtml(order.customerNote || '')}">
          </div>
          <div class="field">
            <label for="detail-notes">Internal notes (private)</label>
            <textarea id="detail-notes" class="textarea" placeholder="Private admin note...">${escapeHtml(order.adminNotes || '')}</textarea>
          </div>
          <button id="btn-save-order" type="submit" class="btn btn-primary btn-full">Save changes</button>
        </form>
      </div>

      <div class="danger-zone">
        <span>Hold 1.5s to remove this order from the sheet.</span>
        <button id="btn-delete-order" type="button" class="btn btn-danger-outline btn-sm">
          <span class="hold-progress" aria-hidden="true"></span>
          <span>Hold to delete</span>
        </button>
      </div>
    `;

    // Bind detail events
    const backBtn = $('detail-back-btn');
    if (backBtn) backBtn.addEventListener('click', closeOrderDetail);
    $('btn-copy-ref').addEventListener('click', () => copyText(order.orderRef, 'Order reference'));
    const copyContact = $('btn-copy-contact');
    if (copyContact) copyContact.addEventListener('click', () => copyText(order.contact, 'Contact number'));
    const copyAddr = $('btn-copy-address');
    if (copyAddr) copyAddr.addEventListener('click', () => copyText(order.address, 'Address'));

    const copyItemsBtn = $('btn-copy-items');
    if (copyItemsBtn) {
      copyItemsBtn.addEventListener('click', () => {
        const lines = items.map((it) => `${String(it.name || '').trim()} x${it.qty}`).filter(Boolean).join('\n');
        copyText(lines, 'Items list');
      });
    }

    const quickVerify = $('btn-quick-verify');
    if (quickVerify) {
      quickVerify.addEventListener('click', () => {
        $('detail-status-select').value = 'Processing';
        handleSaveOrder(new Event('submit'), order);
      });
    }
    $('btn-copy-update-msg').addEventListener('click', () => {
      const storeLabel = (state.catalog && state.catalog.sellerInfo && state.catalog.sellerInfo.storeName) || 'RoboStore';
      const firstName = String(order.name || '').trim().split(' ')[0] || 'there';
      const note = order.customerNote ? ` Update: ${order.customerNote}` : '';
      const msg = order.paymentStatus === 'Pending Payment'
        ? `Hi ${firstName}, your ${storeLabel} order ${order.orderRef} (${formatCurrency(order.totalFee)}) is waiting for payment confirmation. Please upload your receipt to proceed.`
        : `Hi ${firstName}, your ${storeLabel} order ${order.orderRef} is now marked ${order.paymentStatus}.${note} Thank you!`;
      copyText(msg, 'Update message');
    });
    $('btn-print-slip').addEventListener('click', () => printPackingSlip(order));

    const copyPayRefBtn = $('btn-copy-payref');
    if (copyPayRefBtn) copyPayRefBtn.addEventListener('click', () => copyText(order.paymentRef, 'Payment reference'));

    const loadRecBtn = $('btn-load-receipt');
    if (loadRecBtn) loadRecBtn.addEventListener('click', () => loadReceipt(order, true));

    const recImg = $('detail-receipt-img');
    if (recImg) {
      recImg.addEventListener('click', () => openReceiptModal(order, receiptState));
    }

    $('order-update-form').addEventListener('submit', (e) => handleSaveOrder(e, order));
    bindHoldToDelete($('btn-delete-order'), order);
  }

  async function loadReceipt(order, force = false) {
    if (!force && state.receiptCache.has(order.orderRef) && state.receiptCache.get(order.orderRef).dataUrl) {
      return;
    }
    state.receiptCache.set(order.orderRef, { loading: true });
    if (state.selectedOrderRef === order.orderRef) renderOrderDetail();

    try {
      const res = await apiPost('adminGetScreenshot', {
        orderRef: order.orderRef,
        fileId: order.screenshotFileId || ''
      });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        state.receiptCache.set(order.orderRef, { error: (res && res.error) || 'Could not load receipt.' });
      } else {
        state.receiptCache.set(order.orderRef, {
          dataUrl: res.dataUrl || '',
          fileUrl: res.fileUrl || order.screenshotUrl,
          fileName: res.fileName || '',
          tooLarge: Boolean(res.tooLarge),
          size: res.size || 0
        });
      }
    } catch (err) {
      state.receiptCache.set(order.orderRef, { error: 'Could not load receipt: ' + err.message });
    }
    if (state.selectedOrderRef === order.orderRef) renderOrderDetail();
  }

  function openReceiptModal(order, receiptState) {
    if (!receiptState || !receiptState.dataUrl) return;
    $('receipt-modal-title').textContent = order.orderRef || 'Payment receipt';
    $('receipt-modal-img').src = safeUrl(receiptState.dataUrl);
    const link = $('receipt-modal-drive-link');
    const url = safeUrl(receiptState.fileUrl || order.screenshotUrl);
    if (url) {
      link.href = url;
      link.classList.remove('hidden');
    } else {
      link.classList.add('hidden');
    }
    $('receipt-modal').classList.remove('hidden');
  }

  function printPackingSlip(order) {
    const items = Array.isArray(order.parsedItems) && order.parsedItems.length
      ? order.parsedItems
      : (order.items ? [{ name: order.items, qty: 1 }] : []);
    const rows = items.map((it) => `
      <tr>
        <td><span class="slip-check"></span>${escapeHtml(it.name)}</td>
        <td style="text-align:right;font-family:var(--font-mono);font-weight:700;">x${escapeHtml(it.qty)}</td>
      </tr>`).join('');
    const storeLabel = (state.catalog && state.catalog.sellerInfo && state.catalog.sellerInfo.storeName) || 'RoboStore';
    $('packing-slip-print').innerHTML = `
      <div class="slip-header">
        <div>
          <h1 class="slip-title">${escapeHtml(storeLabel)} Packing Slip</h1>
          <div>${escapeHtml(formatDateFull(order.timestamp))}</div>
        </div>
        <div style="text-align:right;">
          <div class="slip-ref">${escapeHtml(order.orderRef)}</div>
          <div>${escapeHtml(order.paymentStatus)}</div>
        </div>
      </div>
      <div style="margin-bottom:12px;">
        <div><strong>Customer:</strong> ${escapeHtml(order.name || '—')}</div>
        <div><strong>Contact:</strong> ${escapeHtml(order.contact || '—')}</div>
        <div><strong>Address:</strong> ${escapeHtml(order.address || '—')}</div>
      </div>
      <table class="slip-table">
        <thead><tr><th>Item</th><th style="text-align:right;">Qty</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="slip-total">Total: ${escapeHtml(formatCurrency(order.totalFee))}</div>
      ${order.customerNote ? `<p style="margin-top:12px;"><strong>Note:</strong> ${escapeHtml(order.customerNote)}</p>` : ''}
    `;
    window.print();
  }

  async function handleSaveOrder(e, order) {
    e.preventDefault();
    const newStatus = $('detail-status-select').value;
    const adminNotes = $('detail-notes').value.trim();
    const customerNote = $('detail-customer-note').value.trim();
    const btn = $('btn-save-order');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    try {
      const res = await apiPost('adminUpdateOrderStatus', {
        orderRef: order.orderRef,
        status: newStatus,
        adminNotes,
        customerNote
      });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Could not save order.');
      }

      order.paymentStatus = res.paymentStatus || newStatus;
      order.adminNotes = res.adminNotes !== undefined ? res.adminNotes : adminNotes;
      order.customerNote = res.customerNote !== undefined ? res.customerNote : customerNote;
      if (typeof res.stockDeducted === 'boolean') order.stockDeducted = res.stockDeducted;
      order.updatedAt = res.updatedAt || new Date().toISOString();
      state.summary = null; // recompute immediately from updated local state
      saveCache();
      renderOrdersAll();
      if (res.stockAction === 'deducted') {
        state.catalog = null; // force fresh stock counts on next Catalog view
        showToast('Order updated — stock deducted');
      } else if (res.stockAction === 'restored') {
        state.catalog = null;
        showToast('Order updated — stock restored');
      } else {
        showToast('Order updated');
      }
    } catch (err) {
      showToast('Save failed: ' + err.message);
    } finally {
      const saveBtn = $('btn-save-order');
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save changes';
      }
    }
  }

  function bindHoldToDelete(btn, order) {
    if (!btn) return;
    const startHold = (ev) => {
      if (ev.button && ev.button !== 0) return;
      clearTimeout(state.holdTimer);
      btn.classList.add('holding');
      state.holdTimer = setTimeout(async () => {
        btn.classList.remove('holding');
        btn.disabled = true;
        try {
          const res = await apiPost('adminDeleteOrder', { orderRef: order.orderRef });
          if (!res || !res.ok) {
            if (res && res.unauthorized) return handleUnauthorized(res.error);
            throw new Error((res && res.error) || 'Could not delete order.');
          }
          state.orders = state.orders.filter((o) => o.orderRef !== order.orderRef);
          state.receiptCache.delete(order.orderRef);
          state.summary = null;
          state.selectedOrderRef = '';
          $('orders-layout').classList.remove('has-selection');
          saveCache();
          renderOrdersAll();
          showToast('Order deleted');
        } catch (err) {
          btn.disabled = false;
          showToast('Delete failed: ' + err.message);
        }
      }, 1500);
    };
    const cancelHold = () => {
      clearTimeout(state.holdTimer);
      btn.classList.remove('holding');
    };
    btn.addEventListener('pointerdown', startHold);
    btn.addEventListener('pointerup', cancelHold);
    btn.addEventListener('pointerleave', cancelHold);
    btn.addEventListener('pointercancel', cancelHold);
  }

  // --- CSV Export ---
  function csvCell(val) {
    let s = String(val ?? '');
    // Neutralize formula injection without mangling normal +63 phone numbers
    if (/^[=@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function exportOrdersCsv() {
    const rows = getFilteredOrders();
    if (!rows.length) {
      showToast('No orders to export');
      return;
    }
    const headers = ['Timestamp', 'Order Ref', 'Customer Name', 'Contact', 'Address', 'Items', 'Total (PHP)', 'Status', 'Payment Ref', 'Screenshot URL', 'Admin Notes', 'Customer Note', 'Updated At'];
    const lines = [headers.map(csvCell).join(',')];
    rows.forEach((o) => {
      lines.push([
        o.timestamp,
        o.orderRef,
        o.name,
        o.contact,
        o.address,
        o.items,
        Number(o.totalFee || 0).toFixed(2),
        o.paymentStatus,
        o.paymentRef || '',
        o.screenshotUrl,
        o.adminNotes || '',
        o.customerNote || '',
        o.updatedAt || ''
      ].map(csvCell).join(','));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `robostore-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${rows.length} order(s)`);
  }

  // --- Catalog Tab ---
  async function loadCatalog() {
    if (state.catalog) {
      renderCatalog();
      return;
    }
    $('catalog-loading').classList.remove('hidden');
    $('catalog-error').classList.add('hidden');
    try {
      const res = await apiPost('adminGetCatalog');
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Could not load catalog.');
      }
      state.catalog = {
        products: (res.products || []).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))),
        featuredProducts: res.featuredProducts || [],
        sellerInfo: res.sellerInfo || {}
      };
      $('nav-catalog-count').textContent = String(state.catalog.products.length);
      renderCatalog();
      renderSellerInfoForm();
    } catch (err) {
      $('catalog-error-text').textContent = err.message;
      $('catalog-error').classList.remove('hidden');
    } finally {
      $('catalog-loading').classList.add('hidden');
    }
  }

  function renderCatalog() {
    if (!state.catalog) return;
    const q = state.catalogSearch.trim().toLowerCase();
    const list = state.catalog.products.filter((p) => {
      if (!q) return true;
      return String(p.name || '').toLowerCase().includes(q)
        || String(p.id || '').toLowerCase().includes(q)
        || String(p.description || '').toLowerCase().includes(q);
    });
    $('catalog-meta').textContent = `${list.length} of ${state.catalog.products.length} products`;
    const mobileList = $('catalog-mobile-list');
    if (list.length === 0) {
      const emptyMsg = q ? 'No matching products.' : 'No products yet. Click "Add product" to create one.';
      $('catalog-tbody').innerHTML = `<tr><td colspan="4" style="text-align:center;color:var(--ink-muted);padding:28px 14px;">${emptyMsg}</td></tr>`;
      mobileList.innerHTML = `<div style="text-align:center;color:var(--ink-muted);padding:28px 14px;">${emptyMsg}</div>`;
    } else {
      $('catalog-tbody').innerHTML = list.map((p) => {
        const img = safeUrl(p.imageUrl);
        const thumb = img
          ? `<img src="${escapeHtml(img)}" alt="" class="prod-thumb" loading="lazy">`
          : `<div class="prod-thumb" aria-hidden="true"></div>`;
        const stockPill = typeof p.stock === 'number' && !isNaN(p.stock)
          ? (p.stock <= 0 ? `<span class="stock-pill out">Out</span>` : (p.stock <= 5 ? `<span class="stock-pill low">${p.stock} left</span>` : `<span class="stock-pill" style="background:var(--surface-muted);color:var(--ink-secondary);">${p.stock}</span>`))
          : '';
        return `
          <tr class="catalog-row" data-prod-id="${escapeHtml(p.id)}">
            <td>
              <div class="prod-cell">
                ${thumb}
                <div style="min-width:0;overflow:hidden;">
                  <div style="font-weight:600;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.name || 'Untitled')}${stockPill}</div>
                  <div style="font-size:12px;color:var(--ink-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.category ? p.category + ' — ' : '')}${escapeHtml(p.description || '')}</div>
                </div>
              </div>
            </td>
            <td class="hide-sm mono" style="font-size:12px;color:var(--ink-secondary);">${escapeHtml(p.id)}</td>
            <td class="num tabular" style="font-weight:600;white-space:nowrap;text-align:right;">${escapeHtml(formatCurrency(p.price))}</td>
            <td style="text-align:right;">
              <button type="button" class="btn btn-sm edit-prod-btn" data-prod-id="${escapeHtml(p.id)}">Edit</button>
            </td>
          </tr>`;
      }).join('');

      mobileList.innerHTML = list.map((p) => {
        const img = safeUrl(p.imageUrl);
        const thumb = img
          ? `<img src="${escapeHtml(img)}" alt="" class="prod-thumb" loading="lazy">`
          : `<div class="prod-thumb" aria-hidden="true"></div>`;
        const stockPill = typeof p.stock === 'number' && !isNaN(p.stock)
          ? (p.stock <= 0 ? `<span class="stock-pill out">Out</span>` : (p.stock <= 5 ? `<span class="stock-pill low">${p.stock} left</span>` : ''))
          : '';
        return `
          <button type="button" class="catalog-mobile-row" data-prod-id="${escapeHtml(p.id)}">
            ${thumb}
            <div class="catalog-mobile-body">
              <div class="catalog-mobile-name">${escapeHtml(p.name || 'Untitled')}${stockPill}</div>
              ${(p.category || p.description) ? `<div class="catalog-mobile-desc">${escapeHtml(p.category ? p.category + ' — ' : '')}${escapeHtml(p.description || '')}</div>` : ''}
              <div class="catalog-mobile-meta">
                <span class="catalog-mobile-price">${escapeHtml(formatCurrency(p.price))}</span>
                <span class="catalog-mobile-id">${escapeHtml(p.id)}</span>
              </div>
            </div>
            <svg class="icon icon-sm" style="color:var(--ink-muted);" viewBox="0 0 24 24" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
          </button>`;
      }).join('');
    }

    renderInsights();

    const fp = state.catalog.featuredProducts || [];
    const fpList = $('featured-list');
    if (!fp.length) {
      fpList.innerHTML = `<div style="text-align:center;color:var(--ink-muted);padding:16px 0;font-size:13px;">No featured packages yet. Tap "Add package" to create a bundle.</div>`;
    } else {
      fpList.innerHTML = fp.map((f, idx) => {
        const imgs = String(f.imageUrls || '').split(',').map((u) => u.trim()).filter(Boolean);
        const thumb = imgs[0] ? `<img src="${escapeHtml(safeUrl(imgs[0]))}" alt="" class="prod-thumb" loading="lazy">` : `<div class="prod-thumb" aria-hidden="true"></div>`;
        const items = parseFeaturedItems(f);
        const regular = calcPackageRegularPrice(items);
        const discount = f.isDiscountActive
          ? (String(f.discountType).toLowerCase() === 'percentage' ? `${f.discountValue}% off` : `${formatCurrency(f.discountValue)} off`)
          : 'Discount off';
        const statusBadge = f.isDiscountActive
          ? `<span class="badge badge-completed"><span class="badge-dot"></span>Active</span>`
          : `<span class="badge badge-pending"><span class="badge-dot"></span>Inactive</span>`;
        return `
          <div class="fp-row" data-fp-index="${idx}">
            <div class="fp-row-left">
              ${thumb}
              <div style="min-width:0;">
                <div class="fp-row-title">${escapeHtml(f.title)}</div>
                <div class="fp-row-sub tabular">${items.length} item(s) — ${escapeHtml(formatCurrency(regular))} — ${escapeHtml(discount)}${f.expirationTime ? ' — exp ' + escapeHtml(formatDateShort(f.expirationTime)) : ''}</div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
              <span class="hide-sm">${statusBadge}</span>
              <button type="button" class="btn btn-sm" data-fp-index="${idx}">Edit</button>
            </div>
          </div>`;
      }).join('');
    }
  }

  function parseFeaturedItems(f) {
    if (Array.isArray(f && f.items) && f.items.length) {
      return f.items.map((it) => ({ id: String(it.id || '').trim(), qty: Math.max(1, parseInt(it.qty, 10) || 1) })).filter((it) => it.id);
    }
    const raw = String((f && f.associatedProducts) || '');
    return raw.split(',').map((s) => s.trim()).filter(Boolean).map((part) => {
      const ps = part.split(':');
      return { id: (ps[0] || '').trim(), qty: Math.max(1, parseInt(ps[1] || '1', 10) || 1) };
    }).filter((it) => it.id);
  }

  function calcPackageRegularPrice(items) {
    if (!state.catalog) return 0;
    return (items || []).reduce((sum, it) => {
      const p = state.catalog.products.find((x) => x.id === it.id);
      return sum + (p ? (Number(p.price) || 0) * it.qty : 0);
    }, 0);
  }

  function toDatetimeLocalValue(str) {
    const s = String(str || '').trim();
    if (!s) return '';
    // Match YYYY-MM-DDTHH:mm directly if already local format
    const m = s.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/);
    if (m && !/Z$|[+-]\d{2}:\d{2}$/.test(s)) return m[1];
    const ms = Date.parse(s);
    if (isNaN(ms)) return '';
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function openFeaturedModal(fp) {
    const isEdit = Boolean(fp && fp.title);
    state.editingFeatured = {
      rowNumber: isEdit ? (fp.rowNumber || 0) : 0,
      originalTitle: isEdit ? fp.title : '',
      items: isEdit ? parseFeaturedItems(fp) : []
    };

    $('featured-modal-title').textContent = isEdit ? 'Edit featured package' : 'Add featured package';
    $('fp-save-btn').textContent = isEdit ? 'Save changes' : 'Add package';
    $('featured-form-error').classList.add('hidden');
    $('featured-form-error').textContent = '';

    $('fp-title').value = isEdit ? (fp.title || '') : '';
    $('fp-desc').value = isEdit ? (fp.description || '') : '';
    $('fp-image-urls').value = isEdit ? (fp.rawImageUrls !== undefined ? fp.rawImageUrls : (fp.imageUrls || '')) : '';
    $('fp-image-file').value = '';
    $('fp-upload-label').textContent = 'Upload image';
    $('fp-upload-hint').textContent = 'Appends uploaded image to slideshow';

    $('fp-discount-active').checked = isEdit ? Boolean(fp.isDiscountActive) : true;
    $('fp-discount-type').value = (isEdit && String(fp.discountType).toLowerCase() === 'percentage') ? 'percentage' : 'fixed';
    $('fp-discount-value').value = isEdit ? String(fp.discountValue || 0) : '0';
    $('fp-expiration').value = isEdit ? toDatetimeLocalValue(fp.expirationTime) : '';

    // Populate product picker dropdown
    const products = (state.catalog && state.catalog.products) || [];
    $('fp-prod-select').innerHTML = products.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${escapeHtml(formatCurrency(p.price))})</option>`).join('');
    $('fp-prod-qty').value = '1';

    const delBtn = $('fp-delete-btn');
    delBtn.classList.toggle('hidden', !isEdit);
    delBtn.disabled = false;
    delBtn.classList.remove('holding');

    renderFpThumbs();
    renderFpItems();
    $('featured-modal').classList.remove('hidden');
    setTimeout(() => $('fp-title').focus(), 40);
  }

  function renderFpThumbs() {
    const raw = $('fp-image-urls').value;
    const urls = raw.split(',').map((u) => u.trim()).filter(Boolean);
    $('fp-thumb-strip').innerHTML = urls.map((u, i) => `
      <div class="fp-thumb-item">
        <img src="${escapeHtml(previewDriveUrl(u))}" alt="" onerror="this.src='./icons/logo.webp'">
        <button type="button" class="fp-thumb-remove" data-fp-rm-img="${i}" aria-label="Remove image">×</button>
      </div>`).join('');
  }

  function renderFpItems() {
    const items = (state.editingFeatured && state.editingFeatured.items) || [];
    $('fp-items-count').textContent = String(items.length);
    const products = (state.catalog && state.catalog.products) || [];

    $('fp-items-list').innerHTML = items.map((it, idx) => {
      const p = products.find((x) => x.id === it.id);
      const label = p ? p.name : `Unknown (${it.id})`;
      const unit = p ? formatCurrency(p.price) : 'Missing ID';
      return `
        <li class="fp-item-row">
          <div class="fp-item-info">
            <div class="fp-item-name">${escapeHtml(label)}</div>
            <div class="fp-item-sub">${escapeHtml(it.id)} — ${escapeHtml(unit)}</div>
          </div>
          <div class="fp-item-controls">
            <input type="number" min="1" step="1" class="input fp-item-qty tabular" value="${it.qty}" data-fp-qty-idx="${idx}" aria-label="Quantity for ${escapeHtml(label)}">
            <button type="button" class="btn btn-ghost btn-sm" data-fp-rm-idx="${idx}" aria-label="Remove ${escapeHtml(label)}">Remove</button>
          </div>
        </li>`;
    }).join('');

    const regular = calcPackageRegularPrice(items);
    const active = $('fp-discount-active').checked;
    const type = $('fp-discount-type').value;
    const val = Math.max(0, Number($('fp-discount-value').value) || 0);
    let finalPrice = regular;
    if (active) {
      finalPrice = Math.max(0, type === 'percentage' ? regular * (1 - val / 100) : regular - val);
    }
    $('fp-price-summary').innerHTML = `<span>Regular: <strong>${escapeHtml(formatCurrency(regular))}</strong></span><span>Final: <strong>${escapeHtml(formatCurrency(finalPrice))}</strong></span>`;
  }

  async function handleFpImageUpload(e) {
    const file = e.target.files && e.target.files[0];
    if (!file || !file.type.startsWith('image/')) return;
    state.uploadingFpImage = true;
    $('fp-upload-label').textContent = 'Uploading...';
    $('fp-upload-hint').textContent = 'Compressing and uploading to Drive...';
    $('fp-save-btn').disabled = true;
    $('featured-form-error').classList.add('hidden');
    try {
      const compressed = await compressImageToBase64(file);
      const res = await apiPost('adminUploadProductImage', {
        productId: ($('fp-title').value.trim() || 'package') + '_slide',
        fileName: file.name.replace(/\.[^.]+$/, '') + (compressed.fileType === 'image/png' ? '.png' : '.jpg'),
        fileType: compressed.fileType,
        base64Data: compressed.base64Data
      });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Upload failed.');
      }
      const existing = $('fp-image-urls').value.split(',').map((s) => s.trim()).filter(Boolean);
      existing.push(res.imageUrl);
      $('fp-image-urls').value = existing.join(', ');
      renderFpThumbs();
      $('fp-upload-hint').textContent = 'Uploaded and appended';
      showToast('Package image uploaded');
    } catch (err) {
      $('fp-upload-hint').textContent = 'Upload failed';
      $('featured-form-error').textContent = err.message;
      $('featured-form-error').classList.remove('hidden');
    } finally {
      $('fp-upload-label').textContent = 'Upload image';
      $('fp-save-btn').disabled = false;
      state.uploadingFpImage = false;
      $('fp-image-file').value = '';
    }
  }

  async function handleSaveFeatured(e) {
    e.preventDefault();
    if (state.uploadingFpImage || !state.editingFeatured) return;
    const errEl = $('featured-form-error');
    errEl.classList.add('hidden');

    const title = $('fp-title').value.trim();
    if (!title) {
      errEl.textContent = 'Enter a package title.';
      errEl.classList.remove('hidden');
      return;
    }

    const expRaw = $('fp-expiration').value.trim();
    const expirationTime = expRaw ? (expRaw.length === 16 ? expRaw + ':00' : expRaw) : '';
    const pkg = {
      title,
      description: $('fp-desc').value.trim(),
      rawImageUrls: $('fp-image-urls').value.trim(),
      items: state.editingFeatured.items.slice(0, 20),
      isDiscountActive: $('fp-discount-active').checked,
      discountType: $('fp-discount-type').value,
      discountValue: Math.max(0, Number($('fp-discount-value').value) || 0),
      expirationTime
    };

    const btn = $('fp-save-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    try {
      const res = await apiPost('adminSaveFeaturedPackage', {
        rowNumber: state.editingFeatured.rowNumber,
        originalTitle: state.editingFeatured.originalTitle,
        pkg
      });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Could not save package.');
      }
      if (state.catalog && Array.isArray(res.featuredProducts)) {
        state.catalog.featuredProducts = res.featuredProducts;
      }
      renderCatalog();
      $('featured-modal').classList.add('hidden');
      showToast(res.mode === 'updated' ? 'Package updated' : 'Package added');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = state.editingFeatured.originalTitle ? 'Save changes' : 'Add package';
    }
  }

  function bindHoldToDeleteFeatured() {
    const btn = $('fp-delete-btn');
    if (!btn) return;
    let t = null;
    const startHold = (ev) => {
      if (ev.button && ev.button !== 0) return;
      if (!state.editingFeatured || !state.editingFeatured.originalTitle) return;
      clearTimeout(t);
      btn.classList.add('holding');
      t = setTimeout(async () => {
        btn.classList.remove('holding');
        btn.disabled = true;
        try {
          const res = await apiPost('adminDeleteFeaturedPackage', {
            rowNumber: state.editingFeatured.rowNumber,
            title: state.editingFeatured.originalTitle
          });
          if (!res || !res.ok) {
            if (res && res.unauthorized) return handleUnauthorized(res.error);
            throw new Error((res && res.error) || 'Could not delete package.');
          }
          if (state.catalog && Array.isArray(res.featuredProducts)) {
            state.catalog.featuredProducts = res.featuredProducts;
          }
          renderCatalog();
          $('featured-modal').classList.add('hidden');
          showToast('Package deleted');
        } catch (err) {
          btn.disabled = false;
          $('featured-form-error').textContent = err.message;
          $('featured-form-error').classList.remove('hidden');
        }
      }, 1500);
    };
    const cancelHold = () => {
      clearTimeout(t);
      btn.classList.remove('holding');
    };
    btn.addEventListener('pointerdown', startHold);
    btn.addEventListener('pointerup', cancelHold);
    btn.addEventListener('pointerleave', cancelHold);
    btn.addEventListener('pointercancel', cancelHold);
  }

  // --- Product Editor ---
  function previewDriveUrl(url) {
    const s = String(url || '').trim();
    if (!s) return './icons/logo.webp';
    if (s.includes('drive.google.com')) {
      const m1 = s.match(/\/file\/d\/([a-zA-Z0-9_-]{15,})/);
      const m2 = s.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
      const fid = (m1 && m1[1]) || (m2 && m2[1]);
      if (fid) return `https://drive.google.com/thumbnail?id=${fid}&sz=w1000`;
    }
    return safeUrl(s) || './icons/logo.webp';
  }

  function openProductModal(product) {
    const isEdit = Boolean(product && product.id);
    state.editingProductId = isEdit ? product.id : '';
    $('product-modal-title').textContent = isEdit ? 'Edit product' : 'Add product';
    $('prod-save-btn').textContent = isEdit ? 'Save changes' : 'Add product';
    $('product-form-error').classList.add('hidden');
    $('product-form-error').textContent = '';

    $('prod-id').value = isEdit ? product.id : '';
    $('prod-name').value = isEdit ? (product.name || '') : '';
    $('prod-price').value = isEdit ? Number(product.price || 0).toFixed(2) : '';
    $('prod-desc').value = isEdit ? (product.description || '') : '';
    $('prod-category').value = isEdit ? (product.category || '') : '';
    $('prod-stock').value = (isEdit && typeof product.stock === 'number' && !isNaN(product.stock)) ? String(product.stock) : '';
    const cats = state.catalog ? [...new Set(state.catalog.products.map((p) => String(p.category || '').trim()).filter(Boolean))].sort() : [];
    $('prod-category-list').innerHTML = cats.map((c) => `<option value="${escapeHtml(c)}">`).join('');
    const imgVal = isEdit ? (product.rawImageUrl || product.imageUrl || '') : '';
    $('prod-image-url').value = imgVal;
    $('prod-img-preview').src = previewDriveUrl(imgVal);
    $('prod-image-file').value = '';
    $('prod-upload-label').textContent = 'Upload image';
    $('prod-upload-hint').textContent = 'Saves to Drive (Product_Images)';

    const delBtn = $('prod-delete-btn');
    delBtn.classList.toggle('hidden', !isEdit);
    delBtn.disabled = false;
    delBtn.classList.remove('holding');

    $('product-modal').classList.remove('hidden');
    setTimeout(() => $('prod-name').focus(), 40);
  }

  function compressImageToBase64(file, maxDim = 1200, quality = 0.84) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read image file.'));
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file.'));
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          const dataUrl = canvas.toDataURL(outType, outType === 'image/jpeg' ? quality : undefined);
          resolve({
            base64Data: dataUrl.split(',')[1],
            fileType: outType,
            dataUrl
          });
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleProductImageUpload(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please select an image file');
      return;
    }

    state.uploadingImage = true;
    const label = $('prod-upload-label');
    const hint = $('prod-upload-hint');
    const saveBtn = $('prod-save-btn');
    label.textContent = 'Uploading...';
    hint.textContent = 'Compressing and uploading to Drive...';
    saveBtn.disabled = true;
    $('product-form-error').classList.add('hidden');

    try {
      const compressed = await compressImageToBase64(file);
      $('prod-img-preview').src = compressed.dataUrl;
      const res = await apiPost('adminUploadProductImage', {
        productId: $('prod-id').value.trim() || $('prod-name').value.trim() || 'product',
        fileName: file.name.replace(/\.[^.]+$/, '') + (compressed.fileType === 'image/png' ? '.png' : '.jpg'),
        fileType: compressed.fileType,
        base64Data: compressed.base64Data
      });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Upload failed.');
      }
      $('prod-image-url').value = res.imageUrl;
      $('prod-img-preview').src = safeUrl(res.imageUrl);
      hint.textContent = 'Uploaded to Drive';
      showToast('Image uploaded');
    } catch (err) {
      hint.textContent = 'Upload failed';
      $('product-form-error').textContent = err.message;
      $('product-form-error').classList.remove('hidden');
    } finally {
      label.textContent = 'Upload image';
      saveBtn.disabled = false;
      state.uploadingImage = false;
    }
  }

  async function handleSaveProduct(e) {
    e.preventDefault();
    if (state.uploadingImage) return;

    const errEl = $('product-form-error');
    errEl.classList.add('hidden');

    const name = $('prod-name').value.trim();
    const priceRaw = $('prod-price').value.trim();
    const price = Number(priceRaw);
    const id = $('prod-id').value.trim();
    const description = $('prod-desc').value.trim();
    const imageUrl = $('prod-image-url').value.trim();
    const category = $('prod-category').value.trim();
    const stockRaw = $('prod-stock').value.trim();
    const stock = stockRaw === '' ? '' : Math.max(0, Math.floor(Number(stockRaw) || 0));

    if (!name) {
      errEl.textContent = 'Enter a product name.';
      errEl.classList.remove('hidden');
      return;
    }
    if (priceRaw === '' || isNaN(price) || price < 0) {
      errEl.textContent = 'Enter a valid non-negative price.';
      errEl.classList.remove('hidden');
      return;
    }

    const btn = $('prod-save-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    try {
      const res = await apiPost('adminSaveProduct', {
        originalId: state.editingProductId,
        product: { id, name, description, price, imageUrl, category, stock }
      });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Could not save product.');
      }

      if (!state.catalog) state.catalog = { products: [], featuredProducts: [], sellerInfo: {} };
      const saved = res.product;
      if (state.editingProductId) {
        const idx = state.catalog.products.findIndex((p) => p.id === state.editingProductId);
        if (idx !== -1) state.catalog.products[idx] = saved;
        else state.catalog.products.push(saved);
      } else {
        state.catalog.products.push(saved);
      }
      state.catalog.products.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      $('nav-catalog-count').textContent = String(state.catalog.products.length);
      renderCatalog();
      $('product-modal').classList.add('hidden');
      showToast(res.mode === 'updated' ? 'Product updated' : 'Product added');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = state.editingProductId ? 'Save changes' : 'Add product';
    }
  }

  function bindHoldToDeleteProduct() {
    const btn = $('prod-delete-btn');
    if (!btn) return;
    let prodHoldTimer = null;
    const startHold = (ev) => {
      if (ev.button && ev.button !== 0) return;
      if (!state.editingProductId) return;
      clearTimeout(prodHoldTimer);
      btn.classList.add('holding');
      prodHoldTimer = setTimeout(async () => {
        btn.classList.remove('holding');
        btn.disabled = true;
        const targetId = state.editingProductId;
        try {
          const res = await apiPost('adminDeleteProduct', { id: targetId });
          if (!res || !res.ok) {
            if (res && res.unauthorized) return handleUnauthorized(res.error);
            throw new Error((res && res.error) || 'Could not delete product.');
          }
          if (state.catalog) {
            state.catalog.products = state.catalog.products.filter((p) => p.id !== targetId);
            $('nav-catalog-count').textContent = String(state.catalog.products.length);
            renderCatalog();
          }
          $('product-modal').classList.add('hidden');
          showToast('Product deleted');
        } catch (err) {
          btn.disabled = false;
          $('product-form-error').textContent = err.message;
          $('product-form-error').classList.remove('hidden');
        }
      }, 1500);
    };
    const cancelHold = () => {
      clearTimeout(prodHoldTimer);
      btn.classList.remove('holding');
    };
    btn.addEventListener('pointerdown', startHold);
    btn.addEventListener('pointerup', cancelHold);
    btn.addEventListener('pointerleave', cancelHold);
    btn.addEventListener('pointercancel', cancelHold);
  }

  // --- Tabs ---
  function switchTab(tab) {
    state.activeTab = tab;
    const titles = { orders: 'Orders', catalog: 'Catalog', settings: 'Settings' };
    $('topbar-title').textContent = titles[tab] || 'Orders';
    $('view-orders').classList.toggle('hidden', tab !== 'orders');
    $('view-catalog').classList.toggle('hidden', tab !== 'catalog');
    $('view-settings').classList.toggle('hidden', tab !== 'settings');
    $('export-csv-btn').classList.toggle('hidden', tab !== 'orders');
    $('refresh-btn').classList.toggle('hidden', tab !== 'orders' && tab !== 'catalog');

    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    if (tab === 'catalog') loadCatalog();
    if (tab === 'settings') {
      updateCacheInfo();
      if (!state.catalog && navigator.onLine) loadCatalog();
      else renderSellerInfoForm();
    }
  }

  function renderInsights() {
    const el = $('insights-list');
    if (!el) return;
    let items = Array.isArray(state.topItems) && state.topItems.length ? state.topItems : [];
    if (!items.length && state.orders.length) {
      const map = {};
      state.orders.forEach((o) => {
        if (o.paymentStatus === 'Cancelled' || o.paymentStatus === 'Refunded') return;
        (o.parsedItems || []).forEach((it) => {
          const k = String(it.name || '').trim();
          if (!k) return;
          if (!map[k]) map[k] = { name: k, qty: 0, orders: 0 };
          map[k].qty += parseInt(it.qty, 10) || 1;
          map[k].orders += 1;
        });
      });
      items = Object.values(map).sort((a, b) => b.qty - a.qty).slice(0, 10);
    }
    if (!items.length) {
      el.innerHTML = `<div style="text-align:center;color:var(--ink-muted);padding:12px 0;font-size:13px;">No sales data yet.</div>`;
      return;
    }
    const maxQty = Math.max(1, items[0].qty);
    el.innerHTML = items.map((it) => {
      const pct = Math.max(4, Math.round((it.qty / maxQty) * 100));
      return `
        <div class="insight-row">
          <span class="insight-name">${escapeHtml(it.name)}</span>
          <span class="insight-qty">${escapeHtml(it.qty)} sold</span>
          <div class="insight-track"><div class="insight-fill" style="width:${pct}%"></div></div>
        </div>`;
    }).join('');
  }

  function renderThemeSwatches() {
    const grid = $('theme-preset-grid');
    if (!grid) return;
    grid.innerHTML = THEME_PRESETS.map((t) => {
      const active = state.selectedThemePreset === t.id;
      return `
        <button type="button" class="theme-swatch-btn ${active ? 'active' : ''}" role="radio" aria-checked="${active}" data-theme-id="${escapeHtml(t.id)}">
          <span class="theme-swatch-dots" aria-hidden="true">
            <span style="background:${t.bg}"></span>
            <span style="background:${t.surface}"></span>
            <span style="background:${t.accent}"></span>
          </span>
          <span>${escapeHtml(t.name)}</span>
        </button>`;
    }).join('');
  }

  function renderSellerInfoForm() {
    renderThemeSwatches();
    if (!state.catalog || !state.catalog.sellerInfo) return;
    const s = state.catalog.sellerInfo;
    const qrRaw = s.rawQrCodeUrl || s.qrCodeUrl || '';
    $('seller-qr-url').value = qrRaw;
    $('seller-qr-preview').src = previewDriveUrl(qrRaw);
    $('seller-bank-input').value = s.bankName || '';
    $('seller-acct-num-input').value = s.accountNumber || '';
    $('seller-acct-name-input').value = s.accountName || '';
    $('seller-contact-input').value = s.contactNumber || '';

    const iconRaw = s.rawStoreIconUrl || s.storeIconUrl || '';
    $('brand-icon-url').value = iconRaw;
    $('brand-icon-preview').src = iconRaw ? previewDriveUrl(iconRaw) : './icons/logo.webp';
    $('brand-name-input').value = s.storeName || '';
    $('brand-tagline-input').value = s.storeTagline || '';
    state.selectedThemePreset = THEME_PRESETS.some((t) => t.id === s.themePreset) ? s.themePreset : 'slate-gold';
    renderThemeSwatches();
  }

  async function handleBrandIconUpload(e) {
    const file = e.target.files && e.target.files[0];
    if (!file || !file.type.startsWith('image/')) return;
    state.uploadingBrandIcon = true;
    $('brand-icon-upload-label').textContent = 'Uploading...';
    $('save-branding-btn').disabled = true;
    try {
      const compressed = await compressImageToBase64(file, 512, 0.9);
      $('brand-icon-preview').src = compressed.dataUrl;
      const res = await apiPost('adminUploadProductImage', {
        productId: 'store_logo',
        fileName: 'store_logo.' + (compressed.fileType === 'image/png' ? 'png' : 'jpg'),
        fileType: compressed.fileType,
        base64Data: compressed.base64Data
      });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Upload failed.');
      }
      $('brand-icon-url').value = res.imageUrl;
      $('brand-icon-preview').src = safeUrl(res.imageUrl);
      showToast('Logo uploaded — tap Save branding');
    } catch (err) {
      showToast('Logo upload failed: ' + err.message);
    } finally {
      $('brand-icon-upload-label').textContent = 'Upload logo';
      $('save-branding-btn').disabled = false;
      state.uploadingBrandIcon = false;
      $('brand-icon-file').value = '';
    }
  }

  async function handleSaveBranding(e) {
    e.preventDefault();
    if (state.uploadingBrandIcon) return;
    const msg = $('branding-msg');
    msg.className = 'alert hidden';
    const btn = $('save-branding-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    const sellerInfo = {
      storeName: $('brand-name-input').value.trim(),
      storeTagline: $('brand-tagline-input').value.trim(),
      storeIconUrl: $('brand-icon-url').value.trim(),
      themePreset: state.selectedThemePreset || 'slate-gold'
    };

    try {
      const res = await apiPost('adminSaveSellerInfo', { sellerInfo });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Could not save branding.');
      }
      if (!state.catalog) state.catalog = { products: [], featuredProducts: [], sellerInfo: {} };
      state.catalog.sellerInfo = Object.assign({}, state.catalog.sellerInfo || {}, res.sellerInfo || sellerInfo);
      msg.textContent = 'Store branding saved. Visitors will see the updated name, logo, and theme on next load.';
      msg.className = 'alert alert-info';
      showToast('Branding saved');
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'alert alert-error';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save branding';
    }
  }

  async function handleSellerQrUpload(e) {
    const file = e.target.files && e.target.files[0];
    if (!file || !file.type.startsWith('image/')) return;
    state.uploadingQrImage = true;
    $('seller-qr-upload-label').textContent = 'Uploading...';
    $('save-seller-btn').disabled = true;
    try {
      const compressed = await compressImageToBase64(file, 900, 0.9);
      $('seller-qr-preview').src = compressed.dataUrl;
      const res = await apiPost('adminUploadProductImage', {
        productId: 'seller_qr',
        fileName: 'seller_qr.jpg',
        fileType: compressed.fileType,
        base64Data: compressed.base64Data
      });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Upload failed.');
      }
      $('seller-qr-url').value = res.imageUrl;
      $('seller-qr-preview').src = safeUrl(res.imageUrl);
      showToast('QR image uploaded — tap Save payment details');
    } catch (err) {
      showToast('QR upload failed: ' + err.message);
    } finally {
      $('seller-qr-upload-label').textContent = 'Upload QR image';
      $('save-seller-btn').disabled = false;
      state.uploadingQrImage = false;
      $('seller-qr-file').value = '';
    }
  }

  async function handleSaveSellerInfo(e) {
    e.preventDefault();
    if (state.uploadingQrImage) return;
    const msg = $('seller-info-msg');
    msg.className = 'alert hidden';
    const btn = $('save-seller-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';

    const sellerInfo = {
      qrCodeUrl: $('seller-qr-url').value.trim(),
      bankName: $('seller-bank-input').value.trim(),
      accountNumber: $('seller-acct-num-input').value.trim(),
      accountName: $('seller-acct-name-input').value.trim(),
      contactNumber: $('seller-contact-input').value.trim()
    };

    try {
      const res = await apiPost('adminSaveSellerInfo', { sellerInfo });
      if (!res || !res.ok) {
        if (res && res.unauthorized) return handleUnauthorized(res.error);
        throw new Error((res && res.error) || 'Could not save payment details.');
      }
      if (!state.catalog) state.catalog = { products: [], featuredProducts: [], sellerInfo: {} };
      state.catalog.sellerInfo = res.sellerInfo || sellerInfo;
      msg.textContent = 'Payment details saved to SellerInfo sheet.';
      msg.className = 'alert alert-info';
      showToast('Payment details saved');
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'alert alert-error';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save payment details';
    }
  }

  // --- Install Prompt ---
  function updateInstallButtons() {
    const show = Boolean(state.deferredInstall);
    ['install-btn-auth', 'install-btn-rail', 'install-btn-settings'].forEach((id) => {
      const el = $(id);
      if (el) el.classList.toggle('hidden', !show);
    });
  }

  async function triggerInstall() {
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    try {
      const choice = await state.deferredInstall.userChoice;
      if (choice && choice.outcome === 'accepted') {
        showToast('RoboStore Admin installed');
      }
    } catch (_) {}
    state.deferredInstall = null;
    updateInstallButtons();
  }

  // --- Events ---
  function bindEvents() {
    $('setup-form').addEventListener('submit', handleSetupSubmit);
    $('login-form').addEventListener('submit', handleLoginSubmit);
    $('auth-retry-btn').addEventListener('click', bootstrapAuth);
    $('logout-btn-rail').addEventListener('click', handleLogout);
    $('logout-btn-settings').addEventListener('click', handleLogout);
    $('change-pin-form').addEventListener('submit', handleChangePin);

    $('refresh-btn').addEventListener('click', () => {
      if (state.activeTab === 'catalog') {
        state.catalog = null;
        loadCatalog();
      } else {
        fetchOrders(true);
      }
    });
    $('orders-retry-btn').addEventListener('click', () => fetchOrders(false));
    $('export-csv-btn').addEventListener('click', exportOrdersCsv);
    $('clear-cache-btn').addEventListener('click', () => {
      localStorage.removeItem(STORAGE_ORDERS_CACHE);
      state.receiptCache.clear();
      updateCacheInfo();
      showToast('Local cache cleared');
    });

    $('order-search').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderOrdersList();
    });

    $('catalog-search').addEventListener('input', (e) => {
      state.catalogSearch = e.target.value;
      renderCatalog();
    });

    $('add-product-btn').addEventListener('click', () => openProductModal(null));
    $('product-form').addEventListener('submit', handleSaveProduct);
    $('prod-image-file').addEventListener('change', handleProductImageUpload);
    $('prod-image-url').addEventListener('input', (e) => {
      $('prod-img-preview').src = previewDriveUrl(e.target.value);
    });
    $('prod-img-preview').addEventListener('error', () => {
      $('prod-img-preview').src = './icons/logo.webp';
    });
    $('catalog-tbody').addEventListener('click', (e) => {
      const target = e.target.closest('[data-prod-id]');
      if (!target || !state.catalog) return;
      const prod = state.catalog.products.find((p) => p.id === target.dataset.prodId);
      if (prod) openProductModal(prod);
    });
    $('catalog-mobile-list').addEventListener('click', (e) => {
      const target = e.target.closest('[data-prod-id]');
      if (!target || !state.catalog) return;
      const prod = state.catalog.products.find((p) => p.id === target.dataset.prodId);
      if (prod) openProductModal(prod);
    });
    bindHoldToDeleteProduct();

    $('add-featured-btn').addEventListener('click', () => openFeaturedModal(null));
    $('featured-list').addEventListener('click', (e) => {
      const target = e.target.closest('[data-fp-index]');
      if (!target || !state.catalog) return;
      const fp = state.catalog.featuredProducts[parseInt(target.dataset.fpIndex, 10)];
      if (fp) openFeaturedModal(fp);
    });
    $('featured-form').addEventListener('submit', handleSaveFeatured);
    $('fp-image-urls').addEventListener('input', renderFpThumbs);
    $('fp-image-file').addEventListener('change', handleFpImageUpload);
    $('fp-thumb-strip').addEventListener('click', (e) => {
      const rm = e.target.closest('[data-fp-rm-img]');
      if (!rm) return;
      const idx = parseInt(rm.dataset.fpRmImg, 10);
      const urls = $('fp-image-urls').value.split(',').map((u) => u.trim()).filter(Boolean);
      urls.splice(idx, 1);
      $('fp-image-urls').value = urls.join(', ');
      renderFpThumbs();
    });
    $('fp-add-item-btn').addEventListener('click', () => {
      if (!state.editingFeatured) return;
      const id = $('fp-prod-select').value;
      const qty = Math.max(1, parseInt($('fp-prod-qty').value, 10) || 1);
      if (!id) return;
      const existing = state.editingFeatured.items.find((it) => it.id === id);
      if (existing) {
        existing.qty += qty;
      } else {
        if (state.editingFeatured.items.length >= 20) {
          showToast('Maximum 20 products per package');
          return;
        }
        state.editingFeatured.items.push({ id, qty });
      }
      renderFpItems();
    });
    $('fp-items-list').addEventListener('click', (e) => {
      const rm = e.target.closest('[data-fp-rm-idx]');
      if (!rm || !state.editingFeatured) return;
      state.editingFeatured.items.splice(parseInt(rm.dataset.fpRmIdx, 10), 1);
      renderFpItems();
    });
    $('fp-items-list').addEventListener('input', (e) => {
      const input = e.target.closest('[data-fp-qty-idx]');
      if (!input || !state.editingFeatured) return;
      const idx = parseInt(input.dataset.fpQtyIdx, 10);
      const q = Math.max(1, parseInt(input.value, 10) || 1);
      if (state.editingFeatured.items[idx]) {
        state.editingFeatured.items[idx].qty = q;
        const regular = calcPackageRegularPrice(state.editingFeatured.items);
        const active = $('fp-discount-active').checked;
        const type = $('fp-discount-type').value;
        const val = Math.max(0, Number($('fp-discount-value').value) || 0);
        const finalPrice = active ? Math.max(0, type === 'percentage' ? regular * (1 - val / 100) : regular - val) : regular;
        $('fp-price-summary').innerHTML = `<span>Regular: <strong>${escapeHtml(formatCurrency(regular))}</strong></span><span>Final: <strong>${escapeHtml(formatCurrency(finalPrice))}</strong></span>`;
      }
    });
    ['fp-discount-active', 'fp-discount-type', 'fp-discount-value'].forEach((id) => {
      $(id).addEventListener('input', renderFpItems);
      $(id).addEventListener('change', renderFpItems);
    });
    bindHoldToDeleteFeatured();

    $('period-select').addEventListener('change', (e) => {
      state.filterPeriod = e.target.value || 'all';
      renderOrdersAll();
    });

    $('auto-refresh-toggle').checked = state.autoRefresh;
    $('auto-refresh-toggle').addEventListener('change', (e) => {
      state.autoRefresh = Boolean(e.target.checked);
      localStorage.setItem(STORAGE_AUTO_REFRESH, state.autoRefresh ? '1' : '0');
      configureAutoRefresh();
      showToast(state.autoRefresh ? 'Auto-refresh enabled' : 'Auto-refresh paused');
    });

    $('seller-info-form').addEventListener('submit', handleSaveSellerInfo);
    $('seller-qr-url').addEventListener('input', (e) => {
      $('seller-qr-preview').src = previewDriveUrl(e.target.value);
    });
    $('seller-qr-preview').addEventListener('error', () => {
      $('seller-qr-preview').src = './icons/logo.webp';
    });
    $('seller-qr-file').addEventListener('change', handleSellerQrUpload);

    renderThemeSwatches();
    $('theme-preset-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-theme-id]');
      if (!btn) return;
      state.selectedThemePreset = btn.dataset.themeId || 'slate-gold';
      renderThemeSwatches();
    });
    $('branding-form').addEventListener('submit', handleSaveBranding);
    $('brand-icon-url').addEventListener('input', (e) => {
      $('brand-icon-preview').src = e.target.value.trim() ? previewDriveUrl(e.target.value) : './icons/logo.webp';
    });
    $('brand-icon-preview').addEventListener('error', () => {
      $('brand-icon-preview').src = './icons/logo.webp';
    });
    $('brand-icon-file').addEventListener('change', handleBrandIconUpload);

    $('status-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.filterStatus = chip.dataset.status || 'All';
      renderStatusChips((state.summary || computeSummaryFallback()).statusCounts || {});
      renderOrdersList();
    });

    $('orders-clear-filter-btn').addEventListener('click', () => {
      state.filterStatus = 'All';
      state.searchQuery = '';
      $('order-search').value = '';
      renderOrdersAll();
    });

    $('orders-tbody').addEventListener('click', (e) => {
      const row = e.target.closest('.order-row');
      if (row && row.dataset.ref) selectOrder(row.dataset.ref);
    });

    $('orders-mobile-list').addEventListener('click', (e) => {
      const row = e.target.closest('.order-card-row');
      if (row && row.dataset.ref) selectOrder(row.dataset.ref);
    });

    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = $(btn.dataset.close);
        if (target) target.classList.add('hidden');
      });
    });

    $('receipt-modal').addEventListener('click', (e) => {
      if (e.target === $('receipt-modal')) $('receipt-modal').classList.add('hidden');
    });

    $('product-modal').addEventListener('click', (e) => {
      if (e.target === $('product-modal')) $('product-modal').classList.add('hidden');
    });

    $('featured-modal').addEventListener('click', (e) => {
      if (e.target === $('featured-modal')) $('featured-modal').classList.add('hidden');
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        $('receipt-modal').classList.add('hidden');
        $('product-modal').classList.add('hidden');
        $('featured-modal').classList.add('hidden');
      }
    });

    ['install-btn-auth', 'install-btn-rail', 'install-btn-settings'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('click', triggerInstall);
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstall = e;
      updateInstallButtons();
    });

    window.addEventListener('appinstalled', () => {
      state.deferredInstall = null;
      updateInstallButtons();
    });

    window.addEventListener('online', () => {
      setOnlineState();
      if (state.token) fetchOrders(false);
    });
    window.addEventListener('offline', setOnlineState);
  }

  // --- Register Service Worker ---
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    });
  }

  bindEvents();
  bootstrapAuth();
})();
