// Shared by the warehouse list pages — cutting-list.html, picking.html,
// lists.html (Packing) and day-sheet.html. One read of everything an order's
// lines, lots and customers need (loadListsData), the week/day picker, and the
// per-order helpers every list is built from (packLines, packingGroups, ...).
//
// Pages keep the result in the global `data` so their render functions can
// re-draw (a day chip, a reordered drop) without another round trip.

let data = null;

function toObjects(rows) {
  if (!rows.length) return [];
  const [head, ...rest] = rows;
  return rest.map(r => {
    const o = {};
    head.forEach((h, i) => { o[h] = r[i] ?? ''; });
    return o;
  });
}

async function loadListsData(spreadsheetId, token) {
  const groupsP = loadProductGroups(spreadsheetId); // in parallel with the reads below
  const cutsP = loadOptionalTab(spreadsheetId, 'Cuts');
  const holdsP = loadLotHolds(spreadsheetId); // js/lot-holds.js — lotHold() after this
  // Selling prices, only where js/pricing.js is loaded (Packing's Xero export).
  const pricesP = typeof loadPrices === 'function' ? loadPrices(spreadsheetId) : null;
  const discountRulesP = pricesP ? loadDiscountRules(spreadsheetId) : null;
  const lotDiscountsP = pricesP ? loadLotDiscounts(spreadsheetId) : null;
  const [orderRows, lineRows, allocRows, productRows, deliveryRows, customerRows, poRows, polRows] = await Promise.all([
    sheetsGet(spreadsheetId, 'Orders!A:Z', token),
    sheetsGet(spreadsheetId, 'OrderLines!A:Z', token),
    sheetsGet(spreadsheetId, 'Allocations!A:Z', token),
    sheetsGet(spreadsheetId, 'Products!A:AZ', token),
    sheetsGet(spreadsheetId, 'Deliveries!A:Z', token),
    sheetsGet(spreadsheetId, 'Customers!A:Z', token),
    sheetsGet(spreadsheetId, 'PurchaseOrders!A:Z', token),
    sheetsGet(spreadsheetId, 'PurchaseOrderLines!A:Z', token)
  ]);

  const productByCode = {};
  const products = toObjects(productRows);
  products.forEach(p => { productByCode[p['Product code']] = p; });
  registerProducts(products);
  const groups = await groupsP;
  registerProductGroups(groups);
  if (pricesP) registerPricing({ products, groups, prices: await pricesP, discountRules: await discountRulesP, lotDiscounts: await lotDiscountsP });

  const deliveryByKey = {};
  toObjects(deliveryRows).forEach(d => {
    deliveryByKey[`${d['PRODUCT CODE']} ${d['BATCH/LOT NUMBER']}`] = d;
  });

  const customerByName = {};
  toObjects(customerRows).forEach(c => { customerByName[c['Customer name (as in Xero)']] = c; });

  // DROP ORDER and BOXES were appended to Orders after launch — until
  // Setup has been re-run those columns don't exist and can't be saved.
  const dropIdx = (orderRows[0] || []).indexOf('DROP ORDER');
  const boxesIdx = (orderRows[0] || []).indexOf('BOXES');

  return {
    orders: toObjects(orderRows).map((o, i) => ({ ...o, rowNumber: i + 2 })),
    orderHeaders: orderRows[0] || [],
    lines: toObjects(lineRows).map((l, i) => ({ ...l, rowNumber: i + 2 })),
    // PICKED / PACKED ("YYYY-MM-DD HH:MM · Name", ticked on pick-pack.html)
    // were appended to OrderLines later — null until Setup has been re-run.
    pickedCol: colOf(lineRows[0], 'PICKED'),
    packedCol: colOf(lineRows[0], 'PACKED'),
    allocs: toObjects(allocRows),
    productByCode, deliveryByKey, customerByName,
    cutsOfLine: cutsByLine((await cutsP).rows),
    holds: await holdsP,
    // PO line → its PO, for lines held by a reservation on stock still arriving.
    poOfLine: (() => {
      const pos = Object.fromEntries(toObjects(poRows).map(po => [po.ID, po]));
      return Object.fromEntries(toObjects(polRows).map(l => [l.ID, pos[l['PO ID']] || { ID: l['PO ID'] }]));
    })(),
    // For the Today page (index.html): goods in and stock alerts.
    purchaseOrders: toObjects(poRows),
    poLines: toObjects(polRows),
    deliveries: toObjects(deliveryRows),
    products,
    dropCol: dropIdx >= 0 ? colLetter(dropIdx + 1) : null,
    boxesCol: boxesIdx >= 0 ? colLetter(boxesIdx + 1) : null
  };
}

