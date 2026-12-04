// A product's lots, on the Stock tab of its record (products.html) — what
// stock.html used to show as "By batch", plus the two things you do to a
// lot from there: put it on offer (the LotDiscounts tab; lotDiscount() in
// js/pricing.js) and adjust stock by hand.
//
// Needs js/util.js, js/sheets.js, js/lot-holds.js, js/pricing.js,
// js/dialog-guard.js and js/searchable-select.js. The page calls
// loadStockLots(spreadsheetId) (which also loads lot holds and discounts and
// registers the discounts with js/pricing.js), then renderStockLots(...)
// into a container. Every write ends with stockLotsChanged(), which the
// page sets to reload and redraw.

let stockLots = { batches: [], discountRows: [] };
let stockLotsChanged = () => {};

const STOCK_LOTS_SHORT_DAYS = 21; // the Today page's "short-dated" alert

function stockLotsDaysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr + 'T00:00:00');
  if (isNaN(target)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target - today) / 86400000);
}

function bbeTag(dateStr) {
  if (!dateStr) return `<span class="tag t-amb">No date</span>`;
  const d = stockLotsDaysUntil(dateStr);
  if (d === null) return `<span class="tag t-amb">${escapeHtml(dateStr)}</span>`;
  if (d < 0) return `<span class="tag t-crit">Past BBE — ${escapeHtml(dateStr)}</span>`;
  if (d <= 3) return `<span class="tag t-crit">${d}d left — ${escapeHtml(dateStr)}</span>`;
  if (d <= 7) return `<span class="tag t-warn">${d}d left — ${escapeHtml(dateStr)}</span>`;
  return `<span class="tag t-ok">${d}d left — ${escapeHtml(dateStr)}</span>`;
}

// One entry per delivered batch (product code + lot): received, allocated
// (every Allocations row against it — orders, waste, manual removals) and
// what's left, soonest best-before first.
function computeBatches(deliveries, allocations) {
  const batches = {};
  const key = (code, batch) => `${code} ${batch}`;
  deliveries.forEach(d => {
    const k = key(d['PRODUCT CODE'], d['BATCH/LOT NUMBER']);
    if (!batches[k]) {
      batches[k] = {
        code: d['PRODUCT CODE'], batch: d['BATCH/LOT NUMBER'], supplier: d.SUPPLIER,
        received: d['DATE RECEIVED'], bbe: d['BEST BEFORE DATE'], unit: d.UNIT || 'kg',
        qtyReceived: 0, qtyAllocated: 0
      };
    }
    batches[k].qtyReceived += parseFloat(d['QTY RECEIVED']) || 0;
    // Earliest best-before wins if the same batch number was logged twice.
    if (d['BEST BEFORE DATE'] && (!batches[k].bbe || d['BEST BEFORE DATE'] < batches[k].bbe)) batches[k].bbe = d['BEST BEFORE DATE'];
  });
  allocations.forEach(a => {
    const b = batches[key(a['PRODUCT CODE'], a['BATCH/LOT NUMBER'])];
    if (b) b.qtyAllocated += parseFloat(a['QTY ALLOCATED']) || 0;
  });
  return Object.values(batches)
    .map(b => ({ ...b, remaining: b.qtyReceived - b.qtyAllocated }))
    .sort((a, b) => (a.bbe || '9999').localeCompare(b.bbe || '9999'));
}

const lotInStock = b => b.remaining > 0.0001;
// Short-dated: 0–21 days left. Past its best-before is "out of date", its own alert.
const lotShortDated = b => lotInStock(b) && stockLotsDaysUntil(b.bbe) !== null && stockLotsDaysUntil(b.bbe) >= 0 && stockLotsDaysUntil(b.bbe) <= STOCK_LOTS_SHORT_DAYS;
const lotExpired = b => lotInStock(b) && stockLotsDaysUntil(b.bbe) !== null && stockLotsDaysUntil(b.bbe) < 0;

// Reads Deliveries, Allocations, LotHolds and LotDiscounts; registers the
// discounts with js/pricing.js (alongside whatever else `pricing` holds).
async function loadStockLots(spreadsheetId, pricing = {}) {
  const toObjects = ([head = [], ...rows]) => rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  const [deliveries, allocations, , discountRows] = await Promise.all([
    sheetsGet(spreadsheetId, 'Deliveries!A:Z'),
    sheetsGet(spreadsheetId, 'Allocations!A:Z'),
    loadLotHolds(spreadsheetId),
    loadLotDiscountRows(spreadsheetId)
  ]);
  const d = toObjects(deliveries), a = toObjects(allocations);
  stockLots = { batches: computeBatches(d, a), discountRows, deliveries: d, allocations: a };
  registerPricing({ ...pricing, lotDiscounts: discountRows.map(r => r.obj) });
  return stockLots;
}

