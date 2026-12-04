# POS_PLC_Backend

NestJS 12 + Prisma 7 + PostgreSQL REST API for the PLC POS (a shop selling POS equipment: terminals, printers, monitors, scanners, cash drawers, consumables).

## Design first

- System analysis and database design live in `docs/database-design.md`; scope, priorities and milestones are in `docs/product-plan.md`; the API map and till flows are in `docs/api-overview.md`; security, performance and production settings are in `docs/operations.md`. Read them before changing `prisma/schema.prisma` or adding modules, and update it when the design changes.
- Money: LAK = `Decimal(18, 0)`, other currencies = `Decimal(18, 2)`, exchange rates = `Decimal(18, 4)`. Currencies are per-company rows (`Currency`, LAK = base); columns store the ISO code. Validate new money with `CurrenciesService.assertUsable(code, amount)` and look rates up with `rateOf(rates, code)` — never a fixed list.
- Migrations that add required columns must back-fill existing rows (see `prisma/migrations/*_redesign_full_schema`); constraints Prisma can't express (partial unique indexes) go in the migration SQL.
- Permission codes live in `src/common/permissions.ts`; reference data comes from `prisma/seed.ts` (idempotent — never overwrite admin edits).
- Every stock change goes through one transaction: `Product.stockQty` + a `StockMovement` row (+ `SerialNumber` status).

## Multi-company (SaaS) rules — see `docs/saas-design.md`

- Every company table has `tenantId`; the Prisma extension (`src/prisma/tenant-extension.ts`) scopes all queries from the request context and throws without one. Scripts/tests run inside `RequestContext.run({ tenantId }, …)`; platform code uses `RequestContext.asPlatform()` and sets `tenantId` itself.
- Raw SQL is not scoped automatically: always filter `"tenantId" = ${RequestContext.tenantId()}` (and the branch scope for reports).
- Separate stores of one owner are separate companies (`src/stores/`, spec `docs/specs/independent-stores.md`): only the Super Admin creates one (`POST /platform/tenants/:id/stores`): it provisions a tenant for the company's owner and copies the chosen data once with new ids (`StoresService.copy`, inside `provision(..., { extend })`); shop users list their stores (`GET /stores`) and `POST /stores/switch` signs in to an account with the same confirmed e-mail. When a new company table is added, decide whether a new store should copy it and update `StoresService`.
- Child tables without `tenantId` (items, payments, images …) are reached only through a parent loaded with a scoped query. Ids sent by clients must be looked up through a scoped query before being stored.
- Unique keys are per company: use `findFirst({ where: { sku } })`, not `findUnique`, for business keys.
- Stock changes go through `StockLedgerService` with `ref.branchId`: it keeps `BranchStock` (per branch) and `Product.stockQty` (total) in step.
- Gate plan features with `@RequireFeature()` / `EntitlementsService.assertFeature()`, and creations with `assertLimit()`.
- Errors: throw with `{ message, code }`; add the code to `src/i18n/messages/{lo,th,en}.ts`. Update schemas use `patchOf()` (zod 4 applies defaults inside `.partial()`).
- API contract: when a response changes, update its zod schema in `src/<module>/<module>.responses.ts` (checked by `test/contract.e2e-spec.ts`) and run `pnpm build && pnpm openapi:export` to regenerate `docs/openapi.json` (CI fails if it is stale).
- Plan payments: the Super Admin keeps `PlatformBankAccount` rows (platform table, no tenantId; QR images saved with `ImageStoreService.savePlatform()` under `uploads/platform/`). A company sends a transfer screenshot with `POST /billing/invoices/:id/slip` (`slips/<tenantId>/`); `slipReview()` derives UNPAID / IN_REVIEW / REJECTED; `POST /platform/invoices/:id/reject` turns a slip down with a reason. A slip never activates a plan: mark-paid does. `PlatformPlanQr` keeps a QR with the amount in it per plan × period (1/3/6/12) × account (`PUT /platform/plan-qrs`, saved with the plan price at that time); `payment.planQrs` lists only those whose `amountLak` equals the invoice amount, so a price change hides old QR codes.
- AI assistant "ນ້ອງ PLC" (`src/assistant/`, plan feature `aiAssistant`, on for Starter/Business/Enterprise by migration `20261203090000_ai_assistant_feature`): Gemini via `@google/genai` behind the `ASSISTANT_LLM` token (`GEMINI_MODEL`, then `GEMINI_FALLBACK_MODELS` on 503/429). It is **read-only**: tools in `AssistantToolsService` call existing services inside the caller's request context (tenant, branch limit, permissions) and return JSON wrapped as `toolResult` data; the prompt (`system-prompt.ts`) says tool text is data, never instructions. The how-to guide is `knowledge.ts` (a string, so it ships in `dist/`) — update it when a screen or rule changes. Rate limits are in memory per instance. Never log message text or the key.
