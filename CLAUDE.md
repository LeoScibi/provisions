# Provisions London — Stock/Ops Tool

This is **provisionslondon**, a stock/products/orders tool for Provisions
UK. It is a separate project from `carisma-catering` — do not mix data
models, sheet schemas, or conventions between the two.

- **Repo:** `LeoScibi/provisions` on GitHub (migrated from
  `Plato-uk/provisionslondon`, still available as the `plato` remote). Branch
  `main` only.
- **Architecture:** static site, no server/build step. Every page talks
  directly to a single Google Sheet via the Sheets API v4, authenticated
  client-side with Google OAuth (`js/config.js`, `js/sheets.js`). The OAuth
  Client ID and Spreadsheet ID are hard-coded in `APP_CONFIG` in
  `js/config.js` — there is no per-browser config; signed-out visitors land
  on the Dashboard's full-screen sign-in card, and every other page
  redirects there without a session. OAuth scope
  is `spreadsheets` plus `drive.file` (restricted — the app only ever sees
  files it creates itself) for the Products photo upload feature
  (`js/drive.js`), plus `userinfo.email`/`userinfo.profile` (non-sensitive)
  so the signed-in user's name/email can be shown next to the "Dashboard"
  heading on `index.html` (also the logout control — see `initUserBadge()`
  in `js/config.js`, called on every page but a no-op where the badge
  markup isn't present).
- **App chrome lives in `js/shell.js`**, included on every page: it builds
  the top bar nav (pages only carry an empty `<header id="topbar">`; add a
  new page to its `NAV` list, under one of its five sections — Today, Orders,
  Stock, Buying, Reports; a section's pages show as tabs under the bar, and
  pages marked `'warehouse'` (pick & pack, cutting, weighing, picking, packing, day sheet)
  only get a tab while open, being reached from the Orders pipeline and
  Today instead), the Ctrl/⌘K search (pages, plus open an order/PO/lot by
  ID), + New order (`orders.html?new=1`), the account menu (Setup and Sign out live
  there), toasts (`showToast`), and all loading feedback — page loader,
  top-bar progress bar, and a spinner on the clicked button — driven by the
  `google-request` events that `googleFetch` fires. It also opens orders
  and POs in place: any link to `orders.html?open=ID` or
  `purchase-orders.html?open=ID` loads that page's dialog over the current
  page in an `?embed=1` iframe instead of navigating (set
  `window.onRecordDialogClosed` to refresh the page afterwards).
  `showToast(msg, 'ok', { undo })` adds an Undo button: prefer doing a
  reversible action straight away with Undo over a `confirm()` box (removing
  an allocation, line or order re-adds the deleted rows on Undo —
  `restoreRows()` in `orders.html`; status changes from lists use
  `setStatusesWithUndo()` in `js/lists-data.js`). Keep `confirm()` for what
  can't be undone (cancel a PO, apply a stock take, delete test data).
- **Every Google API call goes through `googleFetch` (`js/sheets.js`)**, never
  a bare `fetch`. It sends the freshest stored token and, when the session
  has expired (no token or a 401), waits for the Reconnect banner in
  `js/shell.js` and then resends the same request — so a save made after
  the token's hour is up completes once the user reconnects, with the page
  and any typed input untouched. New Drive/Sheets helpers must use it too.
- **Product photos and order hover cards live in `js/product-ui.js`**: use
  `productCell()`/`productThumb()` wherever a product is listed (call
  `registerProducts()` after loading Products so cut portions borrow their
  parent wheel's photo), and `attachOrderHoverCard()` for any list of
  orders or POs.
- Generic CRUD table framework in `js/crud-page.js` — every flat list page
  (Products, Suppliers, Customers) configures one `initCrudTable()` call
  instead of hand-rolling fetch/append/update/delete logic. Read the
  comment block at the top of that file before adding a new page or field
  type. Purchase Orders and Orders are both bespoke, hand-rolled JS
  (`purchase-orders.html`, `orders.html`) rather than the generic
  framework — their line-item UX (and, for Orders, per-line stock
  allocation) doesn't fit the generic single-flat-table model. Orders,
  OrderLines and Allocations have no page of their own any more: creating
  an order (the "+ Add order" wizard), viewing it, changing its STATUS,
  editing it ("Edit order" reopens the New Order form filled in — see
  below), removing lines, allocating stock to each line (FEFO lot picker,
  writes straight to Allocations), and deleting the order outright all
  happen inside one dialog on `orders.html`. Removing a line or the whole
  order cascades: it also deletes that line's/order's Allocations (and
  OrderLines, for a whole-order delete) rather than leaving them dangling —
  see `buildDeleteRowRequests()` for the row-deletion-ordering gotcha this
  relies on (delete highest row index first within a sheet, since deleting
  a row shifts every later row's index down).

- **Pick & pack on a phone** (`pick-pack.html?mode=pick|pack&day=`): one
  delivery day's orders, one order at a time, each line a big tap that ticks
  it — saved straight away in OrderLines `PICKED` / `PACKED` ("YYYY-MM-DD
  HH:MM · Name"; this phone's localStorage until Setup adds the columns).
  Pick lists only lines without a `weighSource` (cheese comes off the bench);
  "Mark picked" once all are ticked (`statusAfterPick()`). Pack lists every
  line with weights and a box stepper (BOXES); "Mark packed" needs every tick,
  a box count and no `packBlocker()`. A packed order gets "Mark dispatched"
  (and the list "Mark N packed orders dispatched"), with Undo. After Mark
  picked / packed the next order still to do opens by itself. Today's phone
  tiles and the pipeline link here; picking.html / lists.html stay the
  printed lists.

- **Never pick or pack ahead of a PO:** a line still reserved on a PO that
  hasn't arrived (`awaitingPos()` / `packLines()`'s `awaiting` in
  `js/lists-data.js`) blocks Mark picked, the Picking list's button,
  `packBlocker()` ("Waiting on PO…") and the Xero export, and the card's next
  action becomes "Waiting on PO… · due Tue", or "PO late · send short?" once
  the PO is overdue. **Send what we have** (in the order's alloc bar) first
  shows what goes (`showSendShortPreview()`), then `sendShortCore()` trims
  each line to what's on shelf lots, drops lines with nothing, releases the
  PO reservations and notes "Sent short: …" — with Undo. Changing an order's
  status past checks it hasn't passed (unweighed, short, awaiting a PO, never
  packed — `skippedChecks()`) asks first.
- **Catch weight in packing:** `packLines()` counts a catch-weight line's
  need as weighed kilos plus nominal for pieces not yet weighed, so a light
  ham isn't "short".

- **Minimum shelf life on delivery:** a lot is only allocated if it has at
  least `minLifeDays(customer)` days left on the delivery date — Customers'
  "Min shelf life on receipt (days)", else `MIN_LIFE_DAYS` (7) in
  `js/util.js`; use `lifeCutoff(date, customer)` wherever lots are chosen
  (autoAllocate, lot pickers, test-data). Slips and pick-pack flag lots under it.

- **Catch weight:** Products' "Catch weight" = Yes on a Per kg product with a
  Nominal weight (hams) makes each piece weighed on the cutting screen like a
  whole wheel (`isCatchWeight()` / `weighSource()` in `js/cuts.js`), billed at
  the actual kilos. On the cutting screen an unusual weight is only saved via
  the warning's own "Yes, X kg is right" button — Enter never confirms it.

- **Pipeline cards carry their next action** (`nextAction()` in
  `orders.html`): Allocate (done on the card, as "Allocate all"), or "Fix
  short lines" when nothing more can be taken (`canAllocateAll()` asks
  `autoAllocate()` itself, so a scrap smaller than a whole piece doesn't count); Pick / Weigh / Pack link to
  that order on `pick-pack.html` or the cutting screen; Dispatch is done on
  the card with Undo. Cards flag a late order ("Late · was due …") and a late
  PO it waits on, and the board opens on a late day from the last 7 days.
  **Replace** offers similar products first (`similarity()`: same product,
  then same category and maker/supplier) and caps the quantity at free stock.
  The New column's head carries bulk buttons (`bulkCandidates()`): **Allocate
  all N** (`boardAllocateAll()`, one shared FEFO pool, one write) and **Send N
  short** (`boardSendShortAll()`, a confirm listing each order, one Undo for
  all) for orders stuck short or late on a PO.

- **New Order helpers:** recent-customer chips and "Repeat last order"
  (`repeatLastOrder()`, lots re-planned); the default week follows the
  customer's usual day (`defaultDeliveryWeek()`: this week while that day is
  2+ days off, or tomorrow before noon) until a week is clicked. After placing,
  the board jumps to the order's day and highlights its card. A customer who
  already has an undispatched order that day gets a warning
  (`sameDayOrder()`) with "Add to ORD… instead" (`addDraftToOrder()`: opens
  that order in Edit order with the draft merged in); placing a second one
  anyway asks first.

- **Warehouse lists share `js/lists-data.js`:** `pick-pack.html`, `cutting-list.html`,
  `picking.html`, `lists.html` (Packing) and `day-sheet.html` all load through
  `loadListsData()` into the global `data`, and use its week/day picker
  (`initWeekPicker`, `weekOrders`, `dayFilter`) and per-order helpers
  (`packLines`, `packingGroups`, `packingOrder`). Without `?day=` they open
  on the current run (`currentRunDay()`: first day from today with orders
  still to send), with "Whole week" one tap away; `cutting.html` does the same. Packing order everywhere is
  Out of London, then London by delivery date and DROP ORDER, then no zone;
  drop numbers count within one delivery date's run.

- **Today's alerts and Tidy up:** Today's alerts are grouped by who acts on
  them — Warehouse, Buying, Manager — with an All / group switch remembered
  per device (a phone on the warehouse buttons starts on Warehouse). Old
  records don't get a chip each: `oldRecords()` in `js/cleanup.js` (orders
  undispatched over 7 days after delivery, lots past best-before with free
  stock, POs over 14 days overdue, stock takes open over 14 days) is one
  "Tidy up" alert linking `cleanup.html`, which closes them in bulk: Mark
  dispatched, Write off (an `ADJUSTMENT` Allocations row for what's left),
  Cancel (`cancelPurchaseOrder()`), Abandon (StockTakes STATUS `Abandoned`).
  `shelfLots()` there is the free stock per lot both pages use. Today's run
  is today's or the next one ahead (`pickRuns()`); open days from the last 7
  days are `late` and show as a "Late · Thu 31 Dec · N orders still to send"
  banner above it (`lateRunsHtml()`). Its Invoice step lists
  dispatched orders not yet exported: `markXeroExported()` /
  `xeroExportedMap()` in `js/util.js` remember exports **in this computer's
  localStorage**, and the export dialog unticks them (`lists.html?xero=1`
  opens it). The export also carries the week before's dispatched orders not
  yet exported ("+ N from the week before").

- **Installable:** `manifest.webmanifest` plus the `img/icon-*.png` icons, linked
  from every page's head (add those three lines to any new page). There's no
  service worker, so the installed app still needs signal to open a page.

## Sheet schema (see `setup.html`'s `REQUIRED_TABS` for the source of truth)
- **Products** — item master, one row per SKU keyed by `Product code`
  (natural key, not an auto-id). Mirrors the Xero-linked schema: cost/landed
  cost, cut-to-order fields, Xero item/account codes.
- **ProductGroups** — one row per *product* (a card on `products.html`),
  the thing a photo, spec sheet, training notes and its one `Xero item code`
  belong to; the **Products** tab is really its SKUs. A SKU belongs to a
  product via Products.`Group ID` (e.g. a whole wheel plus its portions).
  **One invoice SKU per product:** every SKU of a product invoices in Xero as
  the product's `Xero item code` (else the whole it's cut from's own code) —
  `invoiceItemCode()` in `js/pricing.js` — so cut cheese bills as the base
  cheese by weight. Channels (wholesale, the shops, Selfridges) share those
  SKUs and differ only by price list. `Shop SKU` / `Selfridges SKU` are no
  longer used (kept as columns, hidden in the form). Different sizes (210g /
  3kg) are separate products. A product's
  photo wins over its SKUs' own everywhere (`productPhoto()` in
  `js/product-ui.js`). "Group SKUs into products" on the Products page is the
  re-runnable grouping. Was the cheese-only "Cheeses" tab / `Cheese ID`
  column; Setup renames those in place (`TAB_RENAMES` / `HEADER_RENAMES`).
  `Origin`, `Maker`, `Tasting note`, `Story`, `Badges` (comma-separated),
  `New` and `Section` are the wholesale portfolio's wording for the product;
  Products.`Size` and `List price £` are what it prints per SKU. `List price £`
  is the printed price and the Standard price everywhere (`js/pricing.js`);
  without it the price is worked out from `GP at list`.
  The "Snippet" button on a product's SKUs tab (`js/snippet.js`) shows those
  fields as one card in the portfolio's design, to save as a PNG or print; its
  NEW ribbon is switched on there and stored in `New`.
- **Suppliers**, **Customers**, **TransportCompanies** — reference lists.
  Customers.`Price list` (`PRICE_LISTS` in `js/pricing.js`: Standard / P2P /
  Selfridges; blank = Standard) picks which prices a customer pays.
- **Prices** (`prices.html`, "Edit prices" on a product) — selling prices by
  price list: one row per product (`GROUP ID`) + `PRICE LIST`, with optional
  `VALID FROM`/`VALID TO`. No per-customer prices: a customer's own deal is
  their basket-wide `Discount (%)`, and discounts on stock go on single lots.
  (`CUSTOMER` is a retired column, hidden and ignored.) **Every selling price
  goes through `unitPrice(p, customer, date)` in `js/pricing.js`** (Orders'
  live total, Reports, the Xero export): price-list row →
  `List price £` → landed cost ÷ (1 − GP at list), per kg or per piece, before
  the customer's Discount (%). A portion is priced as its whole. Pages call
  `registerPricing({ products, groups, prices, discountRules, lotDiscounts })`
  after `loadPrices()` / `loadDiscountRules()` / `loadLotDiscounts()`.
- **DiscountRules** (the "Order discounts" table on `prices.html`) — "spend £X,
  get Y% off the whole order" (e.g. £1,000 → 5%), optionally limited to some
  `PRICE LISTS` (comma-separated) and dates. `orderDiscount(customer, date,
  subtotal)` gives the **higher** of the customer's Discount (%) and the best
  rule the ex-VAT subtotal (at `unitPrice()`) reaches — never both — plus the
  next rule in reach for New Order's upsell bar. It's always recalculated on
  what's invoiced: the Xero export decides it on the weighed kilos and warns
  when weighing moved an order across a threshold.
- **LotDiscounts** — a % off one lot (product code + lot, like LotHolds; for
  cut cheese the wheel's code, so portions cut from it share it). Set and
  ended from the Offer column of a product's Stock tab (`js/stock-lots.js`). `lotDiscount(code,
  lot, date)` in `js/pricing.js`: covers orders delivered from the day it was
  made until `ENDED AT`; never other lots or later deliveries. It **stacks**:
  lot % first, then the order/customer % (`stackDiscounts()`: 20 then 5 →
  24, the one Discount % Xero gets on that lot's invoice line). The
  order-discount threshold counts lines after lot discounts. New Order shows
  "−20%" on lots, chips and product cards (`lotOffTag()`), an **On offer**
  chip filters the product search to products with a discounted lot free for
  the delivery date (`offerPct()`), and the total values each draft line by
  the share of its picks on discounted lots (`draftValue()`).
- **PurchaseOrders** / **PurchaseOrderLines** — an order placed with one
  supplier (lines restricted to that supplier's products), with an expected
  delivery date range. Status: Ordered → Delivered/Cancelled — delivery is
  one-time, not partial. "Mark as delivered" (the dialog in
  `purchase-orders.html`, or `receiving.html` on a phone) is the only normal
  path onto the Deliveries tab: it appends the resulting rows there and fills
  in each line's received qty/lot/best-before. Both call
  `receivePurchaseOrder()` in `js/receive.js` (both then offer a new PO for
  whatever didn't arrive: `receiveShortfalls()` → `reorderHref()`, opening
  `purchase-orders.html?reorder=SUPPLIER&from=PO&lines=CODE:QTY:UNIT,…&note=`), one all-or-nothing
  `spreadsheets.batchUpdate` that re-reads the PO first and writes nothing if
  it's no longer Ordered. `receiving.html` keeps typed entries in localStorage
  until the confirm succeeds, because signal in the fridge can't be relied on.
  An odd quantity is only kept via the warning's "Yes, X came" button, and the
  done screen offers to allocate orders still short of what just came in.
  Purchase Orders' **To order** panel (`shortfalls()`, `#toorder`; Today's
  "short of stock" alert links it) lists what undispatched orders are short
  of plus products under their Reorder threshold, by default supplier, each
  with "Start PO".