// The lots of these stock codes, as a Stock tab: in-stock lots with their
// offer, a fold for used-up ones, and Adjust stock. `products` are the SKUs
// (header-keyed) the codes belong to, for names and the adjust picker.
function renderStockLots(container, { codes, products, loading }) {
  if (loading) { container.innerHTML = '<div class="cz-empty">Loading lots…</div>'; return; }
  const codeSet = new Set(codes);
  const all = stockLots.batches.filter(b => codeSet.has(b.code));
  const live = all.filter(lotInStock), done = all.filter(b => !lotInStock(b));
  const nameOf = code => (products.find(p => p['Product code'] === code) || {})['Product name'] || code;
  const showCode = new Set(all.map(b => b.code)).size > 1;
  const totals = {};
  live.forEach(b => { totals[b.unit] = (totals[b.unit] || 0) + b.remaining; });
  const totalTxt = Object.entries(totals).map(([u, n]) => qtyUnit(Math.round(n * 100) / 100, u)).join(' + ');

  const row = b => {
    const hold = lotInStock(b) ? lotHold(b.code, b.batch) : null;
    return `<tr style="${lotInStock(b) ? '' : 'opacity:.5;'}">
      <td class="code"><a href="trace.html?lot=${encodeURIComponent(b.batch)}&code=${encodeURIComponent(b.code)}" title="Trace this lot">${escapeHtml(b.batch)}</a> ${lotHoldTag(hold)}
        ${showCode ? `<div class="muted" style="font-size:11.5px; font-family:inherit;" title="${escapeHtml(nameOf(b.code))}">${escapeHtml(b.code)}</div>` : ''}</td>
      <td>${lotInStock(b) ? bbeTag(b.bbe) : escapeHtml(b.bbe || '—')}</td>
      <td class="num"><strong>${b.remaining.toFixed(2)}</strong> <span class="muted">/ ${b.qtyReceived.toFixed(2)} ${unitLabel(b.unit)}</span></td>
      <td><span style="font-size:12.5px;">${escapeHtml(b.received || '—')}</span><div class="muted" style="font-size:11.5px;">${escapeHtml(b.supplier || 'Manual')}</div></td>
      <td style="white-space:nowrap; text-align:right;">${offerCellHtml(b)}</td>
    </tr>`;
  };
  const head = `<thead><tr><th>Lot</th><th>Best before</th><th class="num">Left / received</th><th>Received</th><th style="text-align:right;">Offer</th></tr></thead>`;

  container.innerHTML = `
    <div class="sp-section">
      <div class="cz-channel">
        <h4>In stock <span class="code">${live.length ? `${totalTxt} · ${live.length} lot${live.length === 1 ? '' : 's'}` : 'none'}</span>
          <button type="button" class="btn ghost sm" data-adjust style="margin-left:auto;">+ Adjust stock</button></h4>
        ${live.length ? `<div class="scroll" style="overflow-x:auto;"><table class="lots-table">${head}<tbody>${live.map(row).join('')}</tbody></table></div>`
          : '<div class="cz-empty">Nothing on the shelf — no lot with stock left.</div>'}
        <p class="muted" style="font-size:12px; margin:8px 0 0;">A discount is on one lot only: orders delivered from the day it's made that take stock from it get it, on top of the customer's or order discount.</p>
      </div>
      ${done.length ? `<details class="cz-channel"><summary class="muted" style="cursor:pointer; font-size:13px;">${done.length} used-up lot${done.length === 1 ? '' : 's'}</summary>
        <div class="scroll" style="overflow-x:auto; margin-top:8px;"><table class="lots-table">${head}<tbody>${done.slice().reverse().map(row).join('')}</tbody></table></div></details>` : ''}
    </div>`;

  container.querySelectorAll('[data-disc]').forEach(btn => btn.addEventListener('click', () => {
    const b = all.find(x => `${x.code}|${x.batch}` === btn.dataset.disc);
    if (b) openLotDiscount(b, nameOf(b.code));
  }));
  container.querySelectorAll('[data-end-disc]').forEach(btn => btn.addEventListener('click', () => endLotDiscount(btn.dataset.endDisc, btn)));
  // Stock is only ever held on SKUs that aren't cut from anything — a
  // portion's sits on its wheel's lots.
  const stockSkus = products.filter(p => codeSet.has(p['Product code']) && !p['Cut from (code)']);
  container.querySelector('[data-adjust]').addEventListener('click', () => openAdjustStock(stockSkus));
}

