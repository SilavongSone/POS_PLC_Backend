import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { FunctionDeclaration } from '@google/genai';
import type { AuthUser } from '../auth/auth.types.js';
import { BranchAccessService } from '../branches/branch-access.service.js';
import { ProductsService } from '../catalog/products.service.js';
import { hasPermission, type Permission } from '../common/permissions.js';
import { APP_TIMEZONE, localToday } from '../common/time.js';
import { Prisma } from '../generated/prisma/client.js';
import { localized, type Lang } from '../i18n/i18n.js';
import { localizeDeep } from '../i18n/localize.interceptor.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReportsService } from '../reports/reports.service.js';
import { StockQueriesService } from '../stock/stock-queries.service.js';
import type { AssistantProduct } from './assistant.responses.js';

/** What a tool hands back: data for the model, and product cards for the UI. */
export type ToolResult = {
  data: Record<string, unknown>;
  products?: AssistantProduct[];
};

export type ToolName =
  | 'searchProducts'
  | 'getProductDetail'
  | 'lookupSerialWarranty'
  | 'lowStock'
  | 'todaySalesSummary';

/** Read-only tools offered to the model (Gemini function declarations). */
export const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'searchProducts',
    description:
      "Search the shop's products by name, SKU, barcode or model. Returns price (LAK), stock at the user's branches, shelf location, brand and category.",
    parametersJsonSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Words of the product name, a SKU, barcode or model',
        },
        limit: { type: 'integer', minimum: 1, maximum: 6 },
      },
      required: ['query'],
    },
  },
  {
    name: 'getProductDetail',
    description:
      'Full details of one product: specs, packs (carton/pack prices), warranty months, versions, stock per branch, serials in stock.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        productId: { type: 'string', description: 'Product id from searchProducts' },
        sku: { type: 'string', description: 'SKU or barcode when no id is known' },
      },
    },
  },
  {
    name: 'lookupSerialWarranty',
    description:
      'Warranty check of one unit by its serial number: status, product, sold date, warranty end and days left, repairs.',
    parametersJsonSchema: {
      type: 'object',
      properties: { serial: { type: 'string' } },
      required: ['serial'],
    },
  },
  {
    name: 'lowStock',
    description:
      "Products at or below their low-stock alert at the user's branches (lowest first).",
    parametersJsonSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 10 } },
    },
  },
  {
    name: 'todaySalesSummary',
    description:
      "Today's sales (Lao time) of the user's branches: bills, total, discounts, VAT, money received per payment type and currency, refunds. Needs report permission.",
    parametersJsonSchema: { type: 'object', properties: {} },
  },
];

const NOT_ALLOWED: ToolResult = { data: { error: 'NOT_ALLOWED' } };
const NOT_FOUND: ToolResult = { data: { error: 'NOT_FOUND' } };

