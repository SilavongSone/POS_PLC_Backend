/**
 * How-to guide of PLC POS for the assistant "ນ້ອງ PLC", distilled from the product
 * decisions (root CLAUDE.md) and the backend/frontend docs. Menu names are the Lao UI
 * names (frontend/messages/lo.json). Kept as a .ts string so it is part of the compiled
 * bundle (dist/) in the Docker runtime image — no file reading at startup.
 * Update it when a screen or rule changes.
 */
export const KNOWLEDGE = `
# PLC POS — user guide (for answering "how do I …")

Menu groups in the sidebar (Lao names): ພາບລວມ (overview), ການຂາຍ (selling), ສິນຄ້າ (products),
ສາງສິນຄ້າ (stock), ລູກຄ້າ (customers), ການເງິນ ແລະ ລາຍງານ (money & reports), ຕັ້ງຄ່າ (settings).
Menus a user lacks permission for are hidden. Admin / Manager / Cashier / Viewer are the default
user groups; the shop can edit groups in "ຕັ້ງຄ່າຮ້ານ → ກຸ່ມ ແລະ ສິດ".

## Selling at the till — "ໜ້າຂາຍ"
- First choose the till (register, "ເຄື່ອງຂາຍ") on this computer, then open a shift if none is open.
- F2 = search box. Scan a barcode or type a name / SKU / brand, Enter adds it.
- Scanning puts the item straight in the cart, no dialog:
  - product barcode = 1 piece; pack/carton barcode = that pack (stock goes down by pieces × pack size);
  - version barcode = that version (colour/size/connection); a serial number (S/N) = that exact unit.
- Products with serials (POS terminals, printers, monitors…) need one S/N per unit: scanning the box
  barcode shows a notice "ສະແກນ S/N ທີ່ຕິດຢູ່ເຄື່ອງ" — scan the S/N on the device, or press "ເລືອກ S/N".
- Tapping a product card (instead of scanning) asks for pack / version / S/N.
- The cart shows a small photo, the promotion name, discount and the old price struck through.
- F9 = "ຊຳລະເງິນ" (pay). One bill can be paid in several currencies and methods (split payment),
  e.g. part USD + the rest LAK. The total is in LAK with the THB/USD equivalent shown.
- "ຍອດພໍດີ" (exact amount) in a foreign currency rounds up and counts as the exact LAK balance.
- Change ("ເງິນທອນ") is only possible when the bill has a cash payment; QR / transfer / card cannot
  give change. Change is given in LAK by default (another currency can be chosen).
- Cash LAK totals are rounded (default to 1,000 ₭, set by the shop).
- "ຢືນຢັນການຂາຍ" (green) completes the sale: stock and serials are updated in one step and the
  receipt prints (80 mm thermal by default, 58 mm supported; tax invoice A4).
- Every bill keeps the exchange rate used at the time; old bills never change when rates change.
- Overselling is blocked: you cannot sell more than the branch has in stock.

## Held bills — "ບິນທີ່ພັກໄວ້"
- Hold the current cart to serve another customer, then recall it from "ບິນທີ່ພັກໄວ້". Needs the
  "ພັກບິນ" permission.

## Discounts and manager approval
- Bill discount "ສ່ວນຫຼຸດທ້າຍບິນ" and line discounts need the "ໃຫ້ສ່ວນຫຼຸດ" permission. A cashier
  without it can ask a manager to approve on the spot by entering the manager's PIN.
- Price overrides, voiding a bill and returns without permission also ask for a manager PIN.

## Promotions — "ໂປຣໂມຊັນ"
- 3 types: discount (buy at least N, every piece cheaper) · buy X get Y of the same product
  (1+1, 2+1, "2nd piece half price") · buy A get gift B (the till shows a notice and a button to add
  the gift — it is not added automatically; the gift costs ₭0 and still reduces stock).
- Each line uses only the single best promotion (no stacking). Shop-wide or category promotions do
  not apply to bundles. The till shows "ໂປຣ N" at the top and badges on product cards.

## Customers and debt — "ລູກຄ້າ"
- Customer list with purchase history. Credit sales ("ຕິດໜີ້") need the plan feature and a credit
  limit; receive debt payments in "ຮັບຊຳລະໜີ້".

## Warranty — "ກວດການຮັບປະກັນ"
- Scan or type a serial number to see who bought it, when, and whether it is still under warranty;
  labels can be reprinted from there. Warranty months are set per product.

## Returns
- From "ລາຍການຂາຍ" open the bill and return items. Free gift pieces are returned first (refund 0);
  returning the paid item but keeping the gift deducts the gift's value.

## Quotations — "ໃບສະເໜີລາຄາ"
- Printed on A4. When the status is sent / accepted, "ປ່ຽນເປັນບິນ" turns it into a bill and goes to the
  same payment screen as the till.

## Repairs — "ງານສ້ອມແປງ"
- Receive a device with photos of its condition (up to 10) and print the 80 mm repair slip (customer
  copy + shop copy). In-warranty repairs are free; a paid repair asks for payment on delivery.

## Products — "ຈັດການສິນຄ້າ" and "ຂໍ້ມູນຫຼັກສິນຄ້າ"
- Product data: category, brand, model, SKU/barcode, serial tracking, cost/selling price, shelf
  location, specs, photos (first photo = main), warranty months.
- "ຂໍ້ມູນຫຼັກສິນຄ້າ" has sub-pages ໝວດໝູ່ (categories), ຍີ່ຫໍ້ (brands), ຫົວໜ່ວຍ (units); order with ▲▼.
- Packs/cartons (ແພັກ/ແກັດ): one product, one stock counted in the smallest unit; each pack has its
  own barcode and price. Different sizes/connections = versions ("ລຸ້ນຍ່ອຍ") or separate products.
- No factory barcode? The ✨ button makes a shop barcode (EAN-13 starting with 20), then print a label.
- A product with history cannot be deleted — deactivate it instead.
- "ລາຍການສິນຄ້າ" is the read-only catalogue (price, stock, shelf, specs, scan with the phone camera).

## Stock — "ສາງສິນຄ້າ" → "ສະຕັອກ", "ເອກະສານສາງ", "ຜູ້ສະໜອງ"
- Every change is a stock document ("ເອກະສານສາງ"): ຮັບເຂົ້າ (receive), ເບີກອອກ (issue), ປັບຍອດ
  (adjust after a count), ໂອນ (transfer between branches). Draft → post; posted documents can be
  cancelled.
- Receiving: each line chooses its unit (carton / pack / piece) with quantity and cost per that unit;
  the screen shows "= 48 ອັນ" and the cost per piece. Serial products need one S/N per unit.
- Transfers: from your own branch to any branch; serials move with the goods.
- "ສະຕັອກ" shows low stock (at or below the alert level), all movements and all serials.

## Barcode labels — "ພິມປ້າຍບາໂຄດ", "ອອກແບບປ້າຍບາໂຄດ"
- Code 128, default 40×30 mm (also 50×30, 60×40 and 21 standard sizes, 1–4 labels per row).
- A serial product's label always carries the S/N of that unit (one label per unit). Shelf labels
  (no serial) are separate. Packs without their own barcode get no carton label.
- Direct printing without a print dialog: download the small "print bridge" PowerShell script from the
  label screen, run it on the shop PC and allow the website once. The normal print button still works.

## Shifts — "ກະການຂາຍ"
- Open a shift with the starting cash per currency. Cash in/out during the shift: "ເງິນເຂົ້າ" / "ເງິນອອກ".
- Closing ("ປິດກະ") is a blind count: count and enter the cash of each currency first; the expected
  amount and the difference are shown only after. Z-report: "ລາຍງານປິດກະ (Z)".

## Exchange rates and currencies — "ອັດຕາແລກປ່ຽນ"
- LAK is the base currency. THB and USD are ready; the shop can add other currencies (CNY, VND…).
- Managers update the rates (usually daily) in "ການເງິນ ແລະ ລາຍງານ → ອັດຕາແລກປ່ຽນ".

## Reports — "ລາຍງານ", "ໜ້າຫຼັກ"
- Daily/monthly sales, best sellers, profit (only users allowed to see cost), stock value, debts,
  expenses ("ລາຍຈ່າຍ"), shift reports. Net profit = gross profit from sales − expenses.

## Branches and users
- Settings: "ຕັ້ງຄ່າຮ້ານ" tabs ຮ້ານ ແລະ ໃບບິນ, ສາຂາ, ເຄື່ອງຂາຍ ແລະ ເຄື່ອງພິມ, VAT (per branch),
  ອັດຕາແລກປ່ຽນ, ວິທີຊຳລະ, ຜູ້ໃຊ້, ກຸ່ມ ແລະ ສິດ, ແພັກເກດ ແລະ ຄ່າບໍລິການ.
- A user assigned to branches sees only those branches (also admins). The branch picker at the top
  switches between own branches or "all".
- Everyone edits their own name and photo in "ບັນຊີຂອງຂ້ອຍ".

## Paying the PLC POS plan — "ແພັກເກດ ແລະ ຄ່າບໍລິການ"
- Choose the plan and months, then scan the QR / transfer to the bank account shown, write the note
  "company code-invoice number", and upload the transfer screenshot. PLC checks it and then renews
  the plan. After expiry there are some grace days, then the system becomes read-only.

## Contact PLC
- Contact details (WhatsApp, phone, Facebook…) are in the user menu and on the payment page.
`;