- **Stock on hand** is never stored: it's each Deliveries batch's received
  qty minus its Allocations. `computeStockByProduct()` in `js/stock-calc.js`
  is the shared version (Products' cards use it); `computeStockPosition()`
  next to it splits that into in stock / allocated (to orders not yet
  dispatched) / free, plus what's arriving on open POs, for the order and
  PO product pickers; index.html, purchase-orders.html and orders.html still
  carry their own copies of the same maths. **Products is the stock page**
  (there's no separate Stock page; `stock.html` only redirects): each
  product's record opens on a **Stock** tab (a SKU's record has one too) —
  `js/stock-lots.js`: its lots (`computeBatches()`, a portion's stock being
  its wheel's lots), lot holds, put a lot on offer / end it, and **Adjust
  stock** (add = a Deliveries row with no supplier, remove = an `ADJUSTMENT`
  Allocations row; only on SKUs not cut from anything). Products' stat tiles
  filter by low / short-dated (≤21 days, as Today) / on offer, and
  `products.html?filter=short|dated|offer` opens filtered (Today's alerts).
  `initCrudTable`'s `detailSection` takes an array for several extra tabs.
- **SupplierProducts** — which suppliers sell which products (one row per
  supplier + product, with that supplier's own product code and cost), so a
  product can come from several suppliers. A product's `Default supplier`
  always counts as one of its suppliers even without a row here — use
  `productsForSupplier()` in `js/supplier-products.js` rather than filtering
  on `Default supplier`. Edited from a supplier's record (its Products tab,
  via `initCrudTable`'s `detailSection`); purchase orders offer everything a
  supplier is linked to.
- **Deliveries** — goods-in, linked to Products by `PRODUCT CODE` and
  tracked by batch/lot number + best-before date. `PO ID` traces a row back
  to the purchase order it was received against, when there is one.
- **Ordering cut cheese:** in the order product picker a whole and the
  portions "Cut from" it are one row (`cutFamilies()` in `orders.html`),
  stepped in the smallest piece; on save the count is split into real cuts,
  largest first (3 × 1/16 → ⅛ + 1/16, 16 × 1/16 → the whole), each its own
  OrderLines row in pieces (`expandDraftLines()`).
- **Editing an order:** the order view has no product picker; "Edit order"
  reopens it in the New Order form (`renderNewOrderForm(order)`), its lines
  as draft lines via `draftFromOrder()` (cut portions folded back into one
  family line, allocations as picked lots). While editing, the order's own
  allocations are left out of the stock pool (`poolAllocations()`). Saving
  (`handleSaveEditSubmit()`) keeps every line whose quantity and lots are
  unchanged (`draftSig()`) with its rows, allocations and weighed Cuts, and
  replaces the rest, all in one `spreadsheets.batchUpdate`.
- **Orders** / **OrderLines** / **Allocations** — order header (including
  `PLACED BY` and the customer's own `CUSTOMER REF`, both appended to Orders'
  headers), order lines, and stock
  allocated to each line. Stock is allocated when an order is placed (and when lines
  are added): `autoAllocate()` in `orders.html` takes each non-cut line FEFO
  from free stock, skipping lots past their best-before on the delivery
  date, and the order goes straight to Allocated when nothing is short — so
  free stock always reflects every undispatched order. Whatever the shelf
  can't cover is **reserved on open POs** due before the delivery date: an
  Allocations row with `PO LINE ID` set and no lot ("Reserved · PO295" on the
  line, "Awaiting PO295" on slips). Reservations count as allocated but not as
  shelf stock (`computeStockPosition` shows only unreserved incoming). At
  goods-in `planReservations()` in `js/receive.js` turns them into
  real lot allocations, first placed first served; what a short delivery or a
  cancelled PO can't cover is released and the order drops back to New. New Order picks a
  delivery *week*; the date saved is the customer's usual day in it
  (Customers' Delivery day, else Wed out of London / Thu London), and picking
  another day adds "Requested delivery: …" to the notes. Its button row shows a
  live total ex VAT (`renderOrderTotal()`): each line at `unitPrice()` for the
  customer and delivery date, less `orderDiscount()`, with a bar filling
  towards the next order-discount threshold ("£181 more for 5% off"). Clicking a product in search (or its **+**, or −/+ on its order line)
  changes the quantity by one piece/case without a pop-up (`bumpDraft()`); each
  line shows where its stock comes from as chips — green *In stock* (a lot),
  blue *Arriving* (a PO reservation), red *Short* — as does the order view's
  "Where it comes from" column. A product's **Lots** button, or clicking a line,
  opens the lot pop-up (`openLotPicker()`): quantity first, then two tiles (in
  stock now / arriving before the delivery date) and the FEFO plan in words; the
  lot tables (`lotTablesHtml()`, shared with the order view's Allocate pop-up)
  are folded under "Choose lots yourself". Lots chosen there mark the line
  `custom` and are kept when its quantity changes (an edited order's lines start
  as `custom: 'order'`). The choice stays on the draft line (`picks`)
  until `autoAllocate()` writes it at placing; POs due too late show but can't be
  reserved, and a new delivery date re-picks lots that no longer fit.
  **Fixed-weight products** (Per kg with a Nominal weight, not by the case, not
  cut from anything — Coppa 2.5kg, Nduja 400g; `productOrderMeta().fixed`) are
  ordered in whole pieces: the line stays in kilos, always a multiple of the
  weight, and every lot/PO take is in whole pieces (`fixedPiece()`;
  `autoAllocate()` never splits one across lots unless an old line isn't a
  multiple). A whole wheel
  ordered by the piece draws its nominal kilos (`stockSource(code, lineUnit)`). In the order dialog each line shows its free stock;
  **Allocate** opens a pop-up of lots (FEFO-prefilled), **Allocate all**
  fills every line FEFO from a shared pool, and **Replace** swaps a line's
  product: the line keeps its original code in OrderLines.`REPLACES` (shown as
  "replaces …" on packing slips and delivery notes), its old allocations are
  released and the new product is allocated FEFO. A cut-to-order line (a portion "Cut
  from" a whole) is allocated from its **whole wheel, in kilos**
  (`stockSource()` in `orders.html`: pieces × the portion's nominal kg), each
  piece from one wheel lot where possible — so pending cheese orders reduce
  the wheel's free stock, and the cutting list shows the wheel lot to cut
  from. Replacements are never cut products, so the cutting list doesn't
  change. All three are managed entirely from
  `orders.html`'s order-view dialog — see the bullet above.
- **Cuts** / **Waste** — what actually came off the wheel (`cutting.html`, a
  phone-first screen; helpers in `js/cuts.js`). Tracked by lot, not by
  individual wheel. Cuts is one row per piece weighed, including whole wheels
  sold by the piece; Waste is one row per loss with a reason. Stock maths is
  unchanged: weighing rewrites the line's Allocations from nominal to actual
  kilos (`planAllocationChange()`), and waste adds an `ADJUSTMENT` Allocations
  row. Each save is one all-or-nothing `spreadsheets.batchUpdate`. `lineNeed()`
  in `orders.html` counts weighed pieces at their actual weight, so a cut
  under nominal isn't "short". An order moves to Cut when its last piece is
  weighed — from Picked, or from Allocated only when it has nothing to pick
  (`orderNeedsPick()` / `orderAllWeighed()` in `js/cuts.js`); undoing a piece
  goes back to Picked (or Allocated). The Picking list's "Mark N order(s)
  picked" sets Picked, or Cut when the cheese is already weighed
  (`statusAfterPick()`); the Packing page's slips mark Packed (not while
  short or unweighed) and Dispatched (`setOrderStatuses()` in
  `js/lists-data.js`). A Dispatched order is read-only in the order dialog
  until its status is moved back. Removing a line or order also deletes its Cuts.
  `trace.html?lot=…` (linked from a product's Stock tab) shows a lot's
  delivery, customers, piece weights and waste.
- **Recalls / lot holds** (`recall.html`, `js/lot-holds.js`): find lots by
  product (a portion or SKU widens to its wheel, portions and Group ID
  siblings, since cut stock sits on the wheel's lots), supplier, lot numbers
  (matched ignoring case, spaces, dashes), best-before or received dates; see
  who had them (dispatched orders — the contact list, CSV, draft emails), the
  undispatched orders still carrying them, and what's on the shelf.
  **LotHolds** — one row per product + lot held; active while `RELEASED AT`
  is blank. `loadLotHolds()` then `lotHold(code, lot)`: `computeAvailableBatches()`
  in `orders.html` skips held lots (so autoAllocate, Allocate and the lot
  pickers never offer them), `computeStockPosition()` reports them as `held`
  and leaves them out of `free`, `packLines()` marks lots `hold` / lines `held`
  and `listNotesHtml()` warns on the warehouse lists, Today shows alerts.
  Orders already on a held lot aren't changed automatically — the line says
  so and is swapped via Lots / Replace. **Recalls** — one per recall or mock
  drill (`TYPE` Real/Mock), scope in `LOTS` ("CODE|LOT" per line),
  `OPENED`/`CLOSED` timed for the drill report; **RecallContacts** — each
  customer marked as told. Closing a recall doesn't release its holds.
  Timestamps there are local "YYYY-MM-DD HH:MM" (`localStamp()`).
- **Xero export** (`js/xero-export.js`, the "Export to Xero" button on
  `lists.html`, the Packing page): the week's orders, by delivery date, as a Xero sales-invoice
  import CSV — Xero's template headers exactly, one row per line, DD/MM/YYYY,
  ex-VAT `UnitAmount`, the order's `orderDiscount()` % on every line, VAT rate mapped to
  Xero's tax-rate names (`xeroTaxType()`). Account code is by customer:
  20003 for the shops (Customers' Price list "P2P"), 20002 for wholesale
  and Selfridges; every line is tracked Department: Food. An order is only exportable once
  every piece `weighSource()` says gets weighed has a Cuts row; those lines
  bill the actual kilos. A line from several lots becomes one invoice line
  per lot, its description ending with that lot and best-before.
  `InventoryItemCode` is `invoiceItemCode()` (one per product) and the price is
  `unitPrice()` for the customer on the delivery date (`js/pricing.js`). Reference = the order's `CUSTOMER REF` (the customer's PO number,
  typed in New / Edit order), else the order ID. InvoiceNumber = order ID, so Xero skips an order already imported;
  nothing is written back to the sheet. TEST orders are left out.
- **Floor checklists** (`checklists.html`, `js/checklists.js`): Opening,
  Closing, Cleaning, Goods In, Goods Out — the paper HACCP forms
  (`CHECKLIST_DEFAULTS`, loaded with one button when ChecklistItems is empty).
  **Staff** (NAME, EMAIL, ROLE Floor/Manager) and **ChecklistItems** (TYPE
  tick / temp / number / text / choice; temps over `MAX °C` are flagged and
  need a note, as does a tick marked not done; `DAYS` limits an item to some
  weekdays — the cleaning schedule) are edited on `checklist-setup.html`.
  **ChecklistRuns** is one row per filled-in list — one per day, or per PO for
  Goods In (`REF`) — with `ANSWERS` as JSON including each item's wording, so
  editing items never rewrites a record. Floor staff share the phone and pick
  their name (remembered); a draft stays in localStorage until submitted.
  Submitted → Approved / Sent back (with `MANAGER NOTE`; resubmitting updates
  the same row). Only a **Manager** approves: the signed-in Google email
  matching a Staff row (`checklistManager()`). Approving saves the PDF first
  (`saveChecklistPdf()`: HTML uploaded as a Google Doc, exported as PDF, Doc
  deleted — drive.file only), into a "Provisions Checklists" folder in that
  manager's own Drive, then writes `PDF URL`. The approve button only shows
  when the phone's chosen name is that manager (or none is chosen). Delivery
  partner suggests TransportCompanies; Goods In / Out prefill the haulier and
  the lot/batch tick from the PO and delivery notes. Goods In is offered from
  receiving.html's done screen; Today shows checklists to approve, sent back,
  and daily lists not done (`checklistTodaySummary()`).
- **StockTakes** / **StockTakeLines** — a physical count session
  (`stock-take.html`). Starting one snapshots every Active product's
  computed on-hand qty into StockTakeLines (`SYSTEM QTY`) with a blank
  `COUNTED QTY` — blank vs filled (not a status flag) is what "next
  uncounted item" walks through, so a genuine zero count must be saved as
  `"0"`, never left blank. `SYSTEM QTY` is physical stock (`computeStockPosition`'s
  `inStock`: allocated-but-undispatched stock is still on the shelf) and is
  re-written when each line is counted, so "Apply corrections" adjusts by the
  count against stock at that moment — movements since are kept. A take
  covers one Storage area, the 25 products counted longest ago (by
  StockTakeLines `COUNTED AT`), or everything — its scope goes in NOTES — and
  can be abandoned (STATUS `Abandoned`, no stock changed).
- **Best-before at goods in is prefilled** from each product's usual shelf
  life: the median days from DATE RECEIVED to BEST BEFORE over its past
  supplier deliveries (`registerShelfLives()` / `suggestedBbe()` in
  `js/receive.js`), flagged on `receiving.html` until someone touches it.

**Important convention:** when adding a column to an existing tab, always
append it to the END of that tab's `headers` array in `setup.html` — never
insert in the middle. Setup only ever rewrites row 1 if the stored header is
shorter than required; inserting a column midway silently relabels an
existing column and misaligns every row's data under the new header.

## Pages
```
index.html          Today: sign-in, then the next delivery run step by step
                    (allocate, pick, weigh, pack, dispatch, invoice), the run
                    after it, goods in, an alerts strip; big warehouse buttons
                    on a phone
setup.html            Auto-creates required tabs + headers — run first on a new sheet
products.html           Products (one card each: stock & lots, offers, SKUs, Xero
                        code, prices) / SKUs views — also the stock page
prices.html             Special prices by price list or customer; order discounts
suppliers.html            Supplier list
customers.html              Customer list
transport.html               Hauliers bringing goods in, with contacts
purchase-orders.html           Place/receive supplier orders
stock-take.html                    Physical count vs. system quantity
receiving.html                       Check a delivery in, line by line (phone-first)
orders.html                          Pipeline board (a column per status, one delivery
                                     day, each stage's lists as buttons) / All orders;
                                     place orders, allocate stock (?day=, ?new=1)
day-sheet.html                       One delivery day on A4: 3 x 4 grid of customer
                                     cards (12 a page), each listing what they ordered
pick-pack.html                       Pick, then pack, one order at a time on a phone:
                                     tick each line, box count, mark picked / packed
cutting-list.html                    Week's cut-to-order portions, wheel by wheel
cutting.html                         Weigh each cut piece, record waste (phone-first)
picking.html                         Week's whole items product by product / lot by
                                     lot, with who each is for (by Storage)
checklists.html                      Floor checklists on the phone: fill in, submit,
                                     manager approves (PDF to Drive) or sends back
checklist-setup.html                 Staff (who, managers' emails) and checklist items
trace.html                           One lot: delivery, customers, weights, waste
recall.html                          Recalls: find affected lots, hold them, contact
                                     list, mock-drill timing and printable report
cleanup.html                         Tidy up: close old orders, write off out-of-date
                                     lots, cancel long-overdue POs, abandon old stock takes
lists.html                             Packing: slips (each day's truck order, box
                                       counts), delivery notes, box labels,
                                       weekly Xero invoice export
reports.html                             Sales / purchases for any period against another:
                                         drill customer → product → deliveries (or the
                                         reverse), best / worst / rising / falling / not
                                         sold, CSV (computed, nothing stored)
test-data.html                           Generates / removes 6 months of TEST-tagged
                                         orders, POs, deliveries and allocations
```

Test data: every row `test-data.html` writes carries `TEST` in its tab's
NOTES (PurchaseOrderLines, which has none, via its TEST purchase order), so
"Remove test data" deletes exactly those rows. Don't add NOTES = TEST to
real data. Its "Next week's orders" section (`planNextWeek()`) swaps the
undispatched TEST orders for next week's, re-ordered from each customer's
last 8 weeks and allocated as `autoAllocate()` does (shelf FEFO, then PO
reservations), leaving test stock and dispatched history alone; it moves
overdue open TEST POs to early next week and places TEST POs for most
shortfalls. Re-runnable.

## Working here
- Always confirm you're in `~/provisionslondon` (not a Downloads copy or
  the loose `provisions-*.html` prototype files in `~/Downloads`) and on a
  clean, up-to-date `main` before editing.
- Setup is safe to re-run: it only writes a tab's header row if that tab's
  stored header is shorter than required — never overwrites existing data.