/** Shortens free text taken from the database (names, notes) before the model sees it. */
export function clip(value: unknown, max = 200): string | null {
  if (typeof value !== 'string') return null;
  const s = value.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** Dates as Lao local time "YYYY-MM-DD HH:mm" (GMT+7). */
export function laoTime(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

/** Decimal / number → string (Decimal.toString keeps every digit). */
const str = (v: { toString(): string } | number | string | null | undefined) =>
  v === null || v === undefined ? null : v.toString();

function clampInt(v: unknown, min: number, max: number, fallback: number) {
  const n = typeof v === 'number' ? Math.trunc(v) : Number.parseInt(String(v), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/** Small object of specs, limited in size. */
function compactSpecs(specs: unknown): Record<string, string> | null {
  if (!specs || typeof specs !== 'object' || Array.isArray(specs)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(specs).slice(0, 20)) {
    const key = clip(k, 40);
    const value = clip(typeof v === 'string' ? v : JSON.stringify(v), 120);
    if (key && value) out[key] = value;
  }
  return out;
}

type ListedProduct = {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  model: string | null;
  type: string;
  unit: string;
  location: string | null;
  trackSerial: boolean;
  trackStock: boolean;
  stockQty: number;
  lowStockAlert: number;
  priceCurrency: string;
  retailPrice: Prisma.Decimal;
  retailPriceLak: Prisma.Decimal;
  wholesalePriceLak: Prisma.Decimal | null;
  avgCostLak?: Prisma.Decimal;
  brand: { name: string } | null;
  category: { name: string } | null;
  images: { url: string }[];
};

/**
 * Read-only data access for the assistant. Each tool calls the same services as the
 * screens, inside the caller's request context, so tenant scoping, branch limits and
 * permissions (catalog.view, product.viewCost, customer.manage, report.view) apply.
 */
@Injectable()
export class AssistantToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
    private readonly stock: StockQueriesService,
    private readonly reports: ReportsService,
    private readonly branches: BranchAccessService,
  ) {}

  async run(
    name: string,
    args: Record<string, unknown>,
    user: AuthUser,
    lang: Lang,
  ): Promise<ToolResult> {
    try {
      const result = await this.dispatch(name, args ?? {}, user, lang);
      // Plain JSON (Decimal → string, Date → ISO), names in the chat language.
      result.data = localizeDeep(
        JSON.parse(JSON.stringify(result.data)),
        lang,
      ) as Record<string, unknown>;
      return result;
    } catch (error) {
      if (error instanceof NotFoundException) return NOT_FOUND;
      if (error instanceof ForbiddenException) return NOT_ALLOWED;
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        return NOT_FOUND;
      throw error;
    }
  }

  private dispatch(
    name: string,
    args: Record<string, unknown>,
    user: AuthUser,
    lang: Lang,
  ): Promise<ToolResult> {
    switch (name as ToolName) {
      case 'searchProducts':
        return this.searchProducts(args, user, lang);
      case 'getProductDetail':
        return this.productDetail(args, user, lang);
      case 'lookupSerialWarranty':
        return this.serialWarranty(args, user);
      case 'lowStock':
        return this.lowStock(args, user, lang);
      case 'todaySalesSummary':
        return this.todaySales(user);
      default:
        return Promise.resolve({ data: { error: 'UNKNOWN_TOOL' } });
    }
  }

  private can(user: AuthUser, p: Permission) {
    return hasPermission(user.permissions, p);
  }

  /** A user limited to exactly one branch sees that branch's prices too. */
  private singleBranch(user: AuthUser): string | undefined {
    return user.branchIds?.length === 1 ? user.branchIds[0] : undefined;
  }

  private async unitNames(lang: Lang): Promise<Map<string, string>> {
    const units = await this.prisma.unit.findMany({
      select: { name: true, nameI18n: true },
    });
    return new Map(units.map((u) => [u.name, localized(u.nameI18n, u.name, lang)]));
  }

  private card(p: ListedProduct): AssistantProduct {
    return {
      id: p.id,
      name: p.name,
      sku: p.sku,
      price: String(p.retailPriceLak),
      stockQty: p.stockQty,
      imageUrl: p.images[0]?.url ?? null,
    };
  }

  private summary(
    p: ListedProduct,
    units: Map<string, string>,
    canViewCost: boolean,
  ) {
    return {
      id: p.id,
      name: clip(p.name, 120),
      sku: p.sku,
      barcode: p.barcode,
      model: clip(p.model, 60),
      brand: clip(p.brand?.name, 60),
      category: clip(p.category?.name, 60),
      priceLak: str(p.retailPriceLak),
      ...(p.priceCurrency !== 'LAK' && {
        priceInCurrency: `${String(p.retailPrice)} ${p.priceCurrency}`,
      }),
      wholesalePriceLak: str(p.wholesalePriceLak),
      stockQty: p.trackStock ? p.stockQty : null,
      unit: units.get(p.unit) ?? p.unit,
      shelfLocation: clip(p.location, 40),
      needsSerial: p.trackSerial,
      ...(canViewCost && { avgCostLak: str(p.avgCostLak) }),
    };
  }

  private async searchProducts(
    args: Record<string, unknown>,
    user: AuthUser,
    lang: Lang,
  ): Promise<ToolResult> {
    if (!this.can(user, 'catalog.view')) return NOT_ALLOWED;
    const query = clip(args.query, 100);
    if (!query) return { data: { items: [], note: 'empty query' } };
    const canViewCost = this.can(user, 'product.viewCost');
    const limit = clampInt(args.limit, 1, 6, 6);
    const page = await this.products.list(
      {
        q: query,
        page: 1,
        pageSize: limit,
        sort: 'name',
        isActive: true,
        branchId: this.singleBranch(user),
      },
      canViewCost,
    );
    const rows = page.items as ListedProduct[];
    const units = await this.unitNames(lang);
    return {
      data: {
        total: page.total,
        items: rows.map((p) => this.summary(p, units, canViewCost)),
      },
      products: rows.map((p) => this.card(p)),
    };
  }

  private async lowStock(
    args: Record<string, unknown>,
    user: AuthUser,
    lang: Lang,
  ): Promise<ToolResult> {
    if (!this.can(user, 'catalog.view')) return NOT_ALLOWED;
    const canViewCost = this.can(user, 'product.viewCost');
    const page = await this.products.list(
      {
        lowStock: true,
        page: 1,
        pageSize: clampInt(args.limit, 1, 10, 10),
        sort: 'stockQty',
        isActive: true,
        branchId: this.singleBranch(user),
      },
      canViewCost,
    );
    const rows = page.items as ListedProduct[];
    const units = await this.unitNames(lang);
    return {
      data: {
        total: page.total,
        items: rows.map((p) => ({
          ...this.summary(p, units, canViewCost),
          lowStockAlert: p.lowStockAlert,
        })),
      },
      products: rows.map((p) => this.card(p)),
    };
  }

  private async productDetail(
    args: Record<string, unknown>,
    user: AuthUser,
    lang: Lang,
  ): Promise<ToolResult> {
    if (!this.can(user, 'catalog.view')) return NOT_ALLOWED;
    const id = clip(args.productId, 64);
    const code = clip(args.sku, 100);
    const or: Prisma.ProductWhereInput[] = [];
    if (id && /^[0-9a-f-]{36}$/i.test(id)) or.push({ id });
    for (const c of [code, id]) {
      if (c) or.push({ sku: c.toUpperCase() }, { barcode: c });
    }
    if (!or.length) return NOT_FOUND;
    const found = await this.prisma.product.findFirst({
      where: { OR: or },
      select: { id: true },
    });
    if (!found) return NOT_FOUND;

    const canViewCost = this.can(user, 'product.viewCost');
    const p = (await this.products.get(
      found.id,
      canViewCost,
      this.singleBranch(user),
    )) as unknown as ListedProduct & {
      description: string | null;
      specs: unknown;
      warrantyMonths: number;
      groupId: string | null;
      variantValue: string | null;
      units: {
        unit: string;
        factor: number;
        barcode: string | null;
        isActive: boolean;
        retailPriceLak: Prisma.Decimal;
      }[];
      branchStock: { name: string; qty: number }[];
      serialsInStock: Record<string, number>;
    };
    const units = await this.unitNames(lang);
    const versions = p.groupId
      ? await this.prisma.product.findMany({
          where: { groupId: p.groupId, isActive: true },
          select: { id: true, sku: true, name: true, nameI18n: true, variantValue: true },
          orderBy: { variantOrder: 'asc' },
          take: 12,
        })
      : [];
    return {
      data: {
        ...this.summary(p, units, canViewCost),
        description: clip(p.description, 500),
        specs: compactSpecs(p.specs),
        warrantyMonths: p.warrantyMonths,
        packs: p.units
          .filter((u) => u.isActive)
          .map((u) => ({
            unit: units.get(u.unit) ?? u.unit,
            piecesPerPack: u.factor,
            barcode: u.barcode,
            priceLak: str(u.retailPriceLak),
          })),
        stockByBranch: p.branchStock.map((b) => ({
          branch: clip(b.name, 60),
          qty: b.qty,
        })),
        serialsInStock: p.trackSerial ? p.serialsInStock : undefined,
        version: p.variantValue,
        otherVersions: versions
          .filter((v) => v.id !== p.id)
          .map((v) => ({
            id: v.id,
            sku: v.sku,
            name: clip(localized(v.nameI18n, v.name, lang), 120),
            value: clip(v.variantValue, 60),
          })),
      },
      products: [this.card(p)],
    };
  }

  private async serialWarranty(
    args: Record<string, unknown>,
    user: AuthUser,
  ): Promise<ToolResult> {
    if (!this.can(user, 'catalog.view')) return NOT_ALLOWED;
    const serial = clip(args.serial, 100);
    if (!serial) return NOT_FOUND;
    const h = await this.stock.serialHistory(serial, false);
    const canSeeCustomer = this.can(user, 'customer.manage');
    return {
      data: {
        serial: h.serial,
        status: h.status,
        condition: h.condition,
        product: {
          name: clip(h.product.name, 120),
          sku: h.product.sku,
          warrantyMonths: h.product.warrantyMonths,
        },
        soldAt: laoTime(h.sale?.createdAt ?? h.soldAt),
        receiptNo: h.sale?.receiptNo ?? null,
        ...(canSeeCustomer && {
          customerName: clip(h.sale?.customer?.name, 80),
        }),
        warranty: {
          endsAt: laoTime(h.warranty.endsAt),
          daysLeft: h.warranty.daysLeft,
          active: h.warranty.active,
        },
        repairs: h.tickets.slice(0, 5).map((t) => ({
          ticketNo: t.ticketNo,
          status: t.status,
          receivedAt: laoTime(t.receivedAt),
        })),
      },
    };
  }

  private async todaySales(user: AuthUser): Promise<ToolResult> {
    if (!this.can(user, 'report.view')) return NOT_ALLOWED;
    const today = localToday();
    const summary = await this.reports.salesSummary(
      {
        from: today,
        to: today,
        groupBy: 'paymentType',
        branchIds: this.branches.scope(user),
      },
      this.can(user, 'product.viewCost'),
    );
    type Cell = Prisma.Decimal | number | string | null;
    const totals = summary.totals as unknown as Record<string, Cell>;
    return {
      data: {
        date: today,
        branches: user.branchIds ? 'the user’s branches' : 'all branches',
        bills: totals.count,
        totalLak: str(totals.totalLak),
        discountLak: str(totals.discountLak),
        vatLak: str(totals.vatLak),
        netLak: str(totals.netLak),
        ...('profitLak' in totals && { profitLak: str(totals.profitLak) }),
        received: (summary.groups as Record<string, Cell>[]).map((g) => ({
          paymentType: clip(g.label, 60),
          currency: g.currency,
          amount: str(g.amount),
          amountLak: str(g.amountLak),
          payments: g.count,
        })),
        refunds: {
          count: summary.returns.count,
          refundLak: str(summary.returns.refundLak),
        },
      },
    };
  }
}