function colOf(headerRow, name) {
  const i = (headerRow || []).indexOf(name);
  return i >= 0 ? colLetter(i + 1) : null;
}

// The POs an order's lines are still waiting on (stock reserved, not arrived).
function awaitingPos(pls) {
  return [...new Set(pls.flatMap(l => l.lots.filter(x => x.awaiting).map(x => x.awaiting)))];
}

// Why an order can't be marked packed yet, or '' when it can: it's still short
// of stock, has cheese to weigh, or has whole items not picked yet.
function packBlocker(order) {
  const lines = data.lines.filter(l => l['ORDER ID'] === order.ID);
  const pls = packLines(order);
  if (order.STATUS === 'New' || pls.some(l => l.short)) return 'Still short of stock';
  // Stock reserved on a PO that hasn't arrived isn't on the shelf: packing now
  // would send the order (and invoice it) short.
  const waiting = awaitingPos(pls);
  if (waiting.length) return `Waiting on ${waiting.join(', ')}`;
  if (!orderAllWeighed(lines, data.productByCode, l => (data.cutsOfLine[l.ID] || []).length)) return 'Cheese still to weigh';
  if (order.STATUS === 'Allocated' && orderNeedsPick(lines, data.productByCode)) return 'Not picked yet';
  return '';
}

// ---- dates — weeks run Monday–Sunday; orders are picked by DELIVERY DATE ----

function mondayOf(date) {
  const d = new Date(date);
  const day = d.getDay(); // 0 Sun .. 6 Sat
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  d.setHours(0, 0, 0, 0);
  return d;
}

function weekRange(offset) {
  const start = mondayOf(new Date());
  start.setDate(start.getDate() + offset * 7);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { start, end };
}