// ---- Lot discounts ----
//
// A % off one lot — usually short-dated stock — set in two clicks. New Order
// shows it on that lot (and its "On offer" filter), and the Xero export bills
// those lines at the lot % on top of the order discount. It never touches
// other lots or later deliveries. "End" stops it for orders delivered from
// today; orders already out keep it.
function offerCellHtml(b) {
  if (!lotInStock(b)) return '';
  const d = lotDiscount(b.code, b.batch);
  if (d) return `${lotOffTag(d)}${d.reason ? ` <span class="muted" style="font-size:12px;">${escapeHtml(d.reason)}</span>` : ''} <button type="button" class="btn ghost sm" data-end-disc="${escapeHtml(d.id)}" title="Stop this discount for orders delivered from today">End</button>`;
  const days = stockLotsDaysUntil(b.bbe);
  return `<button type="button" class="btn ghost sm${days !== null && days <= 7 ? ' attn' : ''}" data-disc="${escapeHtml(`${b.code}|${b.batch}`)}" title="Put a % off this lot">Discount</button>`;
}

const LOT_DISC_REASONS = ['Short-dated', 'Overstock', 'Damaged packaging', 'Other'];

// One <dialog> per page, made on first use, so pages only need this file.
function stockLotsDialog(id) {
  let dlg = document.getElementById(id);
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = id;
    dlg.innerHTML = '<form></form>';
    document.body.appendChild(dlg);
  }
  return dlg;
}

