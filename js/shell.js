// App chrome shared by every page: the top bar (brand, nav, account menu),
// loading feedback, toasts, and the session-expired banner. Each page only
// carries an empty <header class="topbar" id="topbar"></header>; this file
// fills it, so the nav lives in one place.
//
// Loading feedback is driven by the 'google-request' events googleFetch
// (js/sheets.js) fires, so no page has to opt in:
// - a full-page loader until the page's first batch of requests finishes,
// - a thin progress bar under the top bar whenever a request is in flight,
// - a spinner on the button you just clicked while its requests run.
//
// Session expiry: tokens last an hour. When one runs out, nothing is thrown
// away — the banner offers a one-click Reconnect, and any request that was
// waiting (see waitForReconnect) is sent again once you're back.

(function () {
  const ICON = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

  // Five sections in the bar. Each section's pages show as tabs under the bar
  // while you're in it. Pages marked 'warehouse' are steps of the week's run
  // (cutting, weighing, picking, packing): they're reached from the Orders
  // pipeline and the Today page, so they only get a tab while you're on them —
  // on a phone they're grouped as Warehouse. Setup lives in the account menu.
  // [href, label, icon, group?]
  const NAV = [
    { label: 'Today', pages: [
      ['index.html', 'Today', '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'],
      ['checklists.html', 'Checklists', '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M8.5 9.5l1.5 1.5 3-3M8.5 15.5l1.5 1.5 3-3M15 10h1.5M15 16h1.5"/>']
    ] },
    { label: 'Orders', pages: [
      ['orders.html', 'Orders', '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3.5h6a1 1 0 0 1 1 1V6H8V4.5a1 1 0 0 1 1-1z"/><path d="M8.5 11h7M8.5 14.5h7M8.5 18h4"/>'],
      ['customers.html', 'Customers', '<circle cx="9" cy="8" r="3.2"/><path d="M2.5 20c0-3.6 2.9-6.2 6.5-6.2s6.5 2.6 6.5 6.2"/><circle cx="17.5" cy="9" r="2.3"/><path d="M15.8 13.5c2.6.5 4.2 2.4 4.2 5"/>'],
      ['pick-pack.html', 'Pick & pack', '<path d="M4 7h16l-1.5 12h-13z"/><path d="M8.5 11.5l2.5 2.5 4.5-5"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>', 'warehouse'],
      ['picking.html', 'Picking', '<path d="M9 5h9M9 12h9M9 19h9"/><path d="M4.5 5l1 1 2-2M4.5 12l1 1 2-2M4.5 19l1 1 2-2"/>', 'warehouse'],
      ['cutting-list.html', 'Cutting list', '<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8 8.5L20 17"/><path d="M8 15.5L20 7"/>', 'warehouse'],
      ['cutting.html', 'Weigh cuts', '<path d="M5 20h14"/><path d="M12 4v4"/><path d="M6 8h12l-2 8H8z"/>', 'warehouse'],
      ['lists.html', 'Packing', '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/>', 'warehouse'],
      ['day-sheet.html', 'Day sheet', '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/><path d="M8 14h3M13 14h3M8 17h3"/>', 'warehouse']
    ] },
    { label: 'Stock', pages: [
      ['products.html', 'Products', '<path d="M3 7.5l9-4 9 4-9 4-9-4z"/><path d="M3 7.5v9l9 4 9-4v-9"/><path d="M12 11.5v9"/>'],
      ['prices.html', 'Prices & discounts', '<path d="M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8-9 9z"/><circle cx="8.5" cy="8.5" r="1.6"/>'],
      ['stock-take.html', 'Stock takes', '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3.5h6a1 1 0 0 1 1 1V6H8V4.5a1 1 0 0 1 1-1z"/><path d="M8.5 12.5l2 2 4-4.5"/>'],
      ['recall.html', 'Recalls', '<path d="M12 3l9 16H3z"/><path d="M12 10v4"/><path d="M12 17h.01"/>'],
      ['trace.html', 'Lot trace', '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', 'hidden'],
      ['cleanup.html', 'Tidy up', '<path d="M4 20h16"/><path d="M14 4l-6 10"/><path d="M6 14h6l-1 6H7z"/>', 'hidden']
    ] },
    { label: 'Buying', pages: [
      ['purchase-orders.html', 'Purchase orders', '<path d="M12 3v10"/><path d="M8 9l4 4 4-4"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>'],
      ['receiving.html', 'Goods in', '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>'],
      ['suppliers.html', 'Suppliers', '<rect x="2" y="7" width="12" height="9" rx="1"/><path d="M14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="1.8"/><circle cx="17.5" cy="18" r="1.8"/>'],
      ['transport.html', 'Transport', '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16"/>']
    ] },
    { label: 'Reports', pages: [
      ['reports.html', 'Reports', '<path d="M4 19h16"/><path d="M5 15l4-4 3 3 6-7"/><path d="M15 7h3v3"/>']
    ] }
  ];
  window.APP_NAV = NAV;

  const page = location.pathname.split('/').pop() || 'index.html';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ALL_PAGES = NAV.flatMap(sec => sec.pages.map(p => ({ href: p[0], label: p[1], icon: p[2], group: p[3] || '', section: sec.label })));

  // ---- Top bar
  function renderTopbar() {
    const bar = document.getElementById('topbar');
    if (!bar) return;
    const here = ALL_PAGES.find(p => p.href === page);
    const hereSection = here ? here.section : (page === 'setup.html' || page === 'test-data.html' ? '' : 'Today');
    const ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
    const links = NAV.map(sec => {
      const on = sec.label === hereSection;
      return `<a href="${sec.pages[0][0]}"${on ? ' class="active"' : ''}${on && sec.pages[0][0] === page ? ' aria-current="page"' : ''}>${sec.label}</a>`;
    }).join('');
    const pageLink = p =>
      `<a href="${p.href}"${p.href === page ? ' class="active" aria-current="page"' : ''}>${ICON(p.icon)}<span>${p.label}</span></a>`;
    // On a phone the whole nav is one menu, every page a large target; the
    // week's run steps get their own Warehouse group.
    const phoneGroups = NAV.flatMap(sec => {
      const main = ALL_PAGES.filter(p => p.section === sec.label && p.group !== 'warehouse' && p.group !== 'hidden');
      const ware = ALL_PAGES.filter(p => p.section === sec.label && p.group === 'warehouse');
      return [[sec.label, main], ...(ware.length ? [['Warehouse', ware]] : [])];
    });
    const phoneLinks = phoneGroups.map(([title, pages]) =>
      `<div class="nav-phone-group">${pages.length > 1 || title === 'Warehouse' ? `<div class="nav-phone-h">${title}</div>` : ''}${pages.map(pageLink).join('')}</div>`).join('');
    bar.innerHTML = `
      <a class="brand" href="index.html" aria-label="Provisions — Today">
        <span class="brand-mark"><img src="img/logo.png" alt=""></span>
        <span class="brand-name">Provisions</span>
      </a>
      <nav class="nav" aria-label="Main">${links}</nav>
      <details class="nav-menu nav-phone">
        <summary aria-label="Menu${here ? ', on ' + here.label : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg><span>${here ? here.label : 'Menu'}</span></summary>
        <nav class="nav-drop" aria-label="Main">${phoneLinks}</nav>
      </details>
      <button type="button" class="tb-search" data-cmdk aria-label="Search (Ctrl+K)">${ICON_SEARCH}<span class="tb-search-t">Search pages, orders, lots</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl '}K</kbd></button>
      <a class="tb-new" href="orders.html?new=1">+ New order</a>
      <details class="account">
        <summary class="avatar" aria-label="Account"><span data-initial>·</span></summary>
        <div class="menu">
          <div class="menu-who"><strong data-name></strong><span data-email></span></div>
          <a class="menu-item" target="_blank" rel="noopener" href="https://docs.google.com/spreadsheets/d/${esc(getStoredConfig().spreadsheetId)}/edit">Open the spreadsheet</a>
          <a class="menu-item${page === 'cleanup.html' ? ' active' : ''}" href="cleanup.html">Tidy up old records</a>
          <a class="menu-item${page === 'setup.html' ? ' active' : ''}" href="setup.html">Setup</a>
          <button type="button" class="menu-item" data-signout>Sign out</button>
        </div>
      </details>
      <div class="net-bar" aria-hidden="true"></div>`;

    // The section's pages as tabs under the bar (a run step only while you're on it).
    const sec = NAV.find(s => s.label === hereSection);
    const tabs = sec ? ALL_PAGES.filter(p => p.section === sec.label && (!p.group || p.href === page)) : [];
    if (tabs.length > 1) {
      const sub = document.createElement('nav');
      sub.className = 'subnav no-print';
      sub.setAttribute('aria-label', sec.label);
      sub.innerHTML = `<div class="subnav-in">${tabs.map(p =>
        `<a href="${p.href}"${p.href === page ? ' class="active" aria-current="page"' : ''}>${p.label}</a>`).join('')}</div>`;
      bar.after(sub);
    }

    bar.querySelector('[data-signout]').addEventListener('click', () => {
      clearSession();
      location.href = 'index.html';
    });
    bar.querySelector('[data-cmdk]').addEventListener('click', openCmdk);
    // Already on Orders: open its New Order form rather than reloading the page.
    bar.querySelector('.tb-new').addEventListener('click', e => {
      const btn = page === 'orders.html' && document.getElementById('newOrderBtn');
      if (btn) { e.preventDefault(); btn.click(); }
    });
    // One menu open at a time: clicking anywhere else, or Escape, closes it.
    const openMenus = () => [...bar.querySelectorAll('details[open]')];
    document.addEventListener('click', e => {
      openMenus().filter(m => !m.contains(e.target)).forEach(m => { m.open = false; });
    });
    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdk(); return; }
      if (e.key !== 'Escape') return;
      openMenus().forEach(m => { m.open = false; m.querySelector('summary').focus(); });
    });
    // Coming back with the browser's back button shouldn't find a menu still open.
    window.addEventListener('pageshow', () => openMenus().forEach(m => { m.open = false; }));
    refreshAccount();
  }

  // ---- Search (Ctrl/⌘K): jump to any page, or open an order, PO or lot by
  // its ID. Nothing is fetched: an ID goes straight to the page that opens it.
  let cmdk = null;
  function openCmdk() {
    if (document.body.classList.contains('signed-out')) return;
    if (!cmdk) {
      cmdk = document.createElement('dialog');
      cmdk.className = 'cmdk';
      cmdk.setAttribute('aria-label', 'Search');
      cmdk.innerHTML = `
        <div class="cmdk-in">
          <input type="text" class="cmdk-q" placeholder="Go to a page, or type an order, PO or lot number" aria-label="Search" autocomplete="off" spellcheck="false">
          <div class="cmdk-list" role="listbox"></div>
          <div class="cmdk-foot"><span>↑↓ to move</span><span>Enter to open</span><span>Esc to close</span></div>
        </div>`;
      document.body.append(cmdk);
      const q = cmdk.querySelector('.cmdk-q');
      const list = cmdk.querySelector('.cmdk-list');
      let items = [], sel = 0;
      const draw = () => {
        const t = q.value.trim();
        const tl = t.toLowerCase();
        const pages = ALL_PAGES.filter(p => p.group !== 'hidden')
          .filter(p => !tl || p.label.toLowerCase().includes(tl) || p.section.toLowerCase().includes(tl))
          .map(p => ({ href: p.href, title: p.label, sub: p.section === p.label ? '' : p.section, icon: p.icon }));
        const actions = [
          { href: 'orders.html?new=1', title: 'New order', sub: 'Orders' },
          { href: 'purchase-orders.html', title: 'New purchase order', sub: 'Buying' },
          { href: 'setup.html', title: 'Setup', sub: 'Account' }
        ].filter(a => !tl || a.title.toLowerCase().includes(tl));
        const ids = [];
        if (t && /\d/.test(t) && !/\s/.test(t)) {
          const isPo = /^po/i.test(t);
          const order = { href: `orders.html?open=${encodeURIComponent(t.toUpperCase())}`, title: `Open order ${t.toUpperCase()}`, sub: 'Orders' };
          const po = { href: `purchase-orders.html?open=${encodeURIComponent(t.toUpperCase())}`, title: `Open purchase order ${t.toUpperCase()}`, sub: 'Buying' };
          ids.push(...(isPo ? [po, order] : [order, po]), { href: `trace.html?lot=${encodeURIComponent(t)}`, title: `Trace lot ${t}`, sub: 'Stock' });
        }
        items = [...ids, ...pages, ...actions];
        sel = Math.min(sel, Math.max(0, items.length - 1));
        list.innerHTML = items.length ? items.map((it, i) => `
          <a href="${it.href}" class="cmdk-item${i === sel ? ' on' : ''}" role="option" aria-selected="${i === sel}" data-i="${i}">
            ${it.icon ? ICON(it.icon) : '<span class="cmdk-dot"></span>'}<span class="cmdk-t">${esc(it.title)}</span>${it.sub ? `<span class="cmdk-s">${esc(it.sub)}</span>` : ''}
          </a>`).join('') : '<p class="cmdk-empty">Nothing matches.</p>';
      };
      q.addEventListener('input', () => { sel = 0; draw(); });
      q.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
          draw();
          list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter' && items[sel]) {
          e.preventDefault();
          list.querySelector('.on')?.click();
        }
      });
      list.addEventListener('click', () => cmdk.close());
      cmdk.addEventListener('click', e => { if (e.target === cmdk) cmdk.close(); });
      cmdk._draw = draw;
    }
    const q = cmdk.querySelector('.cmdk-q');
    q.value = '';
    cmdk._draw();
    if (!cmdk.open) cmdk.showModal();
    q.focus();
  }
  window.openSearch = openCmdk;

  function refreshAccount() {
    const bar = document.getElementById('topbar');
    if (!bar) return;
    const { name, email } = getStoredUserInfo();
    bar.querySelector('[data-initial]').textContent = (name || email || '·').trim().charAt(0);
    bar.querySelector('[data-name]').textContent = name || 'Signed in';
    bar.querySelector('[data-email]').textContent = email;
  }
  window.refreshAccount = refreshAccount;

  // ---- Toasts. Parked inside the top-most open dialog when there is one: a
  // modal dialog sits in the browser's top layer, so anything outside it
  // (fixed toasts included) would be hidden behind it.
  function park(el) {
    const top = [...document.querySelectorAll('dialog[open]')].pop();
    const home = top || document.body;
    if (el.parentElement !== home) home.append(el);
  }
  let toastBox;
  // showToast(msg, 'ok', { undo }) adds an Undo button and stays up longer:
  // for actions done straight away instead of asking "Are you sure?" first.
  function showToast(message, type = 'ok', opts = {}) {
    if (!toastBox) {
      toastBox = document.createElement('div');
      toastBox.className = 'toasts';
      toastBox.setAttribute('aria-live', 'polite');
    }
    park(toastBox);
    const el = document.createElement('div');
    el.className = `toast-msg ${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.textContent = message;
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 250); };
    if (opts.undo) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-undo';
      b.textContent = 'Undo';
      b.addEventListener('click', async () => {
        b.disabled = true;
        close();
        try { await opts.undo(); } catch (err) { showToast('Couldn’t undo: ' + err.message, 'error'); }
      }, { once: true });
      el.append(b);
    }
    toastBox.append(el);
    setTimeout(close, type === 'error' ? 8000 : opts.undo ? 8000 : 3500);
  }
  window.showToast = showToast;

  // ---- Session expiry
  let banner;
  let waiters = [];
  let expiryTimer = null;

  function ensureBanner() {
    if (banner) return banner;
    banner = document.createElement('div');
    banner.className = 'session-banner';
    banner.setAttribute('role', 'alert');
    banner.hidden = true;
    banner.innerHTML = `
      <span class="sb-text"><strong>Your Google session has expired.</strong> Nothing you've typed is lost — reconnect and carry on.</span>
      <button type="button" class="btn sm">Reconnect</button>`;
    banner.querySelector('button').addEventListener('click', reconnect);
    return banner;
  }

  function showExpired() {
    if (document.body.classList.contains('signed-out')) return;
    const b = ensureBanner();
    // Signed in without the Google Sheets permission (js/config.js): say so,
    // since Reconnect will show Google's permission screen this time.
    let needsConsent = false;
    try { needsConsent = localStorage.getItem(NEEDS_CONSENT_KEY) === '1'; } catch (e) {}
    b.querySelector('.sb-text').innerHTML = needsConsent
      ? `<strong>The app needs permission to use Google Sheets.</strong> Press Reconnect and tick the Google Sheets box on Google's screen.`
      : `<strong>Your Google session has expired.</strong> Nothing you've typed is lost — reconnect and carry on.`;
    park(b);
    b.hidden = false;
  }

  // googleFetch calls this when it has no valid token; resolves with a fresh one.
  window.waitForReconnect = function () {
    showExpired();
    return new Promise(resolve => waiters.push(resolve));
  };

  function onReconnected(quiet) {
    const token = getStoredToken();
    if (!token) return;
    if (banner) banner.hidden = true;
    const pending = waiters.length;
    waiters.forEach(resolve => resolve(token));
    waiters = [];
    armExpiryTimer();
    refreshAccount();
    if (!quiet) showToast(pending ? 'Reconnected — finishing what you were saving.' : 'Reconnected. Carry on where you left off.');
  }

  function reconnect() {
    const btn = banner.querySelector('button');
    btn.disabled = true;
    try {
      const client = initGoogleAuth({
        clientId: getStoredConfig().clientId,
        onToken: () => { btn.disabled = false; onReconnected(false); },
        onError: msg => { btn.disabled = false; showToast(msg, 'error'); }
      });
      // With a hint Google can skip the account chooser and close the popup at
      // once — unless a permission was refused last time (see js/config.js).
      client.requestAccessToken(signInRequest());
    } catch (e) {
      btn.disabled = false;
      showToast('Google sign-in is still loading — try again in a moment.', 'error');
    }
  }

  function armExpiryTimer() {
    clearTimeout(expiryTimer);
    const expiry = parseInt(localStorage.getItem(PROVISIONS_KEYS.tokenExpiry) || '0', 10);
    if (!expiry || !getStoredToken()) return;
    expiryTimer = setTimeout(checkExpiry, Math.min(expiry - Date.now(), 2 ** 31 - 1));
  }

  function checkExpiry() {
    if (!getStoredToken() && localStorage.getItem(PROVISIONS_KEYS.userEmail)) showExpired();
  }

  // Timers stall while a laptop sleeps, so re-check when the tab comes back.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkExpiry(); });
  // Reconnecting (or signing in) in another tab counts here too.
  window.addEventListener('storage', e => {
    if (e.key === PROVISIONS_KEYS.token && getStoredToken()) onReconnected(true);
  });

  // ---- Loading feedback
  let inFlight = 0;
  let idleTimer = null;
  let barTimer = null;
  let firstLoadDone = false;
  let lastClick = null;
  const busyButtons = new Set();

  document.addEventListener('click', e => {
    const btn = e.target.closest('button, .btn');
    if (btn && !btn.closest('.topbar, .session-banner')) lastClick = { el: btn, at: Date.now() };
  }, true);

  document.addEventListener('google-request', e => {
    inFlight = Math.max(0, inFlight + e.detail.delta);
    const bar = document.querySelector('.topbar .net-bar');
    if (e.detail.delta > 0) {
      clearTimeout(idleTimer);
      // Only show the bar for requests that take a moment, so quick ones don't flicker it.
      if (!barTimer) barTimer = setTimeout(() => bar?.classList.add('on'), 150);
      if (firstLoadDone && lastClick && Date.now() - lastClick.at < 1500 && lastClick.el.isConnected) {
        lastClick.el.classList.add('is-busy');
        busyButtons.add(lastClick.el);
      }
    } else if (inFlight === 0) {
      // A save is often several requests in a row; wait a beat before calling it done.
      idleTimer = setTimeout(() => {
        clearTimeout(barTimer); barTimer = null;
        bar?.classList.remove('on');
        busyButtons.forEach(b => b.classList.remove('is-busy'));
        busyButtons.clear();
        lastClick = null;
        finishFirstLoad();
      }, 200);
    }
  });

  function startFirstLoad() {
    if (!getStoredToken()) { firstLoadDone = true; return; }
    const loader = document.createElement('div');
    loader.className = 'page-loader';
    loader.innerHTML = `<div class="pl-logo"><img src="img/logo.png" alt=""></div><p>Loading…</p>`;
    document.body.append(loader);
    document.body.classList.add('page-loading');
    // A page that makes no requests on load shouldn't sit behind the loader.
    window.addEventListener('load', () => setTimeout(() => { if (inFlight === 0) finishFirstLoad(); }, 400));
  }

  function finishFirstLoad() {
    if (firstLoadDone) return;
    firstLoadDone = true;
    document.body.classList.remove('page-loading');
    const loader = document.querySelector('.page-loader');
    if (loader) { loader.classList.add('out'); setTimeout(() => loader.remove(), 300); }
  }
  // index.html shows the loader again after its sign-in completes.
  window.restartPageLoader = function () { firstLoadDone = false; document.querySelector('.page-loader')?.remove(); startFirstLoad(); };

  // Keep the banner and toasts in whichever dialog is on top as dialogs open and close.
  new MutationObserver(() => {
    if (banner && !banner.hidden) park(banner);
    if (toastBox) park(toastBox);
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });

  // ---- Opening an order or PO in place ----
  // A link to orders.html?open=ID or purchase-orders.html?open=ID anywhere
  // in the app opens that record's dialog over the current page instead of
  // navigating away. The target page loads in a transparent full-screen
  // iframe in "embed" mode (?embed=1: no top bar or list, just its dialog),
  // so there's still only one order screen and one PO screen to maintain.
  // When the dialog closes the iframe goes away and the page re-reads its
  // data through window.onRecordDialogClosed, if it sets one.
  const EMBED = new URLSearchParams(location.search).has('embed');
  if (EMBED) document.documentElement.classList.add('embedded');

  function openInPlace(url) {
    const shade = document.createElement('div');
    shade.className = 'record-shade';
    shade.innerHTML = '<span class="record-spinner" aria-label="Loading"></span>';
    const frame = document.createElement('iframe');
    frame.className = 'record-frame';
    frame.title = 'Order details';
    frame.src = url + (url.includes('?') ? '&' : '?') + 'embed=1';
    document.body.append(shade, frame);

    const done = () => {
      window.removeEventListener('message', onMessage);
      frame.remove();
      shade.remove();
      if (typeof window.onRecordDialogClosed === 'function') window.onRecordDialogClosed();
    };
    // Clicking the shade while it's still loading gives up on it.
    shade.addEventListener('click', () => { if (!frame.classList.contains('show')) done(); });
    function onMessage(e) {
      if (e.source !== frame.contentWindow || e.origin !== location.origin) return;
      const type = e.data && e.data.provisionsEmbed;
      if (type === 'ready') {
        shade.classList.add('ready');
        frame.classList.add('show');
        frame.contentWindow.focus();
      } else if (type === 'closed') {
        done();
      }
    }
    window.addEventListener('message', onMessage);
  }
  window.openInPlace = openInPlace;

  if (!EMBED) {
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href]');
      // Cmd/Ctrl/Shift-click still opens the full page in a new tab.
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const url = new URL(a.href, location.href);
      const target = url.pathname.split('/').pop();
      if (url.origin !== location.origin || !url.searchParams.get('open')) return;
      if (target !== 'orders.html' && target !== 'purchase-orders.html') return;
      if (target === (location.pathname.split('/').pop() || 'index.html')) return; // that page opens its own dialogs
      e.preventDefault();
      openInPlace(target + url.search);
    });
  } else {
    // Tell the parent page when the record's dialog has opened (show the
    // iframe) and when every dialog has closed again (remove it). The short
    // wait rides out a page closing one dialog and opening the next.
    const tell = (type) => parent.postMessage({ provisionsEmbed: type }, location.origin);
    let opened = false, closeTimer = null;
    new MutationObserver(() => {
      if (document.querySelector('dialog[open]')) {
        clearTimeout(closeTimer);
        if (!opened) { opened = true; tell('ready'); }
      } else if (opened) {
        clearTimeout(closeTimer);
        closeTimer = setTimeout(() => { if (!document.querySelector('dialog[open]')) tell('closed'); }, 150);
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    // For a page whose deep-linked record doesn't exist (deleted meanwhile).
    window.embedNothingToShow = () => tell('closed');
  }

  renderTopbar();
  startFirstLoad();
  armExpiryTimer();
})();
