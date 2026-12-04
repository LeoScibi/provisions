// Old records that pile up when nobody closes them: orders from past delivery
// days never marked dispatched, lots past their best-before still counted on
// the shelf, purchase orders long overdue, and stock takes left open. Today
// (index.html) counts them into one "Tidy up" alert instead of a chip each;
// cleanup.html lists them and closes them in bulk. Needs loadListsData()'s
// `data` (js/lists-data.js).

// Days late before something counts as old rather than this week's work.
const OLD_ORDER_DAYS = 7;
const OLD_PO_DAYS = 14;
const OLD_TAKE_DAYS = 14;

function cleanupDaysAgo(iso) {
  if (!iso) return 0;
  const t = new Date(String(iso).slice(0, 10) + 'T00:00:00'), now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.round((now - t) / 86400000);
}

// Every lot with stock left that no order has taken: received minus every
// allocation against it (orders, waste, adjustments; PO reservations aren't
// on a lot). The earliest best-before of its delivery rows counts.
function shelfLots() {
  const lots = {};
  data.deliveries.forEach(d => {
    const k = `${d['PRODUCT CODE']} ${d['BATCH/LOT NUMBER']}`;
    if (!lots[k]) lots[k] = { code: d['PRODUCT CODE'], lot: d['BATCH/LOT NUMBER'], bbe: d['BEST BEFORE DATE'], unit: d.UNIT || '', left: 0 };
    lots[k].left += parseFloat(d['QTY RECEIVED']) || 0;
    if (d['BEST BEFORE DATE'] && (!lots[k].bbe || d['BEST BEFORE DATE'] < lots[k].bbe)) lots[k].bbe = d['BEST BEFORE DATE'];
  });
  data.allocs.forEach(a => {
    const k = `${a['PRODUCT CODE']} ${a['BATCH/LOT NUMBER']}`;
    if (lots[k] && !a['PO LINE ID']) lots[k].left -= parseFloat(a['QTY ALLOCATED']) || 0;
  });
  return Object.values(lots).filter(l => l.left > 0.0001).map(l => ({ ...l, left: Math.round(l.left * 1000) / 1000 }));
}

// stockTakes: StockTakes rows as objects (optional — Today doesn't read it
// unless asked). Returns the four lists, oldest first.
function oldRecords(stockTakes = []) {
  const due = po => po['EXPECTED END DATE'] || po['EXPECTED START DATE'] || '';
  return {
    orders: data.orders
      .filter(o => (o.STATUS || 'New') !== 'Dispatched' && cleanupDaysAgo(o['DELIVERY DATE']) > OLD_ORDER_DAYS)
      .sort((a, b) => a['DELIVERY DATE'].localeCompare(b['DELIVERY DATE'])),
    lots: shelfLots()
      .filter(l => l.bbe && cleanupDaysAgo(l.bbe) > 0)
      .sort((a, b) => a.bbe.localeCompare(b.bbe)),
    pos: data.purchaseOrders
      .filter(po => (po.STATUS || 'Ordered') === 'Ordered' && due(po) && cleanupDaysAgo(due(po)) > OLD_PO_DAYS)
      .sort((a, b) => due(a).localeCompare(due(b))),
    takes: stockTakes
      .filter(t => t.STATUS === 'In Progress' && cleanupDaysAgo(t['DATE STARTED']) > OLD_TAKE_DAYS)
  };
}

function oldRecordCount(r) {
  return r.orders.length + r.lots.length + r.pos.length + r.takes.length;
}