const STOCK_LOTS_CLOSE_X = `<button type="button" class="dlg-close" data-cancel aria-label="Close">
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;

function openLotDiscount(b, productName) {
  const dlg = stockLotsDialog('lotDiscDialog');
  const form = dlg.querySelector('form');
  const days = stockLotsDaysUntil(b.bbe);
  const defReason = days !== null && days <= 7 ? 'Short-dated' : 'Overstock';
  form.innerHTML = `
    <div class="dlg-h">
      <div>
        <div class="ttl">Discount lot ${escapeHtml(b.batch)}</div>
        <div class="subtitle">${escapeHtml(productName || b.code)} · ${b.remaining.toFixed(2)} ${unitLabel(b.unit)} left${b.bbe ? ` · best before ${escapeHtml(b.bbe)}` : ''}</div>
      </div>
      ${STOCK_LOTS_CLOSE_X}
    </div>
    <div class="dlg-b">
      <div class="field">
        <label for="ld_pct">% off this lot</label>
        <div class="ld-quick">${[10, 20, 30, 50].map(n => `<button type="button" class="day-chip" data-pct="${n}">${n}%</button>`).join('')}</div>
        <input type="number" id="ld_pct" min="1" max="100" step="any" placeholder="e.g. 20" style="max-width:140px;">
      </div>
      <div class="field" style="margin-top:12px;">
        <label for="ld_reason">Reason</label>
        <select id="ld_reason">${LOT_DISC_REASONS.map(r => `<option${r === defReason ? ' selected' : ''}>${r}</option>`).join('')}</select>
      </div>
      <p class="muted" style="font-size:12.5px; margin:12px 0 0;">Only this lot: orders delivered from today that take stock from it get the discount, on top of the customer's or order discount. Other lots and future deliveries keep their normal price.</p>
      <div id="ld_status" class="mono" style="margin-top:10px; font-size:12.5px; color:var(--steel);"></div>
    </div>
    <div class="dlg-f">
      <button type="button" class="btn ghost" data-cancel>Cancel</button>
      <button type="submit" class="btn">Put on offer</button>
    </div>`;
  form.querySelectorAll('[data-cancel]').forEach(x => x.addEventListener('click', () => dlg.close()));
  form.querySelectorAll('[data-pct]').forEach(x => x.addEventListener('click', () => {
    form.querySelector('#ld_pct').value = x.dataset.pct;
    form.querySelectorAll('[data-pct]').forEach(y => y.classList.toggle('on', y === x));
  }));
  form.onsubmit = async e => {
    e.preventDefault();
    const status = form.querySelector('#ld_status');
    const pct = parseFloat(form.querySelector('#ld_pct').value);
    if (!(pct > 0 && pct <= 100)) { status.textContent = 'Enter a % between 1 and 100.'; status.style.color = 'var(--crit)'; return; }
    const spreadsheetId = getStoredConfig().spreadsheetId;
    status.textContent = 'Saving…'; status.style.color = 'var(--steel)';
    try {
      const existing = await sheetsGet(spreadsheetId, 'LotDiscounts!A:A');
      const id = nextId(existing.length ? existing : [['ID']], 'LD');
      await sheetsAppend(spreadsheetId, 'LotDiscounts!A:I', [id, b.code, b.batch, pct, form.querySelector('#ld_reason').value, localStamp(), currentUserLabel(), '', '']);
      dlg.close();
      showToast(`Lot ${b.batch} is ${pct}% off`);
      stockLotsChanged();
    } catch (err) {
      status.textContent = /Unable to parse range|not found/i.test(err.message) ? 'Run Setup first — it adds the LotDiscounts tab.' : 'Error: ' + err.message;
      status.style.color = 'var(--crit)';
    }
  };
  dlg.showModal();
}

async function endLotDiscount(id, btn) {
  const row = stockLots.discountRows.find(r => r.obj.ID === id);
  if (!row) return;
  btn.disabled = true;
  try {
    const range = `LotDiscounts!H${row.rowNumber}:I${row.rowNumber}`;
    await sheetsUpdateRange(getStoredConfig().spreadsheetId, range, [[localStamp(), currentUserLabel()]]);
    showToast(`Ended the ${row.obj['DISCOUNT %']}% discount on lot ${row.obj['BATCH/LOT NUMBER']}`, 'ok', {
      undo: async () => {
        await sheetsUpdateRange(getStoredConfig().spreadsheetId, range, [['', '']]);
        stockLotsChanged();
      }
    });
    stockLotsChanged();
  } catch (err) {
    btn.disabled = false;
    showToast('Couldn’t end it: ' + err.message, 'error');
  }
}

// ---- Adjust stock — the only way stock enters/leaves the system outside a
// PO delivery or an order allocation. "Add" writes a normal Deliveries row
// (blank supplier/PO ID mark it as manual); "Remove" writes an Allocations
// row against an existing lot with a synthetic ORDER LINE ID ('ADJUSTMENT')
// so it never shows up on any real order's allocation panel, but still counts
// against that lot everywhere on-hand is computed (here, the pickers,
// stock-take).

let adjustGuard = null, adjustDirty = null;

function openAdjustStock(skus) {
  const dlg = stockLotsDialog('adjustDialog');
  const form = dlg.querySelector('form');
  if (!adjustGuard) adjustGuard = attachDiscardGuard(dlg, { scope: form, isDirtyOverride: () => adjustDirty ? adjustDirty() : false });
  const todayIso = new Date().toISOString().slice(0, 10);
  form.innerHTML = `
    <div class="dlg-h"><div><div class="ttl">Adjust stock</div></div>${STOCK_LOTS_CLOSE_X}</div>
    <div class="dlg-b">
      <div class="row">
        <div class="col field">
          <label>SKU *</label>
          <select id="adj_product">${skus.length > 1 ? '<option value="">Select a SKU…</option>' : ''}${skus.map(p => `<option value="${escapeHtml(p['Product code'])}">${escapeHtml(p['Product name'])} — ${escapeHtml(p['Product code'])}</option>`).join('')}</select>
        </div>
        <div class="col field">
          <label>Type *</label>
          <select id="adj_type"><option value="add">Add stock</option><option value="remove">Remove stock</option></select>
        </div>
      </div>
      <div id="adj_addFields">
        <div class="row">
          <div class="col field"><label>Quantity *</label><input type="number" step="any" min="0" id="adj_addQty" placeholder="e.g. 5"></div>
          <div class="col field"><label>Batch / lot number</label><input type="text" id="adj_addBatch" placeholder="Leave blank to auto-generate"></div>
        </div>
        <div class="field"><label>Best before date</label><input type="date" id="adj_addBbe"></div>
      </div>
      <div id="adj_removeFields" style="display:none;">
        <div class="row">
          <div class="col field"><label>Batch / lot *</label><select id="adj_removeBatch"></select></div>
          <div class="col field"><label>Quantity *</label><input type="number" step="any" min="0" id="adj_removeQty" placeholder="e.g. 2"></div>
        </div>
      </div>
      <div class="field" style="margin-top:12px;">
        <label id="adj_notesLabel">Notes</label>
        <textarea id="adj_notes" placeholder="e.g. Opening stock, damaged in transit, stock-take correction"></textarea>
      </div>
      <div id="adjustDlgStatus" class="mono" style="margin-top:10px; font-size:12.5px; color:var(--steel);"></div>
    </div>
    <div class="dlg-f">
      <button type="button" class="btn ghost" data-cancel>Cancel</button>
      <button type="submit" class="btn">Save adjustment</button>
    </div>`;

  const $ = sel => form.querySelector(sel);
  const setDlgStatus = (msg, kind) => { const el = $('#adjustDlgStatus'); el.textContent = msg; el.style.color = kind === 'error' ? 'var(--crit)' : 'var(--steel)'; };
  const populateRemove = () => {
    const code = $('#adj_product').value, sel = $('#adj_removeBatch');
    const lots = stockLots.batches.filter(b => b.code === code && lotInStock(b));
    sel.innerHTML = !code ? '<option value="">Pick a SKU first…</option>'
      : !lots.length ? '<option value="">No stock on hand for this SKU</option>'
      : lots.map(b => `<option value="${escapeHtml(b.batch)}">${escapeHtml(b.batch)} — ${b.remaining.toFixed(2)} ${unitLabel(b.unit)} left${b.bbe ? ', BBE ' + escapeHtml(b.bbe) : ''}</option>`).join('');
  };
  const setMode = mode => {
    $('#adj_addFields').style.display = mode === 'add' ? '' : 'none';
    $('#adj_removeFields').style.display = mode === 'remove' ? '' : 'none';
    $('#adj_notesLabel').textContent = mode === 'remove' ? 'Reason *' : 'Notes';
    if (mode === 'remove') populateRemove();
  };
  if (skus.length > 3) enhanceSelect($('#adj_product'));
  setMode('add');
  adjustDirty = () => !!$('#adj_addQty').value || !!$('#adj_removeQty').value || !!$('#adj_notes').value.trim();
  form.onchange = e => {
    if (e.target.id === 'adj_type') setMode(e.target.value);
    else if (e.target.id === 'adj_product' && $('#adj_type').value === 'remove') populateRemove();
  };
  form.onclick = e => { if (e.target.closest('[data-cancel]')) adjustGuard.guardedClose(); };
  form.onsubmit = async e => {
    e.preventDefault();
    const spreadsheetId = getStoredConfig().spreadsheetId;
    const code = $('#adj_product').value, mode = $('#adj_type').value, notes = $('#adj_notes').value.trim();
    if (!code) { setDlgStatus('Pick a SKU.', 'error'); return; }
    const p = skus.find(x => x['Product code'] === code);
    const unit = p && p['Pricing basis'] === 'Per kg' ? 'kg' : 'pc';
    try {
      if (mode === 'add') {
        const qty = parseFloat($('#adj_addQty').value);
        if (!qty || qty <= 0) { setDlgStatus('Enter a quantity.', 'error'); return; }
        const batch = $('#adj_addBatch').value.trim() || `ADJ-${todayIso}-${code}`;
        setDlgStatus('Saving…');
        const existing = await sheetsGet(spreadsheetId, 'Deliveries!A:A');
        const id = nextId(existing.length ? existing : [['ID']], 'DEL');
        await sheetsAppend(spreadsheetId, 'Deliveries!A:J', [id, todayIso, '', code, batch, $('#adj_addBbe').value, qty, unit, notes, '']);
        showToast(`Added ${qtyUnit(qty, unit)} of ${code}`);
      } else {
        const batch = $('#adj_removeBatch').value, qty = parseFloat($('#adj_removeQty').value);
        if (!batch) { setDlgStatus('Pick a lot to remove from.', 'error'); return; }
        if (!qty || qty <= 0) { setDlgStatus('Enter a quantity.', 'error'); return; }
        if (!notes) { setDlgStatus('Enter a reason for the removal.', 'error'); return; }
        const b = stockLots.batches.find(x => x.code === code && x.batch === batch);
        if (b && qty > b.remaining + 0.0001) { setDlgStatus(`Only ${qtyUnit(Math.round(b.remaining * 1000) / 1000, unit)} left in that lot.`, 'error'); return; }
        setDlgStatus('Saving…');
        const existing = await sheetsGet(spreadsheetId, 'Allocations!A:A');
        const id = nextId(existing.length ? existing : [['ID']], 'ALO');
        await sheetsAppend(spreadsheetId, 'Allocations!A:G', [id, 'ADJUSTMENT', code, batch, qty, todayIso, notes]);
        showToast(`Removed ${qtyUnit(qty, unit)} of ${code}`);
      }
      adjustDirty = null;
      dlg.close();
      stockLotsChanged();
    } catch (err) {
      setDlgStatus('Error: ' + err.message, 'error');
    }
  };
  dlg.showModal();
  adjustGuard.arm();
}