// Local-date ISO string (not toISOString, which converts to UTC and can
// shift the date near midnight in a +ve timezone like BST).
function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtWeekRange(start, end) {
  const sameMonth = start.getMonth() === end.getMonth();
  const s = start.toLocaleDateString('en-GB', sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' });
  const e = end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${s}–${e}`;
}

function fmtDateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d)) return iso;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

// Best-before dates: day, month and year ("28 Sept 2027") — a lot can be
// good for a year or more, so the weekday would mislead.
function fmtBbe(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d)) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtDateLong(iso) {
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d)) return iso;
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

// ---- week + day picker, shared by the three week pages ----
//
// The page carries the toolbar markup (#prevWeekBtn, #weekLabel, #nextWeekBtn,
// #thisWeekBtn, optional #dayChips and #showAllToggle) and calls
// initWeekPicker(render). `dayFilter` narrows the week to one delivery date
// ('' = the whole week); the chips only list days that have orders.

let weekOffset = 0;
let dayFilter = '';
// No ?day: open on the current run (see currentRunDay) the first time the
// week's orders are read; the week is one tap away ("Whole week").
let dayAuto = true;

// The delivery day everyone's working on: the first day from today with
// orders still to send, among `orders`; '' if none.
function currentRunDay(orders) {
  const today = isoDate(new Date());
  return orders.filter(o => o.STATUS !== 'Dispatched' && o['DELIVERY DATE'] >= today)
    .map(o => o['DELIVERY DATE']).sort()[0] || '';
}

function initWeekPicker(onChange) {
  // ?day=YYYY-MM-DD (from the Today page or the Orders pipeline) opens on that
  // delivery day's week with the day picked.
  const qd = new URLSearchParams(location.search).get('day');
  if (/^\d{4}-\d{2}-\d{2}$/.test(qd || '')) {
    weekOffset = Math.round((mondayOf(new Date(qd + 'T00:00:00')) - mondayOf(new Date())) / (7 * 86400000));
    dayFilter = qd;
  }
  if (qd) dayAuto = false;
  const shift = delta => {
    weekOffset = delta === 0 ? 0 : weekOffset + delta;
    dayFilter = '';
    dayAuto = false;
    renderWeekLabel();
    if (data) onChange();
  };
  document.getElementById('prevWeekBtn').addEventListener('click', () => shift(-1));
  document.getElementById('nextWeekBtn').addEventListener('click', () => shift(1));
  document.getElementById('thisWeekBtn').addEventListener('click', () => shift(0));
  document.getElementById('showAllToggle')?.addEventListener('change', () => { if (data) onChange(); });
  document.getElementById('dayChips')?.addEventListener('click', e => {
    const chip = e.target.closest('[data-day]');
    if (!chip) return;
    dayFilter = chip.dataset.day;
    dayAuto = false;
    onChange();
  });
}

function renderWeekLabel() {
  const { start, end } = weekRange(weekOffset);
  const prefix = weekOffset === 0 ? 'This week' : weekOffset === 1 ? 'Next week' : weekOffset === -1 ? 'Last week' : 'Week of';
  document.getElementById('weekLabel').textContent = `${prefix} · ${fmtWeekRange(start, end)}`;
  document.getElementById('thisWeekBtn').style.display = weekOffset === 0 ? 'none' : '';
}

// What the lists are for, for print headings: "This week · 9–15 Nov" or
// "Thu 12 Nov" when one day is picked.
function periodLabel() {
  return dayFilter ? fmtDateShort(dayFilter) : document.getElementById('weekLabel').textContent;
}

const showDispatched = () => !!document.getElementById('showAllToggle')?.checked;

function openOrders() {
  const all = showDispatched();
  return data.orders.filter(o => all || o.STATUS !== 'Dispatched');
}

// The week's orders (narrowed to dayFilter when set), plus open orders with
// no delivery date at all, which no week can show.
function weekOrders() {
  const { start, end } = weekRange(weekOffset);
  const startIso = isoDate(start), endIso = isoDate(end);
  const open = openOrders();
  const week = open.filter(o => o['DELIVERY DATE'] >= startIso && o['DELIVERY DATE'] <= endIso);
  if (dayAuto) { dayAuto = false; dayFilter = currentRunDay(week); }
  renderDayChips(week);
  return {
    inWeek: dayFilter ? week.filter(o => o['DELIVERY DATE'] === dayFilter) : week,
    undated: open.filter(o => !o['DELIVERY DATE'])
  };
}

function renderDayChips(week) {
  const box = document.getElementById('dayChips');
  if (!box) return;
  const days = {};
  week.forEach(o => { days[o['DELIVERY DATE']] = (days[o['DELIVERY DATE']] || 0) + 1; });
  const dates = Object.keys(days).sort();
  if (dayFilter && !days[dayFilter]) dayFilter = '';
  if (dates.length < 2 && !dayFilter) { box.innerHTML = ''; return; }
  const chip = (day, label, n) => `<button type="button" class="day-chip${dayFilter === day ? ' on' : ''}" data-day="${day}" aria-pressed="${dayFilter === day}">${escapeHtml(label)} <span>${n}</span></button>`;
  box.innerHTML = chip('', 'Whole week', week.length) + dates.map(d => chip(d, fmtDateShort(d), days[d])).join('');
}

// ---- per-order helpers ----

// "Comté Petite 10/14M — 1/4 wheel 9kg" → cheese "Comté Petite 10/14M",
// portion "1/4 wheel 9kg". Product names use an em dash for the cut.
function splitPortionName(name) {
  const i = name.indexOf(' — ');
  return i < 0 ? { cheese: name, portion: '' } : { cheese: name.slice(0, i), portion: name.slice(i + 3) };
}

function zoneOf(order) {
  const c = data.customerByName[order.CUSTOMER];
  return (c && c['Delivery zone']) || '';
}

function zoneTag(zone) {
  if (zone === 'London') return '<span class="tag t-chill">London</span>';
  if (zone === 'Out of London') return '<span class="tag t-ldo">Out of London</span>';
  return '<span class="tag t-warn">No zone</span>';
}

const orderLink = (id) => `<a href="orders.html?open=${encodeURIComponent(id)}">${escapeHtml(id)}</a>`;

// London drops in truck order: saved DROP ORDER first (1 = first drop),
// then anything not placed yet, alphabetically, at the end.
function sortByDrop(orders) {
  return orders.slice().sort((a, b) => {
    const da = parseInt(a['DROP ORDER'], 10), db = parseInt(b['DROP ORDER'], 10);
    const ha = !isNaN(da), hb = !isNaN(db);
    if (ha && hb && da !== db) return da - db;
    if (ha !== hb) return ha ? -1 : 1;
    return a.CUSTOMER.localeCompare(b.CUSTOMER);
  });
}

// The order orders are packed in: Out of London first (courier), then
// London in truck order, then anything with no zone. Slips, delivery notes,
// box labels and the day sheet all follow it.
function packingGroups(orders) {
  return {
    outside: orders.filter(o => zoneOf(o) === 'Out of London').sort((a, b) => a.CUSTOMER.localeCompare(b.CUSTOMER)),
    london: sortByDrop(orders.filter(o => zoneOf(o) === 'London')),
    noZone: orders.filter(o => !['London', 'Out of London'].includes(zoneOf(o))).sort((a, b) => a.CUSTOMER.localeCompare(b.CUSTOMER))
  };
}

// The same, flattened, each London order carrying its drop number as _drop.
// Drops are numbered within one delivery date's run.
function packingOrder(orders) {
  const { outside, london, noZone } = packingGroups(orders);
  const dropNo = {};
  return [...outside, ...london.map(o => {
    const day = o['DELIVERY DATE'];
    dropNo[day] = (dropNo[day] || 0) + 1;
    return { ...o, _drop: dropNo[day] };
  }), ...noZone];
}

// Every line of an order, with the lots it's allocated from (one entry per lot
// or PO, however many Allocations rows it took) and whether it's short.
function packLines(order) {
  return data.lines.filter(l => l['ORDER ID'] === order.ID).map(l => {
    const prod = data.productByCode[l['PRODUCT CODE']];
    const ordered = parseFloat(l['QTY ORDERED']) || 0;
    const isCut = !!(prod && prod['Cut from (code)']);
    const lots = data.allocs.filter(a => a['ORDER LINE ID'] === l.ID).map(a => {
      if (a['PO LINE ID']) {
        const po = data.poOfLine[a['PO LINE ID']] || {};
        return { awaiting: po.ID || 'PO', due: po['EXPECTED END DATE'] || po['EXPECTED START DATE'] || '', qty: parseFloat(a['QTY ALLOCATED']) || 0 };
      }
      const del = data.deliveryByKey[`${a['PRODUCT CODE']} ${a['BATCH/LOT NUMBER']}`];
      return { lot: a['BATCH/LOT NUMBER'], qty: parseFloat(a['QTY ALLOCATED']) || 0, bbe: del ? del['BEST BEFORE DATE'] : '', hold: lotHold(a['PRODUCT CODE'], a['BATCH/LOT NUMBER']) };
    }).reduce((out, x) => {
      const same = out.find(y => (y.lot || '') === (x.lot || '') && (y.awaiting || '') === (x.awaiting || ''));
      if (same) same.qty += x.qty; else out.push(x);
      return out;
    }, []);
    const allocated = lots.reduce((s, x) => s + x.qty, 0);
    // A catch-weight line (a ham ordered in kilos) needs what its weighed
    // pieces actually weighed, plus nominal for any not weighed yet — so a
    // piece a little under nominal isn't "short" (lineNeed() in orders.html).
    const cuts = data.cutsOfLine[l.ID] || [];
    const src = cuts.length ? weighSource(l, data.productByCode) : null;
    const need = src && src.catchWeight
      ? Math.max(0, linePieces(l, src).count - cuts.length) * src.perUnit + sumCutWeight(cuts)
      : ordered;
    // Fewest days left on delivery among its lots, when under the customer's
    // minimum (lifeCutoff() in js/util.js) — a warning, not a block.
    const delivery = order['DELIVERY DATE'];
    const minDays = minLifeDays(data.customerByName[order.CUSTOMER]);
    const leftDays = lots.filter(x => x.bbe && delivery).map(x => isoDaysBetween(delivery, x.bbe));
    const fewest = leftDays.length ? Math.min(...leftDays) : null;
    return {
      id: l.ID,
      product: prod,
      code: l['PRODUCT CODE'],
      name: prod ? prod['Product name'] : l['PRODUCT CODE'],
      qty: ordered, unit: l.UNIT,
      isCut, lots,
      weighed: sumCutWeight(data.cutsOfLine[l.ID]),
      short: !isCut && allocated + 0.001 < need,
      // Of what's allocated, how much is reserved on POs not received yet.
      awaiting: lots.reduce((s, x) => s + (x.awaiting ? x.qty : 0), 0),
      held: lots.some(x => x.hold),
      shortLife: fewest !== null && fewest < minDays ? { days: fewest, min: minDays } : null,
      // Set when the line was swapped for another product (orders.html → Replace).
      replaces: l.REPLACES ? (data.productByCode[l.REPLACES]?.['Product name'] || l.REPLACES) : ''
    };
  });
}

// "Only 2 days left on delivery (needs 7)" for a line's shortLife.
function shortLifeText(sl) {
  return sl.days < 0 ? 'Past its best-before on delivery' : `Only ${sl.days} day${sl.days === 1 ? '' : 's'} left on delivery (customer needs ${sl.min}) — check before it goes`;
}

// Lines across these orders that still need stock allocated.
function shortLineCount(orders) {
  return orders.reduce((n, o) => n + packLines(o).filter(l => l.short).length, 0);
}

// The shared notes above a list: lines on a lot that's on hold (a recall —
// they mustn't go out), undated orders, and lines short of stock.
function listNotesHtml(inWeek, undated) {
  const shortCount = shortLineCount(inWeek);
  const held = inWeek.flatMap(o => packLines(o).filter(l => l.held).map(l => ({ o, l })));
  return (held.length ? `
      <div class="note" style="background:var(--crit-bg); border-color:var(--crit); color:var(--crit);">
        <strong>${held.length} line(s) are allocated from a lot on hold — don’t send them.</strong> Swap the lot on each order first: ${[...new Set(held.map(x => x.o.ID))].map(id => { const o = held.find(x => x.o.ID === id).o; return `${orderLink(id)} (${escapeHtml(o.CUSTOMER)})`; }).join(', ')}. <a href="recall.html" style="color:inherit; text-decoration:underline;" class="no-print">Recalls</a>
      </div>` : '') + (undated.length ? `
      <div class="note no-print">
        <strong>${undated.length} open order(s) have no delivery date</strong> and won't show on any week: ${undated.map(o => `${orderLink(o.ID)} (${escapeHtml(o.CUSTOMER)})`).join(', ')}.
      </div>` : '') + (shortCount ? `
      <div class="note no-print">
        <strong>${shortCount} line(s) still need stock allocated</strong> — they're flagged below. Allocate them on the <a href="orders.html" style="color:inherit; text-decoration:underline;">Orders</a> page.
      </div>` : '');
}

// Sets STATUS on several orders (from data.orders) in one write and updates
// them in data. statusOf(order) gives each one's new status, or null to
// leave it.
async function setOrderStatuses(spreadsheetId, orders, statusOf) {
  const col = data.orderHeaders.indexOf('STATUS');
  if (col < 0) throw new Error('Orders has no STATUS column.');
  const changes = orders.map(o => ({ o, status: statusOf(o) })).filter(x => x.status && x.status !== x.o.STATUS);
  if (!changes.length) return 0;
  await sheetsBatchUpdateValues(spreadsheetId,
    changes.map(x => ({ range: `Orders!${colLetter(col + 1)}${x.o.rowNumber}`, values: [[x.status]] })));
  changes.forEach(x => { x.o.STATUS = x.status; });
  return changes.length;
}

// setOrderStatuses() done straight away with an Undo on the toast that puts
// each order back to the status it had. `done` re-renders the page.
async function setStatusesWithUndo(spreadsheetId, orders, statusOf, verb, done) {
  const before = new Map(orders.map(o => [o, o.STATUS || 'New']));
  const n = await setOrderStatuses(spreadsheetId, orders, statusOf);
  done();
  if (!n) return 0;
  showToast(`${n} order${n === 1 ? '' : 's'} ${verb}`, 'ok', {
    undo: async () => {
      await setOrderStatuses(spreadsheetId, orders, o => before.get(o));
      done();
      showToast('Undone');
    }
  });
  return n;
}

// After picking: Cut if every weighed piece is already in, else Picked.
function statusAfterPick(order) {
  const lines = data.lines.filter(l => l['ORDER ID'] === order.ID);
  const hasWeighed = lines.some(l => weighSource(l, data.productByCode));
  return hasWeighed && orderAllWeighed(lines, data.productByCode, l => (data.cutsOfLine[l.ID] || []).length) ? 'Cut' : 'Picked';
}
