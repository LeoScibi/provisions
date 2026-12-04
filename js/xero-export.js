// Weekly sales invoices as a Xero import CSV (Sales → Invoices → Import).
//
// Format, per Xero Central's "Import customer invoices":
// - the header row is Xero's template, column for column — Xero matches on
//   the headings, so none may be renamed or dropped;
// - one row per invoice line; rows sharing an InvoiceNumber are one invoice;
// - dates DD/MM/YYYY; Discount is a percentage without the % sign;
// - AccountCode is by customer, not product: 20003 for the Provisions shops
//   (Customers' Price list "P2P"), 20002 for everyone else — wholesale
//   customers and Selfridges. Every line is tracked to Department: Food;
// - AccountCode, TaxType and tracking must match Xero exactly (TaxType is the tax
//   rate's display name, e.g. "Zero Rated Income");
// - an unknown InventoryItemCode creates a new inventory item, so only a
//   real `Xero item code` is ever sent — and one per product: a cut portion
//   invoices as the cheese it's cut from (invoiceItemCode() in
//   js/pricing.js: the product's ProductGroups code, else the whole's own);
// - UnitAmount is the customer's price for the delivery date (unitPrice() in
//   js/pricing.js — their price list's price, else List price £),
//   and the order's discount in the Discount column on every line:
//   orderDiscount() — the higher of the customer's Discount (%) and the best
//   DiscountRules threshold (e.g. £1,000 → 5%) the invoiced subtotal reaches.
//   It's worked out on what's invoiced (weighed kilos), not what was ordered,
//   so a warning says when weighing moved the order across a threshold.
//   A line from a discounted lot (lotDiscount()) gets that lot's % stacked
//   with the order's — 20% then 5% → 24% in the Discount column — and its
//   description says so; the threshold counts lines after lot discounts;
// - an InvoiceNumber already in Xero is skipped, so the order ID is used as
//   the invoice number and exporting the same week twice is harmless;
//   Reference is the customer's own ref for the order (Orders' CUSTOMER
//   REF) when they gave one, else the order ID;
// - invoices land as drafts. UnitAmount here is ex VAT: pick "Tax exclusive"
//   when Xero asks at import.
//
// An order line that went out from several lots becomes one invoice line per
// lot, each ending with its lot and best-before (as on the delivery note):
// weighed pieces by the wheel lot each was cut from (Cuts), everything else
// by its Allocations, dated from Deliveries. Anything no lot covers yet
// (stock still on a purchase order) is one more line with no lot.
//
// An order can only be invoiced once every piece that is weighed at the bench
// (cut portions, and wholes sold by the piece but priced per kg — see
// weighSource() in js/cuts.js) has been weighed: those lines bill the actual
// kilos from Cuts, not the nominal weight.

const XERO_INVOICE_HEADERS = [
  '*ContactName', 'EmailAddress', 'POAddressLine1', 'POAddressLine2', 'POAddressLine3', 'POAddressLine4',
  'POCity', 'PORegion', 'POPostalCode', 'POCountry', '*InvoiceNumber', 'Reference', '*InvoiceDate', '*DueDate',
  'InventoryItemCode', '*Description', '*Quantity', '*UnitAmount', 'Discount', '*AccountCode', '*TaxType',
  'TrackingName1', 'TrackingOption1', 'TrackingName2', 'TrackingOption2', 'Currency', 'BrandingTheme'
];

const XERO_ACCOUNT_WHOLESALE = '20002';
const XERO_ACCOUNT_SHOPS = '20003';
const XERO_SHOP_PRICE_LIST = 'P2P';
const XERO_TRACKING = { name: 'Department', option: 'Food' };

// Xero UK's default tax rate names, keyed by how the sheet might spell them.
const XERO_TAX_TYPES = {
  'zero rated income': 'Zero Rated Income',
  'zero rated': 'Zero Rated Income',
  'zero': 'Zero Rated Income',
  '0%': 'Zero Rated Income',
  '20% (vat on income)': '20% (VAT on Income)',
  '20%': '20% (VAT on Income)',
  'standard': '20% (VAT on Income)',
  '5% (vat on income)': '5% (VAT on Income)',
  '5%': '5% (VAT on Income)',
  'reduced': '5% (VAT on Income)',
  'exempt income': 'Exempt Income',
  'exempt': 'Exempt Income',
  'no vat': 'No VAT'
};
function xeroTaxType(vat) {
  const v = (vat || '').toString().trim();
  return XERO_TAX_TYPES[v.toLowerCase()] || v;
}

const xeroNum = v => parseFloat(v) || 0;
const xeroRound = (n, dp) => Math.round(n * 10 ** dp) / 10 ** dp;

