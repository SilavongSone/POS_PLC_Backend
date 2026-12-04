# PLC POS — ภาพรวม API (สำหรับทำ frontend)

> อัปเดตล่าสุด: 2026-10-27 (หลายบริษัท · หลายสาขา · แพ็กเกจ · 3 ภาษา — ดู [`saas-design.md`](./saas-design.md)) · Swagger ตัวเต็มอยู่ที่ `GET /api/docs` (JSON: `/api/docs-json`)
> ตารางและกฎธุรกิจดูได้ที่ [`database-design.md`](./database-design.md) · ขอบเขตงานดูได้ที่ [`product-plan.md`](./product-plan.md)
> ภาพรวมระบบ (diagram): [`database-design.md` §10](./database-design.md#10-สถาปัตยกรรมการติดตั้งและการพิมพ์) · สัญญา API แบบไฟล์: [`openapi.json`](./openapi.json) (import เข้า Postman ได้)

## ข้อตกลงทั่วไป

| เรื่อง | ข้อตกลง |
|---|---|
| Base URL | `/api` · ทุก route ต้องมี `Authorization: Bearer <accessToken>` ยกเว้น login, pin-login, refresh, logout, `/public/*` · `/platform/*` ใช้ token ของ platform admin แยกต่างหาก |
| บริษัท | login ส่ง `tenantCode` (รหัสบริษัท เช่น `plc`) + username + รหัสผ่าน/PIN · token ผูกกับบริษัท ทุกข้อมูลที่เห็นเป็นของบริษัทนั้นเท่านั้น · ถ้า server ตั้ง `DEFAULT_TENANT_CODE` ไม่ต้องส่ง |
| ภาษา | `?lang=lo|th|en` → ภาษาของผู้ใช้ (`PATCH /auth/me`) → `Accept-Language` → ภาษาเริ่มต้นของบริษัท · ชื่อหมวด/สินค้า/ประเภทชำระ/โปรโมชั่นแสดงตามภาษา และมี `nameI18n` ให้หน้าแก้ไข |
| เงิน | ส่งกลับเป็น **string** ทศนิยม (`"1300000"`, `"21800.5"`) ห้ามใช้ float คำนวณยอด · LAK เป็นจำนวนเต็ม · THB/USD มีทศนิยม 2 ตำแหน่ง |
| วันที่ | query `from`/`to` ใช้รูปแบบ `YYYY-MM-DD` ตามเวลา **Asia/Vientiane** (นับรวมทั้งสองวัน) · timestamp เป็น ISO UTC |
| แบ่งหน้า | `?page=1&pageSize=20&q=` → `{ items, total, page, pageSize }` · `pageSize` สูงสุด 100 · รายงานที่แบ่งหน้าจะมี `totals` รวมทุกแถว |
| Error | รูปแบบเดียวทุก error: `{ statusCode, code, message, detail?, requestId, errors?, ...params }` · **ให้ frontend ตัดสินใจจาก `code`** (ไม่เปลี่ยนตามภาษา) ส่วน `message` แสดงให้คนอ่านตามภาษา · `400` ข้อมูลไม่ถูกต้อง (`errors[]` มี `path`, `code`, `message`) · `401` · `402` แพ็กเกจหมดอายุ (อ่านได้อย่างเดียว) · `403` · `404` · `409` · `413` · `423` · `429` (ดู `Retry-After`) |
| Error code ที่ต้องดักจับ | `TENANT_REQUIRED` (`companies`) · `SIGNUP_CODE_INVALID` · `TOKEN_INVALID` · `GOOGLE_ACCOUNT_UNKNOWN` · `INVOICE_NOT_PENDING` · `APPROVAL_REQUIRED` (403: ต้องให้ผู้จัดการใส่ PIN) · `NO_OPEN_SHIFT` · `CREDIT_LIMIT` · `INSUFFICIENT_STOCK` · `BRANCH_REQUIRED` (ต้องเลือกสาขา) · `BRANCH_FORBIDDEN` · `FEATURE_NOT_IN_PLAN` (`feature`) · `PLAN_LIMIT_REACHED` (`limit`, `max`, `used`) · `SUBSCRIPTION_INACTIVE` (402) · `TENANT_SUSPENDED` · `INVALID_CREDENTIALS` · `MISSING_PERMISSION` · `VALIDATION_FAILED` · `IDEMPOTENCY_CONFLICT` |
| กันส่งซ้ำ | `POST /sales`, `/debt-payments`, `/sales/:id/returns` รับ header `Idempotency-Key` (8–100 ตัว, สุ่มใหม่ทุกบิล) · ส่งซ้ำด้วย key เดิม → ได้ผลลัพธ์เดิม (`Idempotent-Replayed: true`) ไม่เกิดบิลซ้ำ |
| ติดตามปัญหา | ทุก response มี `X-Request-Id` (ส่งมาเองได้) และอยู่ใน error body |
| เลขเอกสาร | (นับแยกต่อบริษัท) `S-R1-261026-0001` ขาย · `R-` คืน · `DP-` ชำระหนี้ · `GR-`/`GI-`/`ADJ-`/`TR-` สต็อก · `Q-` เสนอราคา · `T-` ซ่อม · `INV-2026-000001` ใบกำกับภาษี · `C00001` ลูกค้า |

## โมดูลและ route

| โมดูล | Route หลัก | สิทธิ์ |
|---|---|---|
| Health | `GET /health` (ไม่ต้องล็อกอิน) | — |
| Auth | `POST /auth/login` (email + password; if the same credentials match multiple companies, choose one; API clients may still use username), `/auth/pin-login` (tenantCode + username + PIN), `/auth/google` (`idToken`), `/auth/google/link`, `/auth/verify-email`, `/auth/resend-verification`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/refresh`, `/auth/logout`, `GET/PATCH /auth/me` (ภาษา), `POST /auth/change-password`, `PUT /auth/pin`, `POST /auth/approve` | — |
| บริษัท/แพ็กเกจ | `GET /company`, `PATCH /company` (ชื่อ, ภาษาเริ่มต้น) · `GET /subscription` (แพ็กเกจ, สถานะ, ฟีเจอร์, limit และการใช้งาน) | แก้: `settings.manage` |
| สาขา | `GET /branches`, `POST /branches`, `PATCH /branches/:id` (`taxRateId` = VAT ของสาขา, `null` = ใช้ค่าเริ่มต้นของบริษัท) | แก้: `settings.manage` |
| ประวัติ | `GET /audit-logs` (`?action, entity, entityId, userId, from, to`) | `auditLog.view` + ฟีเจอร์ `auditLog` |
| สมัคร/ราคา | `GET /public/plans` · `POST /public/signup` → อีเมลรหัส 6 หลัก → `/public/signup/verify` (สร้างบริษัท + ได้ token) · `/public/signup/resend` · `/public/signup/google` (เปิดด้วย `SIGNUP_ENABLED`) | สาธารณะ |
| ค่าแพ็กเกจ | `POST /billing/checkout { planCode, months }`, `GET /billing/invoices`, `POST /billing/invoices/:id/cancel` · gateway เรียก `POST /public/billing/webhook` | `settings.manage` |
| Platform | `POST /platform/auth/login` · `/platform/plans` · `/platform/tenants` (+ `/:id/subscription`) · `/platform/invoices` (+ `/:id/mark-paid`) · `/platform/stats` | platform admin |
| ผู้ใช้/กลุ่ม | `/users` (CRUD + `branchIds` = สาขาที่เข้าได้ ว่าง = ทุกสาขา, `language`, `email` (ส่งลิงก์ยืนยันอัตโนมัติ), reset-password, pin, unlock), `/user-groups`, `/user-groups/permissions` | `users.manage` |
| ตั้งค่า | `GET/PATCH /settings`, `/tax-rates` (+`/:id/default`), `/currencies` (+`/:code/move`, ลบได้เฉพาะที่ไม่เคยใช้), `/exchange-rates` (`/current`), `/payment-types`, `/registers` | อ่าน: ทุกคน · แก้: `settings.manage` (สกุลเงินและอัตราแลกเปลี่ยน: `exchangeRate.manage`) |
| แคตตาล็อก | `/categories` (`?tree=true` · สร้างโดยไม่ส่ง `sortOrder` = ต่อท้ายระดับเดียวกัน · `PUT /categories/order` `{ ids }` จัดลำดับ (ปกติส่งพี่น้องของหมวดแม่เดียวกัน) ค่าที่ได้ = 10, 20, 30…), `/brands` (`categoryIds` = หมวดที่ขาย · `?categoryId=` คืนยี่ห้อของหมวดนั้นหรือหมวดแม่ · บันทึกสินค้าแล้วผูกยี่ห้อกับหมวดของสินค้าให้อัตโนมัติ), `GET /stock/serials?ids=a,b` (โหลดเครื่องตาม id สำหรับพิมพ์ป้าย) · เลข serial ห้ามซ้ำกับบาร์โค้ด/SKU ของสินค้า (`SERIAL_MATCHES_PRODUCT_CODE`, `PRODUCT_CODE_MATCHES_SERIAL`) เพราะหน้าขายค้นบาร์โค้ด/SKU ก่อน serial · `/label-templates` (แม่แบบป้ายบาร์โค้ด: ขนาดดวง mm, `columns` ดวงต่อแถว 1–4, `gapMm`, `marginMm`, `elements` = กล่องที่วางตำแหน่ง mm ชนิด name/barcode/price/qr/serial/… · `isDefault` มีได้อันเดียว · ชื่อซ้ำ `LABEL_TEMPLATE_EXISTS`), `/units` (หน่วยขาย: `PUT /units/order` `{ ids }` จัดลำดับ · `code` = ค่าที่เก็บใน `Product.unit`, `name` แปลตามภาษา · เปลี่ยนชื่อแล้วสินค้าเปลี่ยนตาม · ลบไม่ได้ถ้ายังมีสินค้าใช้ `UNIT_IN_USE`), `/products` (`DELETE /:id` ลบได้เฉพาะสินค้าที่ไม่เคยใช้ — มีสต็อก/serial/เอกสาร/การขาย/ใบเสนอราคา/งานซ่อม/ชุดสินค้า = 409 `PRODUCT_HAS_HISTORY` ให้ปิดใช้แทน · search, `/lookup?code=` · ส่ง `?branchId=` เพื่อได้ราคาของสาขา · `PUT /:id/branch-prices` ราคาต่างกันตามสาขา, `/bulk-price`, `PUT /prices`, `/:id/images` (ไฟล์อยู่ `UPLOAD_DIR/products/<tenantId>/` · DB เก็บแค่ URL · `PUT /:id/images/order` รูปแรก = รูปหลัก), `/:id/bundle-items`) · **ໜ່ວຍຂາຍ (ແພັກ)** `PUT /products/:id/units` `{ items: [{ id?, unit, factor ≥ 2, barcode?, retailPrice, wholesalePrice?, isActive }] }` (ແທນທັງລາຍການ · ສະຕັອກເກັບເປັນໜ່ວຍຫຼັກ · ບໍ່ໃຊ້ກັບສິນຄ້າ serial/ຊຸດ/ບໍລິການ `UNIT_NOT_FOR_SERIAL` · ໜ່ວຍຫຼັກຊ້ຳ `UNIT_INVALID` · ບາໂຄດແພັກຫ້າມຊ້ຳກັບບາໂຄດ/SKU ສິນຄ້າ ຫຼື ແພັກອື່ນ `PRODUCT_BARCODE_EXISTS` field `items.N.barcode`) · ສິນຄ້າມີ `units[]` (+ `retailPriceLak`), `/lookup` ຄືນ `unit` ເມື່ອສະແກນບາໂຄດແພັກ · **ບາໂຄດຂອງຮ້ານ** `GET /products/store-barcodes?count=1..20` (`product.manage`) ຄືນລະຫັດ EAN-13 ທີ່ຍັງວ່າງ ຂຶ້ນຕົ້ນ `20` (ເລກລຳດັບ 10 ຫຼັກ + check digit; `21`–`29` ເກັບໄວ້ໃຫ້ປ້າຍເຄື່ອງຊັ່ງ) ສຳລັບສິນຄ້າ/ແພັກທີ່ບໍ່ມີບາໂຄດ · ບໍ່ຈອງ: ບັນທຶກຊ້ຳ = `PRODUCT_BARCODE_EXISTS` · ແຖວຂາຍ/ໃບສະເໜີລາຄາ ສົ່ງ `productUnitId` → ລາຄາຂອງແພັກ, ສະຕັອກອອກ `quantity × factor`, snapshot `unitName`/`unitFactor` · ເອກະສານສະຕັອກສົ່ງ `productUnitId` → ບັນທຶກເປັນໜ່ວຍຫຼັກ (quantity × factor, unitCost ÷ factor) ພ້ອມ snapshot · ຄືນ/ຍົກເລີກບິນ ຄືນສະຕັອກ × factor · **ລຸ້ນຍ່ອຍ** `/product-groups` (`GET /:id` ກຸ່ມ + ລຸ້ນ · `POST` `{ name, optionName, products: [{ productId, value }], newVariants: [{ value, sku?, barcode?, retailPrice?, copyFrom? }] }` ສິນຄ້າທຳອິດໃຫ້ ໝວດ/ຍີ່ຫໍ້/ລຸ້ນ/ຄຳອະທິບາຍ/ຮັບປະກັນ/ອາກອນ ແກ່ທຸກລຸ້ນ · `POST /:id/variants` ລຸ້ນໃໝ່ສຳເນົາຈາກລຸ້ນອື່ນ (SKU = SKU ເດີມ-ຄ່າ, ແພັກຕິດມາບໍ່ມີບາໂຄດ) · `PATCH /:id` ປ່ຽນຊື່ກຸ່ມ/ຊື່ຕົວເລືອກ/ຄ່າ ແລະ ລຳດັບລຸ້ນ ຊື່ສິນຄ້າປ່ຽນຕາມ · `DELETE /:id/variants/:productId`, `DELETE /:id` ຍົກເລີກກຸ່ມ ສິນຄ້າຍັງຢູ່ · ຊື່ສິນຄ້າ = ຊື່ກຸ່ມ (ຄ່າ) ແກ້ຜ່ານ PATCH product ບໍ່ໄດ້ · ແກ້ຊ່ອງຮ່ວມຢູ່ສິນຄ້າໃດກໍ ລຸ້ນອື່ນປ່ຽນຕາມ · `PRODUCT_IN_GROUP`, `VARIANT_EXISTS` · `GET /products?groupId=`, ສິນຄ້າມີ `groupId`/`variantValue`/`group`), ข้อผิดพลาดที่ชี้ช่องได้มี `field` (ชื่อช่องในฟอร์ม): ซ้ำ `ALREADY_EXISTS` (จาก unique key), `PRODUCT_SKU_EXISTS`/`PRODUCT_BARCODE_EXISTS` (+ `name` สินค้าที่ใช้อยู่), login `EMAIL_NOT_FOUND`/`USERNAME_NOT_FOUND`/`WRONG_PASSWORD`/`WRONG_PIN`/`COMPANY_NOT_FOUND` · validation ใช้ `errors[].path` · `POST /uploads/repair` (รูปสภาพเครื่อง → `photoUrls` ของ `/service-tickets` สร้าง/แก้ได้สูงสุด 10 รูป รูปที่เอาออกถูกลบไฟล์ · `repair.receive`/`repair.manage`), `POST /uploads/expense` (รูปใบบิล → `attachmentUrl` ของ `POST /expenses` ลบรายจ่ายแล้วลบไฟล์ · `expense.manage`) · URL ที่ไม่ใช่ไฟล์ที่บริษัทนี้อัปโหลด = 400 `IMAGE_NOT_UPLOADED`, `POST /uploads/logo` (โลโก้ร้าน/ยี่ห้อ → `{ url }` แล้วบันทึกผ่าน `PATCH /settings` `store.logoUrl` หรือ `PATCH /brands/:id` `logoUrl` · ต้องมี `settings.manage` หรือ `product.manage` · เปลี่ยน/ลบแล้วไฟล์เก่าของบริษัทตัวเองถูกลบ — `ImageStoreService`), `/promotions` (**ประเภท** `type`: `DISCOUNT` ซื้อ ≥ `minQty` ลดทุกชิ้น · `BUY_X_GET_Y` สินค้าเดียวกัน ทุกชุด `minQty`+`getQty` ชิ้น ได้ `getQty` ชิ้นลด `value`% (100 = ฟรี) · `GIFT` ซื้อสินค้าตาม `targets` ครบ `minQty` (หน่วยฐาน) ได้ `gifts` (สินค้า STANDARD ใดก็ได้รวม `getQty` ชิ้นต่อชุด) ลด `value`% · แบบแถมต้อง `discountType: PERCENT` · แต่ละแถวใช้โปรที่ลดได้มากที่สุดตัวเดียว · โปรทุกสินค้า/ตามหมวดไม่ใช้กับชุดสินค้า (ต้องเลือกชุดโดยตรง) · quote/sale แถวมี `promotionName`, `isGift` · quote มี `giftOffers` [{ promotionId, name, products, earned, given }] ให้หน้าขายเสนอของแถมที่ยังไม่สแกน · การขายเก็บ `Sale.giftRules` · **คืนสินค้า**: หน่วยที่ฟรีของแถวของแถมคืนก่อนและคืนเงิน 0 · คืนของที่ซื้อแต่เก็บของแถมไว้ = หักมูลค่าของแถมจากเงินคืน (`SaleReturn.giftChargeLak`, ติดลบเมื่อของแถมกลับมาทีหลัง) · หักไม่พอ = 409 `GIFT_NOT_RETURNED`) | อ่าน: `catalog.view` · แก้: `product.manage` |
| สต็อก | `/suppliers`, `/stock-documents` (`RECEIVE`/`ISSUE`/`ADJUST`/`TRANSFER` + `branchId`, `toBranchId` · draft → `/post` → `/cancel`), `/stock/movements`, `/stock/serials`, `/stock/serials/:serial/history`, `/stock/lots/expiring` | `stock.receive` / `stock.issue` / `stock.adjust` / `stock.transfer` |
| ลูกค้า | `/customers` (`?withDebt=true`), `/customers/:id/debts` | `customer.manage` / `debt.receive` |
| กะ | `POST /shifts/open`, `GET /shifts/current`, `/shifts/:id/report` (Z-report), `/shifts/:id/close`, `/shifts/:id/cash-movements` | `shift.operate` (`cash.move`) |
| ขาย | `POST /sales/quote`, `POST /sales`, `/sales/:id/receipt`, `/sales/:id/printed`, `/sales/:id/void`, `/sales/:id/tax-invoice`, `/held-bills`, `/tax-invoices` | `sale.create`, `sale.hold`, `sale.reprint`, `taxInvoice.issue` |
| คืนสินค้า | `POST /sales/:id/returns`, `/returns` | `return.create` (หรือขออนุมัติ) |
| หนี้ | `POST /debt-payments`, `GET /debt-payments` | `debt.receive` |
| รายจ่าย | `/expense-categories`, `/expenses` | `expense.manage` |
| ใบเสนอราคา | `/quotations` (+ `/status`, `/convert`) | `quotation.manage` |
| ซ่อม | `/service-tickets` (+ `/lines`, `/status`, `/deliver`) | `repair.receive` / `repair.manage` |
| รายงาน (ทุกตัวรับ `?branchId=`) | `/reports/dashboard`, `sales-summary`, `best-sellers`, `stock-value`, `stock-documents`, `debt-payments`, `debt-aging`, `expenses`, `voided-sales`, `customer-purchases`, `repairs` | `report.view` (ต้นทุน/กำไรต้องมี `product.viewCost` ด้วย) |
| ผู้ช่วย AI "ນ້ອງ PLC" | `GET /assistant/status` → `{ enabled, reason?: "NO_KEY" \| "PLAN" }` · `POST /assistant/chat` `{ messages: [{ role: "user"\|"model", text (1–2000) }] (1–20, ข้อความสุดท้ายต้องเป็น user · role ซ้ำติดกันถูกรวม · model ต้นๆ ถูกตัด), locale: lo\|th\|en, path? }` → **SSE** (`text/event-stream`): `delta {text}` · `products {items:[{id,name,sku,price (LAK string),stockQty,imageUrl}]}` (แต่ละ event มีเฉพาะสินค้าใหม่ รวมไม่เกิน 6 → ให้ต่อท้าย) · `done {}` · `error {code: ASSISTANT_UPSTREAM\|ASSISTANT_TIMEOUT, message}` · ก่อนเริ่ม stream เป็น JSON error: 503 `ASSISTANT_DISABLED` (ไม่มี `GEMINI_API_KEY`), 403 `FEATURE_NOT_IN_PLAN` (`aiAssistant`), 429 `ASSISTANT_RATE_LIMITED` (`scope` user\|company, `retryAfterSeconds`, header `Retry-After`; ค่าเริ่มต้น 30 ข้อความ/10 นาที/ผู้ใช้ และ 500/วัน(เวลาลาว)/บริษัท นับในหน่วยความจำของแต่ละ instance) · อ่านอย่างเดียว: tools (`searchProducts`, `getProductDetail`, `lookupSerialWarranty`, `lowStock`, `todaySalesSummary`) เรียก service เดิมในบริบทของผู้ใช้ จึงใช้ tenant/สาขา/สิทธิ์เดียวกับหน้าจอ · timeout 45 วินาที · ปิดการเชื่อมต่อ = ยกเลิกคำขอไป Google | ผู้ใช้ที่ login ทุกคน (ต้นทุน: `product.viewCost` · ชื่อลูกค้า: `customer.manage` · ยอดขายวันนี้: `report.view` · สินค้า: `catalog.view`) |

## ลำดับการทำงานที่ frontend ต้องใช้

### 1. เริ่มงานที่เครื่องขาย
1. เครื่องจำ `registerId` ของตัวเอง (Admin เลือกครั้งแรกจาก `GET /registers`)
2. แคชเชียร์ล็อกอินด้วย `POST /auth/pin-login` → เก็บ `accessToken` (15 นาที) + `refreshToken` · เมื่อได้ 401 ให้เรียก `POST /auth/refresh` แล้วยิงซ้ำ
3. `GET /shifts/current` → ถ้าได้ `null` ให้เปิดกะด้วย `POST /shifts/open { registerId, openingCash: { LAK, THB, USD } }`

```mermaid
sequenceDiagram
  autonumber
  actor C as Cashier
  participant W as Frontend (till)
  participant A as API
  participant D as PostgreSQL

  Note over W: registerId saved on this device<br/>(first time: Admin picks from GET /registers)
  C->>W: username + PIN
  W->>A: POST /auth/pin-login { tenantCode, username, pin }
  A->>D: find user in tenant, check PIN (argon2), lockout
  alt wrong PIN / locked
    A-->>W: 401 INVALID_CREDENTIALS / 423 locked
  else ok
    A->>D: store refresh token (hash)
    A-->>W: { accessToken (15 min), refreshToken (PIN_SESSION_TTL_HOURS), user }
  end
  W->>A: GET /shifts/current
  A-->>W: shift or null
  opt no open shift
    C->>W: count opening cash
    W->>A: POST /shifts/open { registerId, openingCash: { LAK, THB, USD } }
    A->>D: create shift (1 open shift per register and per user)
    A-->>W: shift
  end
```

### 1.1 ล็อกอินและบริษัท
- หน้า login ใช้ **อีเมล + รหัสผ่าน** → `POST /auth/login { email, password }` · ถ้าบัญชีตรงกับหลายบริษัท จะได้ `409 TENANT_REQUIRED` (หลังรหัสผ่านถูกต้อง) พร้อม `companies`; ส่งซ้ำพร้อม `tenantCode` ที่เลือก · API client เดิมยังใช้ `{ tenantCode, username, password }` ได้
- PIN sign-in ที่เครื่องขายยังใช้ `POST /auth/pin-login { tenantCode, username, pin }`
- ลืมรหัสผ่าน → `POST /auth/forgot-password { email }` → ผู้ใช้กดลิงก์ในอีเมล (`APP_URL/reset-password?token=`) → `POST /auth/reset-password { token, newPassword }` · ลิงก์ยืนยันอีเมลชี้ไป `APP_URL/verify-email?token=` → `POST /auth/verify-email { token }`
- สมัครร้านใหม่ → `POST /public/signup` → หน้าใส่รหัส 6 หลัก (หรือลิงก์ `APP_URL/signup/verify?request=&code=`) → `POST /public/signup/verify`
- หลังล็อกอิน `GET /subscription` เพื่อซ่อนเมนูที่แพ็กเกจไม่มี (`features`) และแสดงคำเตือนใกล้หมดอายุ (`trialEndsAt`, `currentPeriodEnd`, `graceEndsAt`) · ถ้าได้ `402 SUBSCRIPTION_INACTIVE` ให้แสดงว่าอ่านได้อย่างเดียว
- `GET /auth/me` มี `branchIds` (null = ทุกสาขา) และ `language`

```mermaid
sequenceDiagram
  autonumber
  participant W as Frontend
  participant A as API
  participant D as PostgreSQL

  W->>A: POST /auth/login { tenantCode, username, password }
  A->>D: enter tenant, verify password (argon2), lockout check
  A-->>W: { accessToken, refreshToken, expiresIn, user }
  W->>A: GET /subscription (hide menus not in plan)
  Note over W,A: every request: Authorization: Bearer accessToken + Accept-Language

  W->>A: GET /products ...
  A-->>W: 401 (access token expired)
  W->>A: POST /auth/refresh { refreshToken }
  A->>D: mark old refresh token revoked (only if not revoked yet)
  alt token already revoked (reuse)
    A->>D: revoke all sessions of the user
    A-->>W: 401 → back to login
  else ok
    A-->>W: new { accessToken, refreshToken }
    W->>A: retry GET /products ... (once)
  end

  W->>A: POST /auth/logout { refreshToken }
  A->>D: revoke that refresh token
```

Google: `POST /auth/google { idToken }` → ถ้าบัญชีอยู่หลายบริษัทจะได้ `409 TENANT_REQUIRED` พร้อม `companies` → ให้ผู้ใช้เลือกแล้วส่งซ้ำพร้อม `tenantCode`

### 2. ขาย
1. สแกน → `GET /products/lookup?code=` (รองรับบาร์โค้ด, SKU และ serial) → ถ้าได้ `serial` ให้ใส่ลงบรรทัดนั้นเลย
2. ทุกครั้งที่ตะกร้าเปลี่ยน → `POST /sales/quote` ได้ราคาจริง, โปรโมชั่น, VAT, ยอดรวม และ `needsApproval`
3. ถ้ามีการแก้ราคาหรือให้ส่วนลด และผู้ใช้ไม่มีสิทธิ์ → เปิดหน้าต่างให้ผู้จัดการใส่ username + PIN → `POST /auth/approve { permission }` → ได้ `approvalToken` (อายุ 2 นาที) → ส่งใน `approvals: { 'price.override': token }`
4. `POST /sales` พร้อม header `Idempotency-Key` (สร้างใหม่ต่อบิล, ใช้ key เดิมเมื่อส่งซ้ำ) `{ registerId, customerId?, items[{productId, quantity, serials?, componentSerials?, unitPriceLak?, discountLak?}], discountLak, payments[{paymentTypeId, currency, amount, reference?}], heldBillId? }`
5. `GET /sales/:id/receipt` → ส่งให้ print bridge (ESC/POS) → `POST /sales/:id/printed`

```mermaid
sequenceDiagram
  autonumber
  actor C as Cashier
  participant W as Frontend (till)
  participant A as API
  participant D as PostgreSQL

  C->>W: scan barcode / SKU / serial
  W->>A: GET /products/lookup?code=
  A-->>W: { product, serial? }
  loop every cart change
    W->>A: POST /sales/quote { items, discountLak }
    A-->>W: prices, promotions, VAT, totals, needsApproval
  end
  opt price override / discount without permission
    C->>W: manager username + PIN
    W->>A: POST /auth/approve { permission }
    A-->>W: approvalToken (2 min)
  end
  C->>W: take payments (LAK / THB / USD, split)
  W->>A: POST /sales + Idempotency-Key { registerId, items, payments, approvals? }
  alt same key already finished
    A-->>W: saved response (Idempotent-Replayed: true)
  else new key
    A->>D: BEGIN
    A->>D: require open shift on register (else 404 NO_OPEN_SHIFT)
    A->>D: price cart, check approvals, plan payments + change (rate snapshot per payment)
    A->>D: next number S-{register}-{date}-####
    A->>D: insert sale, items, payments
    A->>D: stock out per branch + movement rows, serials → SOLD (else 409 INSUFFICIENT_STOCK, rollback)
    A->>D: COMMIT
    A-->>W: 201 sale
  end
  W->>A: GET /sales/:id/receipt
  A-->>W: receipt data (lo / th / en)
  W->>W: print (browser today · print bridge planned)
  W->>A: POST /sales/:id/printed
```

### 3. ยกเลิกบิล, คืนสินค้า, ใบกำกับภาษี
- ยกเลิกบิลได้เฉพาะบิลของกะที่ยังเปิดอยู่: `POST /sales/:id/void { reason, approvalToken? }`
- หลังปิดกะแล้วให้ใช้คืนสินค้า: `POST /sales/:id/returns { reason, paymentTypeId, items[{saleItemId, quantity, serials?, restock}] }`
- ใบกำกับภาษี: `POST /sales/:id/tax-invoice` → `GET /tax-invoices/:id` (ข้อมูลสำหรับพิมพ์ A4 พร้อมจำนวนเงินเป็นตัวอักษรภาษาลาว)

### 4. ปิดกะ
`GET /shifts/:id/report` (ดูยอดเงินที่ควรมี) → นับเงินจริง → `POST /shifts/:id/close { closingCash }` → ได้ Z-report พร้อมส่วนต่าง

### 5. รับสินค้าเข้า
`POST /stock-documents { type: 'RECEIVE', supplierId, currency, items[{productId, quantity, unitCost, serials?, lotNo?, expiryDate?}] }` → ตรวจทาน → `POST /stock-documents/:id/post`

### 5.1 โอนสินค้าข้ามสาขา
`POST /stock-documents { type: 'TRANSFER', branchId (ต้นทาง), toBranchId, items[{productId, quantity, serials?}] }` → `/post` · ยกเลิกหลัง post = โอนกลับ · สต็อกแยกสาขาดูได้ที่ `GET /products/:id` (`branchStock`)

### 6. ซ่อม
รับเครื่อง `POST /service-tickets { customerId, serial | deviceName, problem }` → ใส่ค่าใช้จ่าย `PUT /:id/lines` → เปลี่ยนสถานะ `POST /:id/status { READY }` → ส่งมอบ `POST /:id/deliver { registerId, payments }` (ถ้าอยู่ในประกันจะไม่เก็บเงิน)

## กลุ่มสิทธิ์เริ่มต้น

| กลุ่ม | สิทธิ์ |
|---|---|
| Admin | `*` |
| Manager | ทุกสิทธิ์ ยกเว้น `settings.manage`, `users.manage` |
| Cashier | `catalog.view`, `sale.create`, `sale.hold`, `sale.reprint`, `taxInvoice.issue`, `customer.manage`, `debt.receive`, `shift.operate`, `cash.move`, `repair.receive` |
| Viewer | `catalog.view` |

> **2026-11-02:** การสมัครร้านเอง (`/public/signup*`) เปิด/ปิดได้จาก Super Admin: `GET`/`PATCH /platform/settings` (`signupEnabled`) เก็บในตาราง `PlatformSetting` · ถ้ายังไม่เคยตั้ง ใช้ `SIGNUP_ENABLED` ใน env · หน้าสมัครถาม `GET /public/signup/status` → `{ open }` ก่อนแสดงฟอร์ม

> **2026-10-30 (reports):** ชื่อวิธีชำระใน `GET /reports/sales-summary?groupBy=paymentType` (`label`) และ `/reports/debt-payments`, ชื่อหมวดใน `/reports/expenses` และ `/reports/stock-value` แปลตามภาษาของคำขอแล้ว

> **2026-10-30 (billing):** `payment.reference` (ข้อความในหมายเหตุการโอน) เป็น `<COMPANY-CODE>-<invoice number>` เช่น `PLC-LAO-BILL-2026-000001` เพราะเลขใบแจ้งหนี้เริ่มใหม่ในแต่ละบริษัท · `GET /platform/invoices` ส่ง `transferReference` เดียวกันเพื่อจับคู่กับรายการธนาคาร

> **2026-10-30:** ชื่อ `paymentType` ในบิล/ใบเสร็จ/ใบกำกับภาษี/คืนสินค้า/รับชำระหนี้ และ `category`/`paymentType` ใน `GET /expenses` แปลตามภาษาของคำขอแล้ว (ส่ง `nameI18n` มาด้วย) — ก่อนนี้ส่งชื่อฐาน (อังกฤษ) เสมอ

> **2026-10-29:** `GET /sales/:id/receipt` มี `branch` (ชื่อ, ที่อยู่, โทร, `receiptHeader`) ของสาขาที่ขาย · `from`/`to` ของ `GET /sales` และ `GET /tax-invoices` เป็นวันตามเวลาร้าน (Asia/Vientiane) · `GET /tax-invoices/:id` ไม่ส่ง `unitCostLak` · `from`/`to` ของ `GET /stock-documents` และ `/stock/movements` เป็นวันตามเวลาร้านเช่นกัน · `/stock/movements` และ `/stock/serials` รับ `branchId` และจำกัดตามสาขาที่ผู้ใช้เข้าถึงได้

## Postman

1. **Import** → [`postman/plc-pos.postman_collection.json`](./postman/plc-pos.postman_collection.json) เพื่อใช้ collection ที่จัดหมวดไว้แล้ว; import [`openapi.json`](./openapi.json) ได้เช่นกันเพื่อสร้าง collection จากสัญญา API
2. **Import** → [`postman/plc-pos.local.postman_environment.json`](./postman/plc-pos.local.postman_environment.json) แล้วใส่ `email` และ `password` ของผู้ใช้ในเครื่อง (อย่า commit ค่าจริง)
3. เลือก environment `PLC POS — local` แล้วส่ง `POST /auth/login`; token จะถูกบันทึกอัตโนมัติ · ถ้าได้ `TENANT_REQUIRED` ให้ส่งซ้ำพร้อม `tenantCode` ของบริษัทที่เลือก
4. Collection ตั้งค่า Bearer token = `{{accessToken}}` ไว้แล้ว · เมื่อ token หมดอายุ ให้ login ใหม่หรือใช้ `POST /auth/refresh`
5. API เปลี่ยน → `pnpm openapi:export` แล้ว import `openapi.json` ใหม่

## การทดสอบ

- `pnpm test`: unit test (เงิน, VAT, คำนวณราคา, จำนวนเงินเป็นตัวอักษร 3 ภาษา, สิทธิ์, เวลา, แพ็กเกจ/สิทธิ์ใช้งาน, cache แยกบริษัท)
- Windows ที่เปิด Smart App Control: migrate ฐานข้อมูล test ด้วย `$env:PRISMA_DATABASE_URL="…/plc_pos_test"; .\scripts\prisma.ps1 migrate deploy` แล้วรัน `E2E_SKIP_MIGRATE=1 pnpm test:e2e`
- `pnpm test:e2e`: 126 test ที่ยิง API จริงกับฐานข้อมูล `<db>_test` (migrate + seed ให้อัตโนมัติ และไม่ลบข้อมูล) รวมชุดหลายบริษัท/สาขา/แพ็กเกจ/ราคาตามสาขา (`saas`), อีเมล/Google (`account`), ค่าแพ็กเกจ (`billing`), ภาษา (`i18n`) และกันส่งซ้ำ (`ops`)