function xeroDate(iso) {
  const [y, m, d] = (iso || '').split('-');
  return y && m && d ? `${d}/${m}/${y}` : '';
}
function addDaysIso(iso, days) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Whether `order` can be invoiced, plus the invoice lines it would produce.
// Returns { order, ready, blockers: [string], warnings: [string], lines, total }.
// `ctx` is { lines, productByCode, customerByName, cutsOfLine, allocations,
// deliveryByKey } — allocations as row objects, deliveryByKey keyed
// "<product code> <lot>".
function xeroInvoiceFor(order, ctx) {
  const blockers = [], warnings = [], lines = [];
  const orderLines = ctx.lines.filter(l => l['ORDER ID'] === order.ID);
  const customer = ctx.customerByName[order.CUSTOMER];
  let orderedValue = 0; // at ordered (nominal) quantities, to spot a threshold lost or gained at weighing
  const account = customer?.['Price list'] === XERO_SHOP_PRICE_LIST ? XERO_ACCOUNT_SHOPS : XERO_ACCOUNT_WHOLESALE;

  if (!orderLines.length) blockers.push('No lines');
  if (!order['DELIVERY DATE']) blockers.push('No delivery date');
  if (!customer) warnings.push(`"${order.CUSTOMER}" isn't on the Customers tab — check the name matches the Xero contact`);

  orderLines.forEach(l => {
    const p = ctx.productByCode[l['PRODUCT CODE']];
    if (!p) { blockers.push(`Unknown product ${l['PRODUCT CODE']}`); return; }
    const name = p['Product name'] || l['PRODUCT CODE'];
    const ordered = xeroNum(l['QTY ORDERED']);
    if (ordered <= 0) return;

    const src = weighSource(l, ctx.productByCode);
    const cuts = ctx.cutsOfLine[l.ID] || [];
    const pcs = n => `${n} pc${n === 1 ? '' : 's'}`;
    // One invoice line per lot: [{ qty, lot, wheel, note }].
    let parts;
    if (src) {
      const pieces = linePieces(l, src).count;
      if (cuts.length < pieces) {
        blockers.push(`${name}: ${cuts.length} of ${pieces} piece${pieces === 1 ? '' : 's'} weighed`);
        return;
      }
      // Each weighed piece records the wheel lot it came off.
      const byLot = new Map();
      cuts.forEach(c => {
        const lot = c.obj['BATCH/LOT NUMBER'] || '';
        if (!byLot.has(lot)) byLot.set(lot, []);
        byLot.get(lot).push(c);
      });
      parts = [...byLot].map(([lot, cs]) => ({
        qty: sumCutWeight(cs), lot, wheel: cs[0].obj['WHEEL CODE'] || src.code,
        note: `${pcs(cs.length)}: ${cs.map(c => `${cutWeight(c).toFixed(3)}kg`).join(' + ')}`
      }));
    } else {
      // Priced per kg, ordered by the piece, never weighed: bill nominal
      // kilos, which is also what its allocations hold.
      const kg = p['Pricing basis'] === 'Per kg' && l.UNIT !== 'kg' ? xeroNum(p['Nominal weight (kg)']) : 0;
      if (p['Pricing basis'] === 'Per kg' && l.UNIT !== 'kg' && !kg) warnings.push(`${name}: priced per kg but has no nominal weight — billed as ${ordered} pieces`);
      const note = q => { const n = kg ? q / kg : 0; return kg && Math.abs(n - Math.round(n)) < 0.001 ? pcs(Math.round(n)) : ''; };
      let left = kg ? ordered * kg : ordered;
      parts = [];
      (ctx.allocations || []).filter(a => a['ORDER LINE ID'] === l.ID && !a['PO LINE ID'] && a['BATCH/LOT NUMBER']).forEach(a => {
        const take = xeroRound(Math.min(left, xeroNum(a['QTY ALLOCATED'])), 3);
        if (take <= 0) return;
        const same = parts.find(x => x.lot === a['BATCH/LOT NUMBER'] && x.wheel === a['PRODUCT CODE']);
        if (same) same.qty = xeroRound(same.qty + take, 3);
        else parts.push({ qty: take, lot: a['BATCH/LOT NUMBER'], wheel: a['PRODUCT CODE'] });
        left = xeroRound(left - take, 3);
      });
      // Whatever no lot covers. Still on a purchase order that hasn't come:
      // not invoiceable until it arrives or the order is cut down to what's
      // here ("Send what we have" on the order). Short: billed, with a warning.
      if (left > 0.0001) {
        if ((ctx.allocations || []).some(a => a['ORDER LINE ID'] === l.ID && a['PO LINE ID'])) {
          blockers.push(`${name}: part still waiting on a purchase order — wait for it, or send what's here from the order`);
          return;
        }
        warnings.push(`${name}: ${xeroRound(left, 3)} not allocated from any lot`);
        parts.push({ qty: left, lot: '' });
      }
      parts.forEach(x => { x.note = note(x.qty); });
    }

    const price = unitPrice(p, customer, order['DELIVERY DATE']).price;
    // Each lot's discount, and the line's average after them (for orderedValue).
    parts.forEach(x => { x.lotDisc = x.lot ? lotDiscount(x.wheel || l['PRODUCT CODE'], x.lot, order['DELIVERY DATE']) : null; });
    const partQty = parts.reduce((s, x) => s + x.qty, 0);
    const lotFactor = partQty ? parts.reduce((s, x) => s + x.qty * (1 - (x.lotDisc?.pct || 0) / 100), 0) / partQty : 1;
    orderedValue += billableQty(p, ordered, l.UNIT) * price * lotFactor;
    const itemCode = invoiceItemCode(p);
    if (!itemCode) warnings.push(`${name}: no Xero item code`);
    if (!price) warnings.push(`${name}: no price — fill it in on the draft in Xero`);
    if (!p['VAT rate']) warnings.push(`${name}: no VAT rate`);
    const replaces = l.REPLACES ? ` (replaces ${ctx.productByCode[l.REPLACES]?.['Product name'] || l.REPLACES})` : '';
    parts.forEach(x => {
      const bbe = x.lot ? xeroDate((ctx.deliveryByKey || {})[`${x.wheel} ${x.lot}`]?.['BEST BEFORE DATE']) : '';
      const lotText = x.lot ? `Lot ${x.lot}${bbe ? ` (BB ${bbe})` : ''}${x.lotDisc ? ` · ${x.lotDisc.pct}% lot discount` : ''}` : '';
      lines.push({
        itemCode,
        description: [name + replaces, x.note, lotText].filter(Boolean).join(' · '),
        qty: xeroRound(x.qty, 3),
        price: xeroRound(price, 2),
        lotPct: x.lotDisc?.pct || 0,
        account,
        tax: xeroTaxType(p['VAT rate'])
      });
    });
  });

  const subtotal = lines.reduce((s, x) => s + x.qty * x.price * (1 - x.lotPct / 100), 0); // after lot discounts
  const disc = orderDiscount(customer, order['DELIVERY DATE'], subtotal);
  lines.forEach(x => { x.discount = stackDiscounts(x.lotPct, disc.pct); });
  const atOrder = orderDiscount(customer, order['DELIVERY DATE'], orderedValue);
  if (lines.length && atOrder.pct !== disc.pct) {
    const money = n => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    warnings.push(`Ordered ${money(orderedValue)} (${atOrder.pct ? atOrder.pct + '% off' : 'no discount'}) but invoices ${money(subtotal)} after weighing, so it gets ${disc.pct ? disc.pct + '% off' : 'no discount'}`);
  }
  const total = xeroRound(lines.reduce((s, x) => s + x.qty * x.price * (1 - x.discount / 100), 0), 2);
  return { order, customer, discount: disc, ready: !blockers.length && lines.length > 0, blockers, warnings, lines, total };
}

// The CSV rows (header first) for invoices from xeroInvoiceFor().
function xeroCsvRows(invoices) {
  const rows = [XERO_INVOICE_HEADERS];
  invoices.forEach(inv => {
    const date = inv.order['DELIVERY DATE'];
    const terms = parseInt(inv.customer?.['Payment terms (days)'], 10);
    // No terms on file → leave DueDate blank and Xero applies its own default.
    const due = isNaN(terms) ? '' : xeroDate(addDaysIso(date, terms));
    inv.lines.forEach(x => {
      const r = Object.fromEntries(XERO_INVOICE_HEADERS.map(h => [h, '']));
      r['*ContactName'] = inv.order.CUSTOMER;
      r['*InvoiceNumber'] = inv.order.ID;
      r.Reference = inv.order['CUSTOMER REF'] || inv.order.ID;
      r['*InvoiceDate'] = xeroDate(date);
      r['*DueDate'] = due;
      r.InventoryItemCode = x.itemCode;
      r['*Description'] = x.description;
      r['*Quantity'] = x.qty;
      r['*UnitAmount'] = x.price.toFixed(2);
      r.Discount = x.discount ? x.discount : '';
      r['*AccountCode'] = x.account;
      r['*TaxType'] = x.tax;
      r.TrackingName1 = XERO_TRACKING.name;
      r.TrackingOption1 = XERO_TRACKING.option;
      rows.push(XERO_INVOICE_HEADERS.map(h => r[h]));
    });
  });
  return rows;
}

function downloadXeroCsv(invoices, filename) {
  const cell = v => /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const csv = xeroCsvRows(invoices).map(r => r.map(cell).join(',')).join('\r\n');
  // BOM so accents (Comté, Délice) survive — the same as Excel's "CSV UTF-8".
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
