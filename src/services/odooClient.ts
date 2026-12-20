import axios, { AxiosError } from 'axios';
import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'http';
import https from 'https';

const odooHttpsAgent = new https.Agent({
  keepAlive: false,
  maxSockets: 1,
});

const odooHttpAgent = new http.Agent({
  keepAlive: false,
  maxSockets: 1,
});

const odooAxios = axios.create({
  httpAgent: odooHttpAgent,
  httpsAgent: odooHttpsAgent,
  headers: {
    Connection: 'close',
  },
});
import {
  AttachmentInfo,
  CustomerInvoiceSummary,
  CustomerPaymentSummary,
  DownloadedAttachment,
  FieldMappings,
  OdooCredentials,
  OdooModelField,
  OdooWriteErrorType,
  PurchaseOrderSummary,
  SaleOrderLine,
  SalesOrderListItem,
  SaleOrderStockHandoff,
  SafeSaleOrderUpdateResult,
  SalesOrderDetails,
  SalesOrderSummary,
  MoMissingComponent,
  MoStockAvailabilityResult,
} from '../models/types';
import { env } from '../utils/env';
import { sanitizeBaseUrl, extractSoNameFromOrigin } from '../utils/helpers';
import { isBoardProductName, isStockExemptEdgeBandingService } from './boardProductClassifier';
import { isCuttingProductOrWorkOrder } from './workOrderQuantityReconciliationService';
import { selectBestBoardComponent } from './cuttingBoMReconciliationService';
import { findMatchingBoardLog, PoLineCandidate } from './boardLogStockMatcher';
import { getActiveBoardIntakeLogs, getLoadedShopFloorPendingProcesses } from '../models/repositories';

interface OdooErrorResponse {
  name?: string;
  message?: string;
  arguments?: unknown[];
  context?: Record<string, unknown>;
}

interface OdooJsonRpcError {
  code?: number;
  message?: string;
  data?: {
    name?: string;
    message?: string;
    arguments?: unknown[];
  };
}

const MANUFACTURING_PERFORMANCE_START_DATE = '2026-08-05';

interface OdooJsonRpcResponse<T> {
  id?: number | string | null;
  jsonrpc?: string;
  result?: T;
  error?: OdooJsonRpcError;
}

interface SharedOdooWebSession {
  cookie: string;
  context: Record<string, unknown>;
  authenticated: boolean;
  awaitingOtp: boolean;
  csrfToken?: string;
  updatedAt: number;
}

const sharedOdooWebSessions = new Map<string, SharedOdooWebSession>();

let isOdooTrafficPausedFlag = env.ODOO_PAUSE_TRAFFIC === 'true';
let isSchedulerRunActiveFlag = false;

export function isOdooTrafficPaused(): boolean {
  return isOdooTrafficPausedFlag;
}

export function setOdooTrafficPaused(paused: boolean): void {
  isOdooTrafficPausedFlag = paused;
}

export function isSchedulerRunActive(): boolean {
  return isSchedulerRunActiveFlag;
}

export function setSchedulerRunActive(active: boolean): void {
  isSchedulerRunActiveFlag = active;
}

export type OdooRequestPriority = 'high' | 'background';
export type EatScheduledPriorityRole = 'work_hours_high' | 'night_high';
const odooPriorityStorage = new AsyncLocalStorage<OdooRequestPriority>();

/**
 * Operating / work hours in EAT (Africa/Nairobi by default):
 * - Mon–Fri: 08:00–17:00 EAT (8am to 5pm)
 * - Sat:     08:00–15:00 EAT (8am to 3pm)
 * - Sun & outside those hours (5pm–8am EAT): off-hours / night EAT
 */
export function isEatWorkHours(
  now: Date = new Date(),
  timeZone: string = env.APP_TIMEZONE || 'Africa/Nairobi',
): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    hour12: false,
    hourCycle: 'h23',
  }).formatToParts(now);
  const weekday = parts.find((part) => part.type === 'weekday')?.value || '';
  const hour = Number(parts.find((part) => part.type === 'hour')?.value || 0);
  if (weekday === 'Sun') return false;
  return weekday === 'Sat' ? hour >= 8 && hour < 15 : hour >= 8 && hour < 17;
}

/**
 * Resolve scheduled Odoo RPC priority based on EAT work hours vs nighttime:
 * - 'work_hours_high': 'high' during EAT work hours, 'background' at night EAT
 *   (e.g. Confirmed PO → Job Summary checks & freshly attached Job Summary processing)
 * - 'night_high': 'high' at night EAT, 'background' during EAT work hours
 *   (e.g. Scheduled PO Bill Automation)
 */
export function getEatScheduledPriority(
  role: EatScheduledPriorityRole,
  now: Date = new Date(),
  timeZone: string = env.APP_TIMEZONE || 'Africa/Nairobi',
): OdooRequestPriority {
  const workHours = isEatWorkHours(now, timeZone);
  if (role === 'work_hours_high') {
    return workHours ? 'high' : 'background';
  }
  return workHours ? 'background' : 'high';
}

export function runWithOdooPriority<T>(
  priority: OdooRequestPriority,
  fn: () => Promise<T>,
): Promise<T> {
  return odooPriorityStorage.run(priority, fn);
}

interface QueuedOdooTask {
  fn: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  signal?: AbortSignal;
  label?: string;
}

const highPriorityQueue: QueuedOdooTask[] = [];
const backgroundPriorityQueue: QueuedOdooTask[] = [];
let odooQueueWorkerRunning = false;
let activeOdooTaskLabel: string | null = null;
let activeOdooTaskStartedAt = 0;
let lastOdooRequestEndTime = 0;
const ODOO_QUEUE_SAFETY_TIMEOUT_MS = 120_000;
const globalModelFieldsCache = new Map<string, { name: string; field_description?: string } | null>();

export function getOdooQueueStats() {
  return {
    highPending: highPriorityQueue.length,
    backgroundPending: backgroundPriorityQueue.length,
    activeLabel: activeOdooTaskLabel,
    activeElapsedMs: activeOdooTaskStartedAt ? Date.now() - activeOdooTaskStartedAt : 0,
  };
}

async function drainOdooRequestQueue(): Promise<void> {
  if (odooQueueWorkerRunning) {
    return;
  }
  odooQueueWorkerRunning = true;

  try {
    while (highPriorityQueue.length > 0 || backgroundPriorityQueue.length > 0) {
      const task = highPriorityQueue.shift() || backgroundPriorityQueue.shift();
      if (!task) {
        break;
      }

      if (task.signal?.aborted) {
        task.reject(new OdooClientError('Odoo request cancelled before execution.', 499));
        continue;
      }

      if (isOdooTrafficPaused()) {
        task.reject(
          new OdooClientError(
            'Odoo API traffic is currently paused by administrative setting (firewall block / rate limit resolution).',
            429,
          ),
        );
        continue;
      }

      const minIntervalMs = Math.max(0, Number(env.ODOO_RATE_LIMIT_MIN_INTERVAL_MS) || 2500);
      const elapsed = Date.now() - lastOdooRequestEndTime;
      if (minIntervalMs > 0 && elapsed < minIntervalMs) {
        await new Promise((resolve) => setTimeout(resolve, minIntervalMs - elapsed));
      }

      if (task.signal?.aborted) {
        task.reject(new OdooClientError('Odoo request cancelled before execution.', 499));
        continue;
      }

      activeOdooTaskLabel = task.label || 'odoo_rpc';
      activeOdooTaskStartedAt = Date.now();
      let safetyTimer: NodeJS.Timeout | null = null;
      try {
        const result = await Promise.race([
          task.fn(),
          new Promise<never>((_, reject) => {
            safetyTimer = setTimeout(() => {
              reject(
                new OdooClientError(
                  `Odoo queued request (${activeOdooTaskLabel}) exceeded safety timeout of ${ODOO_QUEUE_SAFETY_TIMEOUT_MS}ms.`,
                  504,
                ),
              );
            }, ODOO_QUEUE_SAFETY_TIMEOUT_MS);
            safetyTimer.unref?.();
          }),
        ]);
        task.resolve(result);
      } catch (err) {
        task.reject(err);
      } finally {
        if (safetyTimer) {
          clearTimeout(safetyTimer);
        }
        activeOdooTaskLabel = null;
        activeOdooTaskStartedAt = 0;
        lastOdooRequestEndTime = Date.now();
      }
    }
  } finally {
    odooQueueWorkerRunning = false;
    if (highPriorityQueue.length > 0 || backgroundPriorityQueue.length > 0) {
      void drainOdooRequestQueue();
    }
  }
}

export function enqueueOdooRequest<T>(
  fn: () => Promise<T>,
  options?: { signal?: AbortSignal; priority?: OdooRequestPriority; label?: string },
): Promise<T> {
  if (options?.signal?.aborted) {
    return Promise.reject(new OdooClientError('Odoo request cancelled before execution.', 499));
  }

  const effectivePriority: OdooRequestPriority =
    options?.priority || odooPriorityStorage.getStore() || 'high';

  return new Promise<T>((resolve, reject) => {
    const task: QueuedOdooTask = {
      fn: () => fn(),
      resolve: resolve as (value: unknown) => void,
      reject,
      signal: options?.signal,
      label: options?.label,
    };

    if (effectivePriority === 'background') {
      backgroundPriorityQueue.push(task);
    } else {
      highPriorityQueue.push(task);
    }

    void drainOdooRequestQueue();
  });
}

function parseOdooDateTime(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const parsed = new Date(normalized);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function normalizeProductName(value: string | null | undefined): string {
  return String(value || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isCuttingWorkOrderProductName(value: string | null | undefined): boolean {
  const normalized = normalizeProductName(value);
  return normalized.startsWith('cutting');
}

function isPhysicalInventoryMove(row: {
  reference?: string | null;
  origin?: string | null;
  inventory_id?: [number, string] | false | null;
  is_inventory?: boolean | null;
  location_id?: [number, string] | false | null;
  location_dest_id?: [number, string] | false | null;
}, locationId?: number | null): boolean {
  const reference = normalizeProductName(row.reference);
  const origin = normalizeProductName(row.origin);
  const inventoryMove = Boolean(row.inventory_id) || Boolean(row.is_inventory);
  const referencesPhysicalInventory =
    reference.includes('physical inventory') ||
    origin.includes('physical inventory') ||
    reference.includes('inventory adjustment') ||
    origin.includes('inventory adjustment');

  if (locationId && Array.isArray(row.location_dest_id) && row.location_dest_id[0] !== locationId) {
    return false;
  }

  return inventoryMove || referencesPhysicalInventory;
}

export class OdooClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly payload?: unknown,
  ) {
    super(message);
    this.name = 'OdooClientError';
  }
}

export class OdooClient {
  private readonly timeoutMs = Number(env.REQUEST_TIMEOUT_MS || 30000);
  private readonly maxRateLimitRetries = Math.max(
    0,
    Number(env.ODOO_RATE_LIMIT_RETRIES || 3) || 3,
  );
  private readonly rateLimitRetryBaseMs = Math.max(
    250,
    Number(env.ODOO_RATE_LIMIT_RETRY_BASE_MS || 1500) || 1500,
  );
  private readonly saleOrderReadTimeoutMs = Number(
    env.SALE_ORDER_READ_TIMEOUT_MS || env.REQUEST_TIMEOUT_MS || 60000,
  );
  private readonly attachmentDownloadTimeoutMs = Number(
    env.ATTACHMENT_DOWNLOAD_TIMEOUT_MS || env.REQUEST_TIMEOUT_MS || 60000,
  );
  private readonly baseUrl: string;
  private readonly json2BaseUrl: string;
  private targetCompanyId: number | null = null;
  private webSessionCookie: string | null = null;
  private webSessionContext: Record<string, unknown> = {};
  private webRpcSequence = 0;
  private static readonly sharedRecentSoChatterDedupe = new Map<string, number>();
  private static readonly sharedRecentChatterDedupe = new Map<string, number>();
  private readonly recentSoChatterDedupe = OdooClient.sharedRecentSoChatterDedupe;
  private readonly recentChatterDedupe = OdooClient.sharedRecentChatterDedupe;
  private static verifiedWarehouseCache = new Map<string, { id: number; name: string; code: string; companyId: number; cachedAt: number }>();
  private static readonly TARGET_COMPANY_CACHE_TTL_MS = 60 * 60 * 1000;
  private static readonly targetCompanyIdCache = new Map<string, { id: number; fetchedAt: number }>();
  private static readonly SALE_ORDER_FIELDS_CACHE_TTL_MS = 30 * 60 * 1000;
  private static readonly saleOrderFieldsCache = new Map<string, { fields: OdooModelField[]; fetchedAt: number }>();

  static clearTargetCompanyIdCache(): void {
    OdooClient.targetCompanyIdCache.clear();
  }

  static clearSaleOrderFieldsCache(): void {
    OdooClient.saleOrderFieldsCache.clear();
  }

  constructor(private readonly credentials: OdooCredentials) {
    this.baseUrl = sanitizeBaseUrl(credentials.baseUrl);
    this.json2BaseUrl = `${this.baseUrl}/json/2`;
  }

  private get webSessionKey() {
    return [
      this.baseUrl.toLowerCase(),
      this.credentials.database.trim().toLowerCase(),
      this.credentials.username.trim().toLowerCase(),
    ].join('|');
  }

  async testConnection() {
    const startTime = Date.now();
    let versionResponse;
    try {
      versionResponse = await enqueueOdooRequest(() =>
        odooAxios.get<{ version?: string; version_info?: unknown[] }>(
          `${this.baseUrl}/web/version`,
          {
            timeout: this.timeoutMs,
            validateStatus: () => true,
          },
        ),
      );
    } catch (netErr: any) {
      const code = netErr?.code || 'UNKNOWN_NET_ERROR';
      if (code === 'ECONNREFUSED') {
        throw new OdooClientError(
          `Outbound connection refused (ECONNREFUSED) to ${this.baseUrl}. If running on live hosting/cPanel, your web host's firewall (CSF) may be blocking outbound TCP connections on port 443.`,
          502,
          { code, baseUrl: this.baseUrl },
        );
      }
      if (code === 'ENOTFOUND') {
        throw new OdooClientError(
          `DNS resolution failed (ENOTFOUND) for ${this.baseUrl}. Please check that the URL domain is spelled correctly.`,
          502,
          { code, baseUrl: this.baseUrl },
        );
      }
      if (code === 'ETIMEDOUT') {
        throw new OdooClientError(
          `Connection timed out (ETIMEDOUT) reaching ${this.baseUrl} after ${this.timeoutMs}ms.`,
          504,
          { code, baseUrl: this.baseUrl },
        );
      }
      throw new OdooClientError(
        `Network error (${code}) reaching ${this.baseUrl}: ${netErr?.message || 'Failed to connect'}.`,
        502,
        { code, baseUrl: this.baseUrl },
      );
    }

    const latencyMs = Date.now() - startTime;

    if (versionResponse.status < 200 || versionResponse.status >= 300) {
      throw new OdooClientError(
        `Could not reach ${this.baseUrl}/web/version (HTTP ${versionResponse.status}). Server returned non-200 status.`,
        versionResponse.status,
        versionResponse.data,
      );
    }

    const apiKey = this.credentials.apiKey?.trim() || '';
    if (!apiKey) {
      throw new OdooClientError(
        `No API Key configured. Please paste an Odoo Developer API Key in connection settings.`,
        401,
      );
    }

    let userList: Array<{ id: number; name: string; login: string }> = [];
    try {
      userList = await this.request<Array<{ id: number; name: string; login: string }>>(
        'res.users',
        'search_read',
        {
          domain: [['login', '=', this.credentials.username]],
          fields: ['id', 'name', 'login'],
          limit: 1,
        },
      );
    } catch (authErr: any) {
      const errMessage = authErr instanceof Error ? authErr.message : String(authErr);
      const isAuthIssue = /not authenticated|unauthorized|bearer|access denied|login/i.test(errMessage) || authErr?.status === 401 || authErr?.status === 403;

      let hint = '';
      if (isAuthIssue) {
        hint = ` [Diagnostic Hint]: Authentication failed for user '${this.credentials.username}' on database '${this.credentials.database}'. If 2FA (Two-Factor Authentication) is enabled on this account, regular web passwords will be rejected by Odoo. Generate an API Key under User Profile -> Account Security -> Developer API Keys in Odoo and paste it into Settings.`;
      }

      throw new OdooClientError(
        `Odoo API authentication failed (${errMessage}).${hint}`,
        authErr?.status || 401,
        authErr?.responseData || null,
      );
    }

    return {
      version:
        versionResponse.data?.version ||
        String(versionResponse.data?.version_info?.[0] || 'unknown'),
      user: userList[0] || null,
      latencyMs,
      keyLength: apiKey.length,
    };
  }

  async searchSalesOrders(searchTerm: string, limit = 25, offset = 0): Promise<SalesOrderSummary[]> {
    const trimmed = searchTerm.trim();
    const targetCompanyId = await this.getTargetCompanyId();
    const searchDomain = trimmed
      ? ['|', ['name', 'ilike', trimmed], ['client_order_ref', 'ilike', trimmed]]
      : [];
    const domain = targetCompanyId
      ? [['company_id', '=', targetCompanyId], ...searchDomain]
      : searchDomain;

    return this.request<SalesOrderSummary[]>('sale.order', 'search_read', {
      domain,
      fields: [
        'id',
        'name',
        'company_id',
        'partner_id',
        'date_order',
        'amount_total',
        'currency_id',
        'state',
        'user_id',
        'create_uid',
        'client_order_ref',
      ],
      limit,
      offset,
      order: 'date_order desc, id desc',
    });
  }

  async getConfirmedSalesOrdersSince(
    confirmedFromDate: string,
    limit = 50,
    timeoutMs = 40000,
  ): Promise<SalesOrderSummary[]> {
    const targetCompanyId = await this.getTargetCompanyId();
    return this.request<SalesOrderSummary[]>(
      'sale.order',
      'search_read',
      {
        domain: [
          ['company_id', '=', targetCompanyId],
          ['state', 'in', ['sale', 'done']],
          ['date_order', '>=', confirmedFromDate],
        ],
        fields: [
          'id',
          'name',
          'company_id',
          'partner_id',
          'date_order',
          'amount_total',
          'currency_id',
          'state',
          'user_id',
          'create_uid',
          'client_order_ref',
        ],
        limit,
        order: 'date_order desc, id desc',
      },
      { timeoutMs },
    );
  }

  async searchCustomerInvoicesSince(
    fromDate: string,
    limit = 500,
  ): Promise<CustomerInvoiceSummary[]> {
    const targetCompanyId = await this.getTargetCompanyId();
    const fromDay = fromDate.slice(0, 10);

    return this.request<CustomerInvoiceSummary[]>('account.move', 'search_read', {
      domain: [
        ['company_id', '=', targetCompanyId],
        ['move_type', 'in', ['out_invoice', 'out_receipt']],
        ['state', '=', 'posted'],
        ['invoice_date', '>=', fromDay],
      ],
      fields: [
        'id',
        'name',
        'ref',
        'company_id',
        'partner_id',
        'invoice_date',
        'date',
        'amount_total',
        'amount_residual',
        'currency_id',
        'state',
        'move_type',
        'payment_state',
      ],
      limit,
      order: 'invoice_date desc, id desc',
    });
  }

  async searchInboundCustomerPaymentsSince(
    fromDate: string,
    limit = 500,
  ): Promise<CustomerPaymentSummary[]> {
    const targetCompanyId = await this.getTargetCompanyId();
    const fromDay = fromDate.slice(0, 10);
    const baseFields = [
      'id',
      'name',
      'company_id',
      'partner_id',
      'date',
      'amount',
      'currency_id',
      'state',
      'payment_type',
      'partner_type',
    ];
    const optionalFields = await this.getModelFields('account.payment', [
      'ref',
      'reconciled_invoice_ids',
      'paid_by',
    ])
      .then((fields) => fields.map((field) => field.name))
      .catch(() => []);

    return this.request<CustomerPaymentSummary[]>('account.payment', 'search_read', {
      domain: [
        ['company_id', '=', targetCompanyId],
        ['payment_type', '=', 'inbound'],
        ['partner_type', '=', 'customer'],
        ['state', 'in', ['posted', 'in_process', 'paid']],
        ['date', '>=', fromDay],
      ],
      fields: [...baseFields, ...optionalFields],
      limit,
      order: 'date desc, id desc',
    });
  }

  async searchPurchaseOrders(options: {
    searchTerm?: string;
    fromDate?: string;
    toDate?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<Array<PurchaseOrderSummary & { partner_ref?: string | null }>> {
    const trimmed = String(options.searchTerm || '').trim();
    const targetCompanyId = await this.getTargetCompanyId();
    const domain: unknown[] = [['company_id', '=', targetCompanyId]];

    if (options.fromDate) {
      domain.push(['date_order', '>=', options.fromDate]);
    }
    if (options.toDate) {
      domain.push(['date_order', '<=', options.toDate]);
    }
    if (trimmed) {
      domain.push(
        '|',
        '|',
        ['name', 'ilike', trimmed],
        ['partner_ref', 'ilike', trimmed],
        ['partner_id', 'ilike', trimmed],
      );
    }

    return this.request<Array<PurchaseOrderSummary & { partner_ref?: string | null }>>(
      'purchase.order',
      'search_read',
      {
        domain,
        fields: [
          'id',
          'name',
          'state',
          'date_order',
          'amount_total',
          'amount_untaxed',
          'partner_id',
          'currency_id',
          'invoice_status',
          'user_id',
          'picking_ids',
          'partner_ref',
        ],
        limit: options.limit || 25,
        offset: options.offset || 0,
        order: 'date_order desc, id desc',
      },
    );
  }

  async getSaleOrder(orderId: number): Promise<SalesOrderDetails> {
    const targetCompanyId = await this.getTargetCompanyId();
    const records = await this.request<SalesOrderDetails[]>(
      'sale.order',
      'read',
      {
        ids: [orderId],
        fields: [
          'id',
          'name',
          'company_id',
          'partner_id',
          'date_order',
          'amount_total',
          'currency_id',
          'state',
          'user_id',
          'create_uid',
          'client_order_ref',
          'note',
          'validity_date',
        ],
      },
      {
        timeoutMs: this.saleOrderReadTimeoutMs,
      },
    );

    const order = records[0];

    if (!order) {
      throw new OdooClientError(`Sales Order ${orderId} was not found.`);
    }

    const orderCompanyId = Array.isArray(order.company_id) ? order.company_id[0] : null;

    if (orderCompanyId !== targetCompanyId) {
      throw new OdooClientError(
        `Sales Order ${orderId} does not belong to ${env.ODOO_TARGET_COMPANY_NAME}.`,
      );
    }

    return order;
  }

  async getAttachments(orderId: number): Promise<AttachmentInfo[]> {
    const attachmentFields = ['id', 'name', 'mimetype', 'create_date', 'write_date', 'file_size'];
    const directAttachments = await this.request<AttachmentInfo[]>('ir.attachment', 'search_read', {
      domain: [
        ['res_model', '=', 'sale.order'],
        ['res_id', '=', orderId],
      ],
      fields: attachmentFields,
      limit: 200,
      order: 'write_date desc, create_date desc, id desc',
    });

    let chatterAttachments: AttachmentInfo[] = [];

    try {
      const messages = await this.request<Array<{ id: number }>>('mail.message', 'search_read', {
        domain: [
          ['model', '=', 'sale.order'],
          ['res_id', '=', orderId],
        ],
        fields: ['id'],
        limit: 500,
        order: 'id desc',
      });
      const messageIds = messages.map((message) => message.id).filter(Boolean);

      if (messageIds.length > 0) {
        chatterAttachments = await this.request<AttachmentInfo[]>('ir.attachment', 'search_read', {
          domain: [
            ['res_model', '=', 'mail.message'],
            ['res_id', 'in', messageIds],
          ],
          fields: attachmentFields,
          limit: 200,
          order: 'write_date desc, create_date desc, id desc',
        });
      }
    } catch (error) {
      console.warn(
        '[odoo] Could not load chatter attachments for sale.order.',
        error instanceof Error ? error.message : error,
      );
    }

    const byId = new Map<number, AttachmentInfo>();
    [...directAttachments, ...chatterAttachments].forEach((attachment) => {
      byId.set(attachment.id, attachment);
    });

    return [...byId.values()].sort((left, right) => {
      const leftDate = new Date(left.write_date || left.create_date || 0).getTime();
      const rightDate = new Date(right.write_date || right.create_date || 0).getTime();

      if (leftDate !== rightDate) {
        return rightDate - leftDate;
      }

      return right.id - left.id;
    });
  }

  async getAttachmentsForSaleOrders(orderIds: number[]): Promise<Map<number, AttachmentInfo[]>> {
    const result = new Map<number, AttachmentInfo[]>();
    const ids = [...new Set(orderIds.filter((id) => Number.isInteger(id) && id > 0))];
    ids.forEach((id) => result.set(id, []));
    if (ids.length === 0) {
      return result;
    }

    const attachmentFields = ['id', 'name', 'mimetype', 'create_date', 'write_date', 'file_size', 'res_model', 'res_id'];
    const directAttachments = await this.request<Array<AttachmentInfo & { res_model?: string; res_id?: number }>>(
      'ir.attachment',
      'search_read',
      {
        domain: [
          ['res_model', '=', 'sale.order'],
          ['res_id', 'in', ids],
        ],
        fields: attachmentFields,
        limit: Math.max(200, ids.length * 200),
        order: 'write_date desc, create_date desc, id desc',
      },
    );

    directAttachments.forEach((attachment) => {
      if (attachment.res_id && result.has(attachment.res_id)) {
        result.get(attachment.res_id)!.push(attachment);
      }
    });

    try {
      const messages = await this.request<Array<{ id: number; res_id?: number }>>('mail.message', 'search_read', {
        domain: [
          ['model', '=', 'sale.order'],
          ['res_id', 'in', ids],
        ],
        fields: ['id', 'res_id'],
        limit: Math.max(500, ids.length * 500),
        order: 'id desc',
      });
      const messageToOrder = new Map(messages.filter((message) => message.res_id).map((message) => [message.id, message.res_id!]));
      const messageIds = [...messageToOrder.keys()];
      if (messageIds.length > 0) {
        const chatterAttachments = await this.request<Array<AttachmentInfo & { res_id?: number }>>('ir.attachment', 'search_read', {
          domain: [
            ['res_model', '=', 'mail.message'],
            ['res_id', 'in', messageIds],
          ],
          fields: attachmentFields,
          limit: Math.max(200, ids.length * 200),
          order: 'write_date desc, create_date desc, id desc',
        });
        chatterAttachments.forEach((attachment) => {
          const orderId = attachment.res_id ? messageToOrder.get(attachment.res_id) : undefined;
          if (orderId && result.has(orderId)) {
            result.get(orderId)!.push(attachment);
          }
        });
      }
    } catch (error) {
      console.warn('[odoo] Could not load sale.order chatter attachments in bulk.', error instanceof Error ? error.message : error);
    }

    result.forEach((attachments, orderId) => {
      const byId = new Map<number, AttachmentInfo>();
      attachments.forEach((attachment) => byId.set(attachment.id, attachment));
      result.set(orderId, [...byId.values()].sort((left, right) => {
        const leftDate = new Date(left.write_date || left.create_date || 0).getTime();
        const rightDate = new Date(right.write_date || right.create_date || 0).getTime();
        return rightDate !== leftDate ? rightDate - leftDate : right.id - left.id;
      }));
    });

    return result;
  }

  async getAttachmentRecord(attachmentId: number): Promise<{
    id: number;
    name: string;
    res_model: string;
    res_id: number;
    mimetype: string;
  } | null> {
    const records = await this.request<Array<{
      id: number;
      name: string;
      res_model: string;
      res_id: number;
      mimetype: string;
    }>>('ir.attachment', 'search_read', {
      domain: [['id', '=', attachmentId]],
      fields: ['id', 'name', 'res_model', 'res_id', 'mimetype'],
      limit: 1,
    });
    return records[0] || null;
  }

  async getMailMessageTarget(messageId: number): Promise<{
    id: number;
    model: string;
    res_id: number;
    record_name?: string | null;
  } | null> {
    const records = await this.request<
      Array<{
        id: number;
        model?: string | null;
        res_id?: number | null;
        record_name?: string | null;
      }>
    >('mail.message', 'read', {
      ids: [messageId],
      fields: ['id', 'model', 'res_id', 'record_name'],
    });

    const record = records[0];
    if (!record || !record.model || !record.res_id) {
      return null;
    }

    return {
      id: record.id,
      model: record.model,
      res_id: record.res_id,
      record_name: record.record_name || null,
    };
  }

  async downloadAttachment(attachmentId: number): Promise<DownloadedAttachment> {
    const records = await this.request<
      Array<{
        id: number;
        name: string;
        mimetype?: string | null;
        file_size?: number | null;
        datas?: string | null;
      }>
    >(
      'ir.attachment',
      'read',
      {
        ids: [attachmentId],
        fields: ['name', 'mimetype', 'file_size', 'datas'],
      },
      {
        timeoutMs: this.attachmentDownloadTimeoutMs,
      },
    );

    const attachment = records[0];

    if (!attachment) {
      throw new OdooClientError(`Attachment ${attachmentId} was not found.`);
    }

    if (!attachment.datas) {
      throw new OdooClientError(
        `Attachment ${attachment.name} did not return binary data. Confirm the Odoo user has access to ir.attachment datas.`,
      );
    }

    return {
      id: attachment.id,
      name: attachment.name,
      mimetype: attachment.mimetype || null,
      fileSize: attachment.file_size || null,
      content: Buffer.from(attachment.datas, 'base64'),
    };
  }

  async updateSaleOrder(orderId: number, data: Record<string, unknown>) {
    return this.request<boolean>('sale.order', 'write', {
      ids: [orderId],
      vals: data,
    });
  }

  async getSaleOrderFields(options?: { forceRefresh?: boolean }): Promise<OdooModelField[]> {
    const cacheKey = `${this.baseUrl.toLowerCase()}|${this.credentials.database.trim().toLowerCase()}`;
    if (!options?.forceRefresh) {
      const cached = OdooClient.saleOrderFieldsCache.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < OdooClient.SALE_ORDER_FIELDS_CACHE_TTL_MS) {
        return [...cached.fields];
      }
    }

    const response = await this.request<
      Record<
        string,
        {
          string?: string;
          type?: string;
        }
      >
    >('sale.order', 'fields_get', {
      attributes: ['string', 'type'],
    });

    const fields = Object.entries(response)
      .map(([name, field]) => ({
        name,
        label: field.string || name,
        type: field.type || 'unknown',
      }))
      .sort((left, right) => left.label.localeCompare(right.label) || left.name.localeCompare(right.name));

    OdooClient.saleOrderFieldsCache.set(cacheKey, {
      fields,
      fetchedAt: Date.now(),
    });

    return [...fields];
  }

  async readSaleOrderFields(
    orderId: number,
    fieldNames: string[],
  ): Promise<Record<string, unknown>> {
    const uniqueFieldNames = [...new Set(fieldNames.map((fieldName) => fieldName.trim()).filter(Boolean))];

    if (uniqueFieldNames.length === 0) {
      return {};
    }

    const records = await this.request<Array<Record<string, unknown>>>(
      'sale.order',
      'read',
      {
        ids: [orderId],
        fields: uniqueFieldNames,
      },
      {
        timeoutMs: this.saleOrderReadTimeoutMs,
      },
    );

    return records[0] || {};
  }

  async getSaleOrderStockHandoff(
    orderId: number,
    mappings: FieldMappings,
  ): Promise<SaleOrderStockHandoff> {
    const targetCompanyId = await this.getTargetCompanyId();
    const fieldNames = [
      'id',
      'name',
      'company_id',
      mappings.edgeJsonField,
      mappings.previousJsonField,
      mappings.signatureField,
      mappings.stockSignatureField,
      mappings.stockProcessedField,
      mappings.deltaJsonField,
      mappings.logField,
    ].filter(Boolean);
    const records = await this.request<Array<Record<string, unknown>>>(
      'sale.order',
      'read',
      {
        ids: [orderId],
        fields: [...new Set(fieldNames)],
      },
      {
        timeoutMs: this.saleOrderReadTimeoutMs,
      },
    );
    const order = records[0];
    if (!order) {
      throw new OdooClientError(`Sales Order ${orderId} was not found in Odoo.`);
    }
    const companyId = Array.isArray(order.company_id) ? order.company_id[0] : null;
    if (companyId !== targetCompanyId) {
      throw new OdooClientError(
        `Sales Order ${String(order.name || orderId)} does not belong to target company "${env.ODOO_TARGET_COMPANY_NAME}".`,
      );
    }

    return {
      orderId: Number(order.id),
      orderName: String(order.name || ''),
      edgeJson: String(order[mappings.edgeJsonField] || ''),
      previousJson: String(order[mappings.previousJsonField] || ''),
      signature: String(order[mappings.signatureField] || ''),
      stockSignature: String(order[mappings.stockSignatureField] || ''),
      stockProcessed: Boolean(order[mappings.stockProcessedField]),
      stockAdjustmentInputJson: String(order[mappings.deltaJsonField] || ''),
      processingLog: String(order[mappings.logField] || ''),
    };
  }

  async getSaleOrderStockHandoffs(orderIds: number[], mappings: FieldMappings): Promise<Map<number, SaleOrderStockHandoff>> {
    const result = new Map<number, SaleOrderStockHandoff>();
    const ids = [...new Set(orderIds.filter((id) => Number.isInteger(id) && id > 0))];
    if (ids.length === 0) {
      return result;
    }
    const targetCompanyId = await this.getTargetCompanyId();
    const fieldNames = [
      'id', 'name', 'company_id', mappings.edgeJsonField, mappings.previousJsonField,
      mappings.signatureField, mappings.stockSignatureField, mappings.stockProcessedField,
      mappings.deltaJsonField, mappings.logField,
    ].filter(Boolean);
    const orders = await this.request<Array<Record<string, unknown>>>('sale.order', 'read', {
      ids,
      fields: [...new Set(fieldNames)],
    }, { timeoutMs: this.saleOrderReadTimeoutMs });
    orders.forEach((order) => {
      const orderId = Number(order.id);
      const companyId = Array.isArray(order.company_id) ? order.company_id[0] : null;
      if (!orderId || companyId !== targetCompanyId) {
        return;
      }
      result.set(orderId, {
        orderId,
        orderName: String(order.name || ''),
        edgeJson: String(order[mappings.edgeJsonField] || ''),
        previousJson: String(order[mappings.previousJsonField] || ''),
        signature: String(order[mappings.signatureField] || ''),
        stockSignature: String(order[mappings.stockSignatureField] || ''),
        stockProcessed: Boolean(order[mappings.stockProcessedField]),
        stockAdjustmentInputJson: String(order[mappings.deltaJsonField] || ''),
        processingLog: String(order[mappings.logField] || ''),
      });
    });
    return result;
  }

  async getSaleOrderLines(orderId: number): Promise<SaleOrderLine[]> {
    return this.request<SaleOrderLine[]>('sale.order.line', 'search_read', {
      domain: [['order_id', '=', orderId]],
      fields: ['id', 'name', 'product_id', 'product_uom_qty', 'price_subtotal', 'price_total', 'display_type'],
      limit: 500,
      order: 'id asc',
    });
  }

  async getManufacturingOrdersBySaleLineId(saleLineId: number): Promise<
    Array<{
      id: number;
      name: string;
      state: string;
      date_start?: string | null;
      date_finished?: string | null;
      write_date?: string | null;
      create_date?: string | null;
    }>
  > {
    return this.request<
      Array<{
        id: number;
        name: string;
        state: string;
        date_start?: string | null;
        date_finished?: string | null;
        write_date?: string | null;
        create_date?: string | null;
      }>
    >('mrp.production', 'search_read', {
      domain: [['sale_line_id', '=', saleLineId]],
      fields: ['id', 'name', 'state', 'date_start', 'date_finished', 'write_date', 'create_date'],
      limit: 50,
      order: 'id desc',
    });
  }

  async getProductVariant(productId: number): Promise<{
    id: number;
    name: string;
    display_name: string;
    product_tmpl_id?: [number, string] | false | null;
  } | null> {
    const products = await this.request<
      Array<{
        id: number;
        name: string;
        display_name: string;
        product_tmpl_id?: [number, string] | false | null;
      }>
    >('product.product', 'read', {
      ids: [productId],
      fields: ['id', 'name', 'display_name', 'product_tmpl_id'],
    });

    return products[0] || null;
  }

  async getProductVariantsByTemplate(templateId: number): Promise<
    Array<{
      id: number;
      name: string;
      display_name: string;
      product_tmpl_id?: [number, string] | false | null;
    }>
  > {
    return this.request<
      Array<{
        id: number;
        name: string;
        display_name: string;
        product_tmpl_id?: [number, string] | false | null;
      }>
    >('product.product', 'search_read', {
      domain: [['product_tmpl_id', '=', templateId]],
      fields: ['id', 'name', 'display_name', 'product_tmpl_id'],
      limit: 200,
      order: 'id asc',
    });
  }

  async getBomCandidatesForProduct(productId: number, templateId: number): Promise<
    Array<{
      id: number;
      product_id?: [number, string] | false | null;
      product_tmpl_id?: [number, string] | false | null;
      company_id?: [number, string] | false | null;
      active?: boolean;
    }>
  > {
    const targetCompanyId = await this.getTargetCompanyId();
    return this.request<
      Array<{
        id: number;
        product_id?: [number, string] | false | null;
        product_tmpl_id?: [number, string] | false | null;
        company_id?: [number, string] | false | null;
        active?: boolean;
      }>
    >('mrp.bom', 'search_read', {
      domain: [
        ['active', '=', true],
        '|',
        ['company_id', '=', false],
        ['company_id', '=', targetCompanyId],
        '|',
        ['product_id', '=', productId],
        ['product_tmpl_id', '=', templateId],
      ],
      fields: ['id', 'product_id', 'product_tmpl_id', 'company_id', 'active'],
      limit: 50,
      order: 'sequence asc, id asc',
    });
  }

  async getBomLines(bomId: number): Promise<
    Array<{
      id: number;
      product_id?: [number, string] | false | null;
      product_tmpl_id?: [number, string] | false | null;
      product_qty?: number | null;
    }>
  > {
    return this.request<
      Array<{
        id: number;
        product_id?: [number, string] | false | null;
        product_tmpl_id?: [number, string] | false | null;
        product_qty?: number | null;
      }>
    >('mrp.bom.line', 'search_read', {
      domain: [['bom_id', '=', bomId]],
      fields: ['id', 'product_id', 'product_tmpl_id', 'product_qty'],
      limit: 500,
      order: 'id asc',
    });
  }

  async getStockLocationById(locationId: number): Promise<{ id: number; complete_name?: string; name: string } | null> {
    const locations = await this.request<
      Array<{ id: number; complete_name?: string; name: string }>
    >('stock.location', 'read', {
      ids: [locationId],
      fields: ['id', 'name', 'complete_name'],
    });

    return locations[0] || null;
  }

  async findStockLocationsByName(name: string): Promise<
    Array<{ id: number; complete_name?: string; name: string }>
  > {
    return this.request<Array<{ id: number; complete_name?: string; name: string }>>(
      'stock.location',
      'search_read',
      {
        domain: ['|', ['name', '=', name], ['complete_name', '=', name]],
        fields: ['id', 'name', 'complete_name'],
        limit: 25,
        order: 'id asc',
      },
    );
  }

  async getStockQuants(productId: number, locationId: number): Promise<Array<{ id: number; quantity: number | null }>> {
    return this.request<Array<{ id: number; quantity: number | null }>>('stock.quant', 'search_read', {
      domain: [
        ['product_id', '=', productId],
        ['location_id', '=', locationId],
      ],
      fields: ['id', 'quantity'],
      limit: 25,
      order: 'id asc',
    });
  }

  async adjustStockAtLocation(
    productId: number,
    locationId: number,
    targetQuantity: number,
  ): Promise<void> {
    const quants = await this.getStockQuants(productId, locationId);

    if (quants.length > 1) {
      throw new OdooClientError(
        `Multiple stock quants were found for product ${productId} at location ${locationId}.`,
      );
    }

    let quantId = quants[0]?.id;

    if (!quantId) {
      quantId = await this.createRecord('stock.quant', {
        product_id: productId,
        location_id: locationId,
        inventory_quantity: targetQuantity,
      });
    } else {
      await this.writeRecord('stock.quant', [quantId], {
        inventory_quantity: targetQuantity,
      });
    }

    await this.callRecordMethod('stock.quant', 'action_apply_inventory', [quantId]);
  }

  async safeUpdateSaleOrder(
    orderId: number,
    payload: Record<string, unknown>,
    availableFields?: OdooModelField[],
  ): Promise<SafeSaleOrderUpdateResult> {
    const resolvedFields = availableFields || (await this.getSaleOrderFields());
    const validFieldNames = new Set(resolvedFields.map((field) => field.name));
    const filteredPayload: Record<string, unknown> = {};
    const skippedFields: SafeSaleOrderUpdateResult['skippedFields'] = [];

    Object.entries(payload).forEach(([fieldName, value]) => {
      if (!validFieldNames.has(fieldName)) {
        skippedFields.push({
          name: fieldName,
          reason: 'Field does not exist in Odoo or is not accessible.',
        });
        return;
      }

      filteredPayload[fieldName] = value;
    });

    const sentFields = Object.keys(filteredPayload);
    const warnings =
      skippedFields.length > 0
        ? ['Some fields were skipped because they do not exist in Odoo.']
        : [];

    if (sentFields.length === 0) {
      return {
        success: true,
        message:
          skippedFields.length > 0
            ? 'Some fields were skipped because they do not exist in Odoo.'
            : 'No valid sale.order fields were available to update.',
        sentFields,
        skippedFields,
        warnings,
      };
    }

    try {
      await this.updateSaleOrder(orderId, filteredPayload);

      return {
        success: true,
        message:
          skippedFields.length > 0
            ? 'Sale Order updated. Some fields were skipped because they do not exist in Odoo.'
            : 'Sale Order updated successfully.',
        sentFields,
        skippedFields,
        warnings,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Odoo update failed.';

      return {
        success: false,
        message,
        sentFields: [],
        skippedFields,
        warnings,
        errorType: this.classifyWriteError(error),
      };
    }
  }

  async postChatterMessage(orderId: number, message: string) {
    this.recordSoChatterDedupe(orderId, message);
    return this.request<number>('sale.order', 'message_post', {
      ids: [orderId],
      body: message,
      body_is_html: true,
      message_type: 'comment',
      subtype_xmlid: 'mail.mt_note',
    });
  }

  async postChatterAlert(orderId: number, message: string, partnerIds: number[] = []) {
    this.recordSoChatterDedupe(orderId, message);
    return this.request<number>('sale.order', 'message_post', {
      ids: [orderId],
      body: message,
      body_is_html: true,
      message_type: 'comment',
      subtype_xmlid: 'mail.mt_comment',
      partner_ids: partnerIds,
    });
  }

  async findUserByLoginOrEmail(loginOrEmail: string): Promise<{
    id: number;
    name: string;
    login: string;
    partnerId: number | null;
    partnerName: string;
  } | null> {
    const value = loginOrEmail.trim();
    if (!value) {
      return null;
    }

    const users = await this.request<
      Array<{
        id: number;
        name: string;
        login: string;
        partner_id?: [number, string] | false | null;
      }>
    >('res.users', 'search_read', {
      domain: ['|', ['login', '=', value], ['email', '=', value]],
      fields: ['id', 'name', 'login', 'partner_id'],
      limit: 2,
    });

    if (users.length !== 1) {
      return null;
    }

    const user = users[0];
    return {
      id: user.id,
      name: user.name,
      login: user.login,
      partnerId: Array.isArray(user.partner_id) ? user.partner_id[0] : null,
      partnerName: Array.isArray(user.partner_id) ? user.partner_id[1] : '',
    };
  }

  async findUserByNameLoginOrEmail(value: string): Promise<{
    id: number;
    name: string;
    login: string;
    partnerId: number | null;
    partnerName: string;
  } | null> {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    const users = await this.request<
      Array<{
        id: number;
        name: string;
        login: string;
        partner_id?: [number, string] | false | null;
      }>
    >('res.users', 'search_read', {
      domain: ['|', '|', ['login', '=', trimmed], ['email', '=', trimmed], ['name', '=', trimmed]],
      fields: ['id', 'name', 'login', 'partner_id'],
      limit: 2,
    });

    if (users.length !== 1) {
      return null;
    }

    const user = users[0];
    return {
      id: user.id,
      name: user.name,
      login: user.login,
      partnerId: Array.isArray(user.partner_id) ? user.partner_id[0] : null,
      partnerName: Array.isArray(user.partner_id) ? user.partner_id[1] : '',
    };
  }

  async getModelFields(
    modelName: string,
    fieldNames: string[],
    options?: { signal?: AbortSignal },
  ) {
    if (fieldNames.length === 0) {
      return [];
    }

    const cachedResults: Array<{ name: string; field_description?: string }> = [];
    const missingFieldNames: string[] = [];

    for (const name of fieldNames) {
      const cacheKey = `${modelName}:${name}`;
      if (globalModelFieldsCache.has(cacheKey)) {
        const cached = globalModelFieldsCache.get(cacheKey);
        if (cached) {
          cachedResults.push(cached);
        }
      } else {
        missingFieldNames.push(name);
      }
    }

    if (missingFieldNames.length === 0) {
      return cachedResults;
    }

    const fetched = await this.request<Array<{ name: string; field_description?: string }>>(
      'ir.model.fields',
      'search_read',
      {
        domain: [
          ['model', '=', modelName],
          ['name', 'in', missingFieldNames],
        ],
        fields: ['name', 'field_description'],
        limit: missingFieldNames.length,
      },
      options?.signal ? { signal: options.signal } : undefined,
    ).catch((err) => {
      if (options?.signal?.aborted) {
        throw err;
      }
      return [] as Array<{ name: string; field_description?: string }>;
    });

    const fetchedMap = new Map(fetched.map((field) => [field.name, field]));
    for (const name of missingFieldNames) {
      const cacheKey = `${modelName}:${name}`;
      const fieldData = fetchedMap.get(name) || null;
      globalModelFieldsCache.set(cacheKey, fieldData);
      if (fieldData) {
        cachedResults.push(fieldData);
      }
    }

    return cachedResults;
  }

  async createRecord(
    model: string,
    values: Record<string, unknown>,
    context: Record<string, unknown> = {},
  ): Promise<number> {
    const result = await this.request<unknown>(model, 'create', {
      vals_list: [values],
      ...(Object.keys(context).length > 0 ? { context } : {}),
    });
    const rawId = Array.isArray(result)
      ? result[0]
      : result && typeof result === 'object' && 'id' in result
        ? (result as { id: unknown }).id
        : result;
    const recordId = Number(rawId);
    if (!Number.isSafeInteger(recordId) || recordId <= 0) {
      throw new OdooClientError(`Odoo did not return a valid ID after creating ${model}.`);
    }
    return recordId;
  }

  async writeRecord(
    model: string,
    ids: number[],
    values: Record<string, unknown>,
    context: Record<string, unknown> = {},
  ): Promise<boolean> {
    return this.request<boolean>(model, 'write', {
      ids,
      vals: values,
      ...(Object.keys(context).length > 0 ? { context } : {}),
    });
  }

  async unlinkRecords(model: string, ids: number[]): Promise<boolean> {
    if (ids.length === 0) return true;
    return this.request<boolean>(model, 'unlink', { ids });
  }

  async setManufacturingOrderPlanDate(moId: number, planDate: string): Promise<boolean> {
    return this.writeRecord('mrp.production', [moId], {
      date_deadline: planDate,
    });
  }

  async searchReadRecords<T>(
    model: string,
    options: {
      domain?: unknown[];
      fields?: string[];
      limit?: number;
      offset?: number;
      order?: string;
      context?: Record<string, unknown>;
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<T[]> {
    const requestOptions =
      options.timeoutMs || options.signal
        ? { timeoutMs: options.timeoutMs, signal: options.signal }
        : undefined;
    return this.request<T[]>(
      model,
      'search_read',
      {
        domain: options.domain || [],
        fields: options.fields || [],
        limit: options.limit,
        offset: options.offset,
        order: options.order,
        context: options.context,
      },
      requestOptions,
    );
  }

  async searchCountRecords(
    model: string,
    domain: unknown[] = [],
    options?: { signal?: AbortSignal },
  ): Promise<number> {
    return this.request<number>(
      model,
      'search_count',
      {
        domain,
      },
      options?.signal ? { signal: options.signal } : undefined,
    );
  }

  async readRecords<T>(model: string, ids: number[], fields: string[]): Promise<T[]> {
    if (ids.length === 0) {
      return [];
    }

    return this.request<T[]>(model, 'read', {
      ids,
      fields,
    });
  }

  private getChatterMessageHash(message: string): string {
    const plain = (message || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    return plain.slice(0, 300);
  }

  async hasModelChatterMessage(
    model: string,
    recordId: number,
    textSnippet: string,
  ): Promise<boolean> {
    try {
      const cleanSnippet = textSnippet.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (!cleanSnippet) return false;
      const messages = await this.searchReadRecords<{ id: number }>('mail.message', {
        domain: [
          ['model', '=', model],
          ['res_id', '=', recordId],
          ['body', 'ilike', cleanSnippet.slice(0, 100)],
        ],
        fields: ['id'],
        limit: 1,
      });
      return Array.isArray(messages) && messages.length > 0;
    } catch {
      return false;
    }
  }

  isChatterDuplicate(model: string, recordId: number, message: string, windowMs = 120_000): boolean {
    const now = Date.now();
    this.cleanOldChatterDedupe(now, windowMs);
    const key = `${model}:${recordId}:${this.getChatterMessageHash(message)}`;
    const lastPosted = this.recentChatterDedupe.get(key) || (model === 'sale.order' ? this.recentSoChatterDedupe.get(`${recordId}:${this.getChatterMessageHash(message)}`) : undefined);
    if (lastPosted && (now - lastPosted) < windowMs) {
      return true;
    }
    return false;
  }

  recordChatterDedupe(model: string, recordId: number, message: string): void {
    const now = Date.now();
    const key = `${model}:${recordId}:${this.getChatterMessageHash(message)}`;
    this.recentChatterDedupe.set(key, now);
    if (model === 'sale.order') {
      this.recentSoChatterDedupe.set(`${recordId}:${this.getChatterMessageHash(message)}`, now);
    }
  }

  private cleanOldChatterDedupe(now: number, windowMs = 120_000): void {
    for (const [key, timestamp] of this.recentChatterDedupe.entries()) {
      if (now - timestamp > windowMs) {
        this.recentChatterDedupe.delete(key);
      }
    }
  }

  private isSoChatterDuplicate(soId: number, message: string): boolean {
    return this.isChatterDuplicate('sale.order', soId, message, 120_000);
  }

  private recordSoChatterDedupe(soId: number, message: string): void {
    this.recordChatterDedupe('sale.order', soId, message);
  }

  private cleanOldSoChatterDedupe(now: number): void {
    this.cleanOldChatterDedupe(now, 120_000);
  }

  private async crossPostChatterToRelatedSalesOrder(
    model: 'mrp.production' | 'purchase.order',
    recordId: number,
    message: string,
    partnerIds?: number[],
    options?: {
      dedupeSnippet?: string;
      checkExisting?: boolean;
    },
  ): Promise<void> {
    const targetCompanyId = await this.getTargetCompanyIdValue();
    let soName: string | null = null;
    let sourceDocName = `#${recordId}`;

    if (model === 'mrp.production') {
      const records = await this.readRecords<{ id: number; name?: string; origin?: string | false }>(
        'mrp.production',
        [recordId],
        ['name', 'origin'],
      );
      const mo = records[0];
      if (!mo || !mo.origin) return;
      if (mo.name) sourceDocName = mo.name;
      soName = extractSoNameFromOrigin(mo.origin);
      if (!soName && mo.origin.includes('MO')) {
        const parentMos = await this.searchReadRecords<{ id: number; origin?: string | false }>(
          'mrp.production',
          {
            domain: [
              ['company_id', '=', targetCompanyId],
              ['name', '=', mo.origin.trim()],
            ],
            fields: ['origin'],
            limit: 1,
          },
        );
        if (parentMos[0]?.origin) {
          soName = extractSoNameFromOrigin(parentMos[0].origin);
        }
      }
    } else if (model === 'purchase.order') {
      const records = await this.readRecords<{ id: number; name?: string; origin?: string | false }>(
        'purchase.order',
        [recordId],
        ['name', 'origin'],
      );
      const po = records[0];
      if (!po || !po.origin) return;
      if (po.name) sourceDocName = po.name;
      soName = extractSoNameFromOrigin(po.origin);
      if (!soName && po.origin.includes('MO')) {
        const linkedMos = await this.searchReadRecords<{ id: number; origin?: string | false }>(
          'mrp.production',
          {
            domain: [
              ['company_id', '=', targetCompanyId],
              ['name', '=', po.origin.trim()],
            ],
            fields: ['origin'],
            limit: 1,
          },
        );
        if (linkedMos[0]?.origin) {
          soName = extractSoNameFromOrigin(linkedMos[0].origin);
        }
      }
    }

    if (!soName) return;

    const salesOrders = await this.searchReadRecords<{ id: number; name: string }>(
      'sale.order',
      {
        domain: [
          ['company_id', '=', targetCompanyId],
          ['name', '=', soName],
        ],
        fields: ['id', 'name'],
        limit: 1,
      },
    );
    const so = salesOrders[0];
    if (!so || !so.id) return;

    if (this.isSoChatterDuplicate(so.id, message)) {
      return;
    }

    const sourceLabel = model === 'mrp.production' ? 'Manufacturing Order' : 'Purchase Order';
    const crossPostHtml =
      `<div style="font-size:12px;color:#4b5563;margin-bottom:6px;border-bottom:1px solid #e5e7eb;padding-bottom:3px;">` +
      `📌 <strong>${sourceLabel} Note</strong> (${sourceDocName}):` +
      `</div>` +
      message;

    this.recordSoChatterDedupe(so.id, message);
    this.recordSoChatterDedupe(so.id, crossPostHtml);

    await this.postModelChatterMessage(
      'sale.order',
      so.id,
      crossPostHtml,
      partnerIds,
      {
        skipSoSync: true,
        dedupeSnippet: options?.dedupeSnippet,
        checkExisting: options?.checkExisting,
      },
    );
  }

  async postModelChatterMessage(
    model: string,
    recordId: number,
    message: string,
    partnerIds?: number[],
    options?: {
      skipSoSync?: boolean;
      dedupeSnippet?: string;
      dedupeWindowMs?: number;
      checkExisting?: boolean;
    },
  ): Promise<number> {
    // 1. Check if matching chatter message already exists in Odoo to prevent repeating overtime
    if (options?.dedupeSnippet || options?.checkExisting) {
      const snippet = options.dedupeSnippet || this.getChatterMessageHash(message).slice(0, 80);
      const existsInOdoo = await this.hasModelChatterMessage(model, recordId, snippet);
      if (existsInOdoo) {
        return 0;
      }
    }

    // 2. In-memory deduplication across all models
    if (model === 'sale.order') {
      if (!options?.skipSoSync && this.isSoChatterDuplicate(recordId, message)) {
        return 0;
      }
      this.recordSoChatterDedupe(recordId, message);
    } else {
      const dedupeWindow = options?.dedupeWindowMs ?? 0;
      if (dedupeWindow > 0 && this.isChatterDuplicate(model, recordId, message, dedupeWindow)) {
        return 0;
      }
      if (dedupeWindow > 0) {
        this.recordChatterDedupe(model, recordId, message);
      }
    }

    const kwargs: Record<string, unknown> = {
      ids: [recordId],
      body: message,
      body_is_html: true,
      message_type: 'comment',
      subtype_xmlid: 'mail.mt_note',
    };
    if (partnerIds && partnerIds.length > 0) {
      kwargs.partner_ids = partnerIds;
    }
    const result = await this.request<number>(model, 'message_post', kwargs);

    if ((model === 'mrp.production' || model === 'purchase.order') && !options?.skipSoSync) {
      await this.crossPostChatterToRelatedSalesOrder(
        model as 'mrp.production' | 'purchase.order',
        recordId,
        message,
        partnerIds,
        {
          dedupeSnippet: options?.dedupeSnippet,
          checkExisting: options?.checkExisting,
        },
      ).catch((err) => {
        console.error(`[OdooClient] Failed to cross-post chatter from ${model} #${recordId} to sale.order:`, err);
      });
    }

    return result;
  }

  async callRecordMethod<T>(
    model: string,
    method: string,
    ids: number[],
    values: Record<string, unknown> = {},
  ): Promise<T> {
    return this.request<T>(model, method, { ids, ...values });
  }

  async checkModelAccess(model: string, operation: 'read' | 'write' | 'create' | 'unlink'): Promise<boolean> {
    return this.request<boolean>(model, 'check_access_rights', {
      operation,
      raise_exception: false,
    });
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  async getTargetCompanyIdValue(options?: { signal?: AbortSignal }): Promise<number> {
    return this.getTargetCompanyId(options);
  }

  private async getTargetCompanyId(options?: { signal?: AbortSignal }): Promise<number> {
    if (this.targetCompanyId) {
      return this.targetCompanyId;
    }

    const cacheKey = [
      this.baseUrl.toLowerCase(),
      this.credentials.database.trim().toLowerCase(),
      env.ODOO_TARGET_COMPANY_NAME.trim().toLowerCase(),
    ].join('|');
    const cached = OdooClient.targetCompanyIdCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < OdooClient.TARGET_COMPANY_CACHE_TTL_MS) {
      this.targetCompanyId = cached.id;
      return this.targetCompanyId;
    }

    const companies = await this.request<Array<{ id: number; name: string }>>(
      'res.company',
      'search_read',
      {
        domain: [['name', '=', env.ODOO_TARGET_COMPANY_NAME]],
        fields: ['id', 'name'],
        limit: 1,
      },
      options?.signal ? { signal: options.signal } : undefined,
    );

    const company = companies[0];

    if (!company) {
      throw new OdooClientError(
        `Target company "${env.ODOO_TARGET_COMPANY_NAME}" was not found in Odoo.`,
      );
    }

    this.targetCompanyId = company.id;
    OdooClient.targetCompanyIdCache.set(cacheKey, {
      id: company.id,
      fetchedAt: Date.now(),
    });
    return this.targetCompanyId;
  }

  // ─── Shop Floor / Operator Methods ──────────────────────────────────

  /**
   * Find hr.employee by work email directly (for operators without res.users accounts).
   */
  async findEmployeeByWorkEmail(email: string) {
    const employees = await this.request<Array<{
      id: number;
      name: string;
      job_title: string | null;
      department_id: [number, string] | null;
      work_email: string | null;
      mobile_phone: string | null;
      parent_id: [number, string] | null;
    }>>(
      'hr.employee',
      'search_read',
      {
        domain: [['work_email', '=ilike', email]],
        fields: ['id', 'name', 'job_title', 'department_id', 'work_email', 'mobile_phone', 'parent_id'],
        limit: 1,
      },
    );

    return employees[0] || null;
  }

  /**
   * Find hr.employee record linked to the current user's res.partner.
   */
  async findEmployeeByUserEmail(email: string) {
    const user = await this.findUserByLoginOrEmail(email);
    if (!user) return null;

    const employees = await this.request<Array<{
      id: number;
      name: string;
      job_title: string | null;
      department_id: [number, string] | null;
      work_email: string | null;
      mobile_phone: string | null;
      parent_id: [number, string] | null;
    }>>(
      'hr.employee',
      'search_read',
      {
        domain: [['user_id', '=', user.id]],
        fields: ['id', 'name', 'job_title', 'department_id', 'work_email', 'mobile_phone', 'parent_id'],
        limit: 1,
      },
    );

    return employees[0] || null;
  }

  /**
   * Resolve an authenticated app user to an Odoo employee in one request.
   * This is used by latency-sensitive Shop Floor actions and does not use an
   * employee PIN because the app session has already authenticated the user.
   */
  async findEmployeeForShopFloorEmail(email: string) {
    const normalizedEmail = String(email || '').trim();
    if (!normalizedEmail) return null;
    const namePart = normalizedEmail.split('@')[0].replace(/[._-]/g, ' ').trim();
    const domain: any[] = namePart.length >= 3
      ? [
        '|', '|',
        ['work_email', '=ilike', normalizedEmail],
        ['user_id.login', '=ilike', normalizedEmail],
        ['name', 'ilike', namePart],
      ]
      : [
        '|',
        ['work_email', '=ilike', normalizedEmail],
        ['user_id.login', '=ilike', normalizedEmail],
      ];
    const employees = await this.request<Array<{
      id: number;
      name: string;
      job_title: string | null;
      department_id: [number, string] | null;
      work_email: string | null;
      mobile_phone: string | null;
      parent_id: [number, string] | null;
    }>>(
      'hr.employee',
      'search_read',
      {
        domain,
        fields: ['id', 'name', 'job_title', 'department_id', 'work_email', 'mobile_phone', 'parent_id'],
        limit: 1,
      },
    );
    return employees[0] || null;
  }

  /**
   * Search hr.department by name (e.g. "Operations", "Production").
   */
  async findDepartmentByName(name: string) {
    const departments = await this.request<Array<{ id: number; name: string }>>(
      'hr.department',
      'search_read',
      {
        domain: [['name', 'ilike', name]],
        fields: ['id', 'name'],
        limit: 5,
      },
    );
    return departments;
  }

  /**
   * Get all employees in a department.
   */
  async getEmployeesByDepartment(departmentId: number, companyId?: number, includeArchived = false) {
    return this.request<Array<{
      id: number;
      name: string;
      active: boolean;
      job_title: string | null;
      department_id: [number, string] | null;
      work_email: string | null;
      mobile_phone: string | null;
      user_id: [number, string] | null;
      parent_id: [number, string] | null;
    }>>(
      'hr.employee',
      'search_read',
      {
        domain: [
          ['department_id', '=', departmentId],
          ...(companyId ? [['company_id', '=', companyId]] : []),
        ],
        fields: ['id', 'name', 'active', 'job_title', 'department_id', 'work_email', 'mobile_phone', 'user_id', 'parent_id'],
        ...(includeArchived ? { context: { active_test: false } } : {}),
        limit: 200,
      },
    );
  }

  /**
   * Get attendance summary for multiple employees on a given date.
   */
  async getBulkAttendance(employeeIds: number[], dateStr?: string) {
    const targetDate = dateStr || new Date().toISOString().slice(0, 10);

    const records = await this.request<Array<{
      id: number;
      employee_id: [number, string];
      check_in: string;
      check_out: string | null;
      worked_hours: number;
    }>>(
      'hr.attendance',
      'search_read',
      {
        domain: [
          ['employee_id', 'in', employeeIds],
          ['check_in', '>=', `${targetDate} 00:00:00`],
          ['check_in', '<=', `${targetDate} 23:59:59`],
        ],
        fields: ['id', 'employee_id', 'check_in', 'check_out', 'worked_hours'],
        limit: employeeIds.length * 5,
      },
    );

    return records;
  }

  /**
   * Get attendance records for multiple employees across a full date range in a single Odoo request.
   */
  async getBulkAttendanceRange(employeeIds: number[], startDate: string, endDate: string) {
    if (!employeeIds.length) return [];
    const start = `${startDate} 00:00:00`;
    const end = `${endDate} 23:59:59`;

    const records = await this.request<Array<{
      id: number;
      employee_id: [number, string];
      check_in: string;
      check_out: string | null;
      worked_hours: number;
    }>>(
      'hr.attendance',
      'search_read',
      {
        domain: [
          ['employee_id', 'in', employeeIds],
          ['check_in', '>=', start],
          ['check_in', '<=', end],
        ],
        fields: ['id', 'employee_id', 'check_in', 'check_out', 'worked_hours'],
        limit: Math.max(1000, employeeIds.length * 40),
      },
    );

    return records;
  }

  async getOpenAttendance(employeeId: number) {
    return this.request<Array<{
      id: number;
      check_in: string;
      check_out: string | null;
      worked_hours: number;
    }>>('hr.attendance', 'search_read', {
      domain: [
        ['employee_id', '=', employeeId],
        ['check_out', '=', false],
      ],
      fields: ['id', 'check_in', 'check_out', 'worked_hours'],
      order: 'check_in desc',
      limit: 5,
    });
  }

  async checkInAttendance(employeeId: number) {
    const openRecords = await this.getOpenAttendance(employeeId);
    if (openRecords[0]) return { created: false, record: openRecords[0] };

    const id = await this.createRecord('hr.attendance', {
      employee_id: employeeId,
      check_in: new Date().toISOString().slice(0, 19).replace('T', ' '),
    });
    const record = (await this.request<Array<{
      id: number;
      check_in: string;
      check_out: string | null;
      worked_hours: number;
    }>>('hr.attendance', 'read', {
      ids: [id],
      fields: ['id', 'check_in', 'check_out', 'worked_hours'],
    }))[0];
    return { created: true, record: record || { id, check_in: '', check_out: null, worked_hours: 0 } };
  }

  async checkOutAttendance(employeeId: number) {
    const openRecords = await this.getOpenAttendance(employeeId);
    const record = openRecords[0];
    if (!record) return { updated: false, record: null };

    await this.writeRecord('hr.attendance', [record.id], {
      check_out: new Date().toISOString().slice(0, 19).replace('T', ' '),
    });
    return { updated: true, record: { ...record, check_out: new Date().toISOString().slice(0, 19).replace('T', ' ') } };
  }

  /**
   * Get today's attendance status for an employee.
   */
  async getTodayAttendance(employeeId: number) {
    const now = Date.now();
    const eatDate = new Date(now + 3 * 3600 * 1000);
    const eatTodayStr = eatDate.toISOString().slice(0, 10);
    const utcTodayStr = new Date(now).toISOString().slice(0, 10);

    // Fetch up to 10 recent attendance records for this employee
    const checkIns = await this.request<Array<{
      id: number;
      check_in: string;
      check_out: string | null;
      worked_hours?: number;
    }>>(
      'hr.attendance',
      'search_read',
      {
        domain: [
          ['employee_id', '=', employeeId],
        ],
        fields: ['id', 'check_in', 'check_out', 'worked_hours'],
        order: 'check_in desc',
        limit: 10,
      },
    );

    const todayRecord = checkIns.find(
      (r) => r.check_in?.startsWith(eatTodayStr) || r.check_in?.startsWith(utcTodayStr),
    );

    return {
      checkedIn: Boolean(todayRecord?.check_in && !todayRecord.check_out),
      checkedOut: Boolean(todayRecord?.check_out),
      todayRecord: todayRecord || null,
      recentRecords: checkIns.slice(0, 10),
    };
  }

  /**
   * Count late check-ins this month (after 8:30 AM EAT).
   */
  async getLateCountThisMonth(employeeId: number): Promise<number> {
    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

    const records = await this.request<Array<{ check_in: string }>>(
      'hr.attendance',
      'search_read',
      {
        domain: [
          ['employee_id', '=', employeeId],
          ['check_in', '>=', `${monthStart} 00:00:00`],
        ],
        fields: ['check_in'],
        limit: 100,
      },
    );

    let lateCount = 0;
    for (const r of records) {
      if (!r.check_in) continue;
      const d = new Date(r.check_in.replace(' ', 'T'));
      if (d.getHours() > 8 || (d.getHours() === 8 && d.getMinutes() > 30)) {
        lateCount++;
      }
    }
    return lateCount;
  }

  /**
   * Get manufacturing orders assigned to an employee (by user_id).
   */
  async getOperatorWorkOrders(userId: number, limit = 50) {
    const targetCompanyId = await this.getTargetCompanyId();
    const records = await this.request<Array<{
      id: number;
      name: string;
      product_id: [number, string];
      product_qty: number;
      qty_produced: number;
      state: string;
      date_start: string | null;
      date_finished: string | null;
      user_id: [number, string] | null;
      origin: string | null;
      create_date: string | null;
      partner_id: [number, string] | null;
    }>>(
      'mrp.production',
      'search_read',
      {
        domain: [
          ['company_id', '=', targetCompanyId],
          ['user_id', '=', userId],
        ],
        fields: [
          'id', 'name', 'product_id', 'product_qty', 'qty_produced',
          'state', 'date_start', 'date_finished',
          'user_id', 'origin', 'partner_id',
        ],
        order: 'date_start desc',
        limit,
      },
    );
    return records.filter((mo) => !String(mo.name || '').toUpperCase().startsWith('VA/'));
  }

  /**
   * Get ALL active manufacturing orders (not filtered by user).
   * For shop floor visibility — operators see all orders, categorized by area.
   * Strictly filters to target company (URBAN VIBE INTERIOR DESIGN COMPANY LTD) and excludes URBAN VIBE 2.
   */
  async getAllActiveWorkOrders(limit = 100) {
    const targetCompanyId = await this.getTargetCompanyId();
    const records = await this.request<Array<{
      id: number;
      name: string;
      product_id: [number, string];
      product_qty: number;
      qty_produced: number;
      state: string;
      date_start: string | null;
      date_finished: string | null;
      date_deadline: string | null;
      user_id: [number, string] | null;
      origin: string | null;
      create_date: string | null;
    }>>(
      'mrp.production',
      'search_read',
      {
        // `to_close` means all shop-floor operations are complete and the MO is
        // awaiting production closure in Odoo. It must not be offered to an
        // operator as a new Start action.
        domain: [
          ['company_id', '=', targetCompanyId],
          ['state', 'not in', ['done', 'cancel', 'draft', 'to_close']],
        ],
        fields: [
          'id', 'name', 'product_id', 'product_qty', 'qty_produced',
          'state', 'date_start', 'date_finished', 'date_deadline',
          'user_id', 'origin', 'create_date',
        ],
        order: 'date_start desc',
        limit,
      },
    );
    return records.filter((mo) => !String(mo.name || '').toUpperCase().startsWith('VA/'));
  }

  async getManufacturingPerformanceOrders(fromDate = MANUFACTURING_PERFORMANCE_START_DATE) {
    const targetCompanyId = await this.getTargetCompanyId();
    const toDate = new Date().toISOString().slice(0, 10);
    const records = await this.request<Array<{
      id: number;
      name: string;
      product_id: [number, string];
      product_qty: number;
      state: string;
      date_start: string | null;
      date_finished: string | null;
      origin: string | null;
      create_date: string | null;
    }>>('mrp.production', 'search_read', {
      domain: [
        ['company_id', '=', targetCompanyId],
        ['state', '=', 'done'],
        ['date_finished', '>=', `${fromDate} 00:00:00`],
        ['date_finished', '<=', `${toDate} 23:59:59`],
      ],
      fields: ['id', 'name', 'product_id', 'product_qty', 'state', 'date_start', 'date_finished', 'origin', 'create_date'],
      order: 'date_finished desc, id desc',
      limit: 5000,
    });
    return records.filter((mo) => !String(mo.name || '').toUpperCase().startsWith('VA/'));
  }

  async getBulkWorkOrderStates(moIds: number[]) {
    const details = await this.getBulkWorkOrderDetails(moIds);
    return details.stateMap;
  }

  async getBulkWorkOrderDetails(moIds: number[]) {
    const stateMap = new Map<number, 'progress' | 'pending' | 'ready' | 'paused' | 'done'>();
    const areaMap = new Map<number, string>();
    if (!moIds.length) return { stateMap, areaMap };
    const workorders = await this.searchReadRecords<{
      id: number;
      production_id: [number, string] | false;
      state: string;
      duration?: number;
      workcenter_id?: [number, string] | false;
    }>('mrp.workorder', {
      domain: [['production_id', 'in', moIds], ['state', 'not in', ['cancel']]],
      fields: ['id', 'production_id', 'state', 'duration', 'workcenter_id'],
      limit: 500,
    });

    const woIds = workorders.map((w) => w.id);
    const activeProductivity = woIds.length
      ? await this.searchReadRecords<{ id: number; workorder_id: [number, string] }>(
        'mrp.workcenter.productivity',
        {
          domain: [['workorder_id', 'in', woIds], ['date_end', '=', false]],
          fields: ['id', 'workorder_id'],
          limit: 500,
        },
      ).catch(() => [])
      : [];
    const activeWoIds = new Set(activeProductivity.map((p) => p.workorder_id[0]));


    for (const wo of workorders) {
      if (wo.production_id) {
        const moId = wo.production_id[0];
        if (Array.isArray(wo.workcenter_id) && wo.workcenter_id[1]) {
          areaMap.set(moId, String(wo.workcenter_id[1]));
        }
        const existing = stateMap.get(moId);
        let resolvedState: 'progress' | 'pending' | 'ready' | 'paused' | 'done' = 'ready';

        if (wo.state === 'done') {
          resolvedState = 'done';
        } else if (wo.state === 'progress') {
          // In Odoo, an active operator running on the work order has an open productivity record (date_end = False).
          // If no active operator is working, Odoo Shop Floor displays the green Play button (paused).
          resolvedState = activeWoIds.has(wo.id) ? 'progress' : 'paused';
        } else if (wo.state === 'pending') {
          resolvedState = 'paused';
        } else if (wo.state === 'ready') {
          resolvedState = 'ready';
        }

        if (resolvedState === 'progress') {
          stateMap.set(moId, 'progress');
        } else if (resolvedState === 'paused' && existing !== 'progress') {
          stateMap.set(moId, 'paused');
        } else if (resolvedState === 'done' && !existing) {
          stateMap.set(moId, 'done');
        } else if (!existing) {
          stateMap.set(moId, resolvedState);
        }
      }
    }
    return { stateMap, areaMap };
  }

  async getWarehouseScopedActiveWorkOrders(warehouseId: number, limit = 500) {
    const targetCompanyId = await this.getTargetCompanyId();
    const warehouses = await this.searchReadRecords<{ id: number; name: string; code: string; company_id: [number, string] | false }>('stock.warehouse', {
      domain: [['id', '=', warehouseId], ['company_id', '=', targetCompanyId]],
      fields: ['id', 'name', 'code', 'company_id'],
      limit: 1,
    });
    if (!warehouses.length) {
      throw new OdooClientError(`Configured warehouse ${warehouseId} does not belong to ${env.ODOO_TARGET_COMPANY_NAME}.`);
    }
    const orders = await this.request<Array<{
      id: number; name: string; product_id: [number, string]; product_qty: number; qty_produced: number;
      state: string; date_start: string | null; date_finished: string | null; date_deadline: string | null;
      user_id: [number, string] | null; origin: string | null; create_date: string | null;
    }>>('mrp.production', 'search_read', {
      domain: [
        ['company_id', '=', targetCompanyId],
        ['picking_type_id.warehouse_id', '=', warehouseId],
        ['state', 'not in', ['done', 'cancel', 'draft', 'to_close']],
      ],
      fields: ['id', 'name', 'product_id', 'product_qty', 'qty_produced', 'state', 'date_start', 'date_finished', 'date_deadline', 'user_id', 'origin', 'create_date'],
      order: 'date_start desc',
      limit,
    });
    const warehouseCode = String(warehouses[0].code || '').trim().toUpperCase();
    if (!warehouseCode) {
      throw new OdooClientError(`Configured warehouse ${warehouseId} has no Odoo warehouse code.`);
    }
    const expectedPrefix = `${warehouseCode}/MO/`;
    return orders.filter((order) => String(order.name || '').toUpperCase().startsWith(expectedPrefix));
  }

  async getWarehouseManufacturingOrderCompletionSummary(
    warehouseId: number,
    fromDate: string,
    toDate: string,
  ) {
    const targetCompanyId = await this.getTargetCompanyId();
    const warehouses = await this.searchReadRecords<{ id: number; name: string; code: string; company_id: [number, string] | false }>('stock.warehouse', {
      domain: [['id', '=', warehouseId], ['company_id', '=', targetCompanyId]],
      fields: ['id', 'name', 'code', 'company_id'],
      limit: 1,
    });
    if (!warehouses.length) {
      throw new OdooClientError(`Configured warehouse ${warehouseId} does not belong to ${env.ODOO_TARGET_COMPANY_NAME}.`);
    }

    const orders = await this.request<Array<{
      id: number;
      name: string;
      state: string;
      create_date: string | null;
      date_finished: string | null;
    }>>('mrp.production', 'search_read', {
      domain: [
        ['company_id', '=', targetCompanyId],
        ['picking_type_id.warehouse_id', '=', warehouseId],
        ['create_date', '>=', `${fromDate} 00:00:00`],
        ['create_date', '<=', `${toDate} 23:59:59`],
      ],
      fields: ['id', 'name', 'state', 'create_date', 'date_finished'],
      order: 'create_date asc, id asc',
      limit: 5000,
    });

    const warehouseCode = String(warehouses[0].code || '').trim().toUpperCase();
    const expectedPrefix = `${warehouseCode}/MO/`;
    const warehouseOrders = orders.filter((order) => String(order.name || '').toUpperCase().startsWith(expectedPrefix));
    const cancelled = warehouseOrders.filter((order) => order.state === 'cancel').length;
    const draft = warehouseOrders.filter((order) => order.state === 'draft').length;
    const eligible = warehouseOrders.filter((order) => !['cancel', 'draft'].includes(order.state));
    const reportEnd = `${toDate} 23:59:59`;
    const completed = eligible.filter((order) => (
      order.state === 'done'
      && Boolean(order.date_finished)
      && String(order.date_finished).slice(0, 19) <= reportEnd
    )).length;
    const open = Math.max(0, eligible.length - completed);

    return {
      created: warehouseOrders.length,
      eligible: eligible.length,
      completed,
      open,
      cancelled,
      draft,
      completionPercent: eligible.length > 0 ? Math.round((completed / eligible.length) * 100) : 100,
      details: `MOs created ${fromDate} to ${toDate}: ${warehouseOrders.length} total | ${eligible.length} eligible | ${completed} completed by period end | ${open} open | ${cancelled} cancelled | ${draft} draft`,
    };
  }

  /**
   * Get raw material moves (components) for a manufacturing order.
   * Returns the component product, quantity needed, and availability state.
   */
  async getManufacturingOrderComponents(moId: number) {
    return this.request<Array<{
      id: number;
      product_id: [number, string];
      product_uom_qty: number;
      quantity: number;
      state: string;
      forecast_availability: number | string | null | boolean;
    }>>(
      'stock.move',
      'search_read',
      {
        domain: [
          ['raw_material_production_id', '=', moId],
        ],
        fields: ['id', 'product_id', 'product_uom_qty', 'quantity', 'state', 'forecast_availability'],
        limit: 50,
      },
    );
  }

  /**
   * Check if a sales order has linked POs and return the state of the first PO found.
   * Returns null if no PO exists, or the PO state (draft, sent, purchase, done, cancel).
   */
  async getRelatedPurchaseOrderState(soName: string): Promise<string | null> {
    if (!soName) return null;

    const orders = await this.request<Array<{ id: number }>>(
      'sale.order',
      'search_read',
      {
        domain: [['name', '=', soName]],
        fields: ['id'],
        limit: 1,
      },
    );

    if (!orders.length) return null;

    const pos = await this.request<Array<{ id: number; state: string }>>(
      'purchase.order',
      'search_read',
      {
        domain: [['origin', 'ilike', soName]],
        fields: ['id', 'state'],
        limit: 1,
      },
    );

    return pos.length > 0 ? pos[0].state : null;
  }

  /**
   * Get raw material moves (components) for multiple manufacturing orders in a single request.
   */
  async getBulkManufacturingOrderComponents(moIds: number[]) {
    if (!moIds || moIds.length === 0) return [];
    return this.request<Array<{
      id: number;
      product_id: [number, string];
      product_uom_qty: number;
      quantity: number;
      state: string;
      forecast_availability: number | string | null | boolean;
      raw_material_production_id: [number, string];
    }>>(
      'stock.move',
      'search_read',
      {
        domain: [
          ['raw_material_production_id', 'in', moIds],
        ],
        fields: ['id', 'product_id', 'product_uom_qty', 'quantity', 'state', 'forecast_availability', 'raw_material_production_id'],
        limit: 1000,
      },
    );
  }

  /**
   * Get purchase order states for multiple sale order names in a single request.
   */
  async getBulkRelatedPurchaseOrderStates(soNames: string[]): Promise<Map<string, string>> {
    const stateMap = new Map<string, string>();
    if (!soNames || soNames.length === 0) return stateMap;

    const pos = await this.request<Array<{ id: number; state: string; origin: string | false }>>(
      'purchase.order',
      'search_read',
      {
        domain: [
          ['origin', 'in', soNames],
          ['state', '!=', 'cancel'],
        ],
        fields: ['id', 'state', 'origin'],
        limit: 5000,
      },
    );

    const rank = (state: string) =>
      state === 'done' || state === 'purchase' ? 4 :
        state === 'to approve' ? 3 :
          state === 'sent' ? 2 :
            state === 'draft' ? 1 : 0;

    for (const po of pos) {
      if (po.origin && po.state !== 'cancel') {
        const originKeys = [po.origin];
        if (po.origin.includes(':')) {
          po.origin.split(':').forEach(part => {
            const p = part.trim();
            if (p) originKeys.push(p);
          });
        }
        for (const key of originKeys) {
          const existing = stateMap.get(key);
          if (!existing || rank(po.state) > rank(existing)) {
            stateMap.set(key, po.state);
          }
        }
      }
    }
    return stateMap;
  }

  async getBulkRelatedPurchaseOrderLines(origins: string[]): Promise<Array<{
    orderName: string;
    origin: string | false;
    productId: number;
    productName: string;
    productQty: number;
    qtyReceived: number;
  }>> {
    if (!origins || origins.length === 0) return [];
    try {
      const pos = await this.searchReadRecords<{
        id: number;
        name: string;
        origin: string | false;
        order_line: number[];
      }>('purchase.order', {
        domain: [
          ['origin', 'in', origins],
          ['state', '!=', 'cancel'],
        ],
        fields: ['id', 'name', 'origin', 'order_line'],
        limit: 1000,
      });
      const poLineIds = pos.flatMap((p) => p.order_line || []);
      if (!poLineIds.length) return [];
      const poById = new Map<number, { name: string; origin: string | false }>();
      for (const po of pos) {
        poById.set(po.id, { name: po.name, origin: po.origin });
      }
      const lines = await this.searchReadRecords<{
        id: number;
        order_id: [number, string] | false;
        product_id: [number, string] | false;
        product_qty: number;
        qty_received: number;
      }>('purchase.order.line', {
        domain: [['id', 'in', poLineIds]],
        fields: ['id', 'order_id', 'product_id', 'product_qty', 'qty_received'],
        limit: 5000,
      });
      return lines.map((line) => {
        const orderId = Array.isArray(line.order_id) ? line.order_id[0] : 0;
        const poInfo = poById.get(orderId);
        return {
          orderName: poInfo?.name || (Array.isArray(line.order_id) ? line.order_id[1] : ''),
          origin: poInfo?.origin || false,
          productId: Array.isArray(line.product_id) ? line.product_id[0] : 0,
          productName: Array.isArray(line.product_id) ? line.product_id[1] : '',
          productQty: Number(line.product_qty || 0),
          qtyReceived: Number(line.qty_received || 0),
        };
      });
    } catch {
      return [];
    }
  }

  /**
   * Check whether 100% of required raw materials/components for a Manufacturing Order
   * have been physically made available and assigned in stock.
   * If stock is newly arrived, triggers action_assign first to reserve it.
   */
  async checkManufacturingOrderStockAvailability(moId: number): Promise<MoStockAvailabilityResult> {
    if (!moId || !Number.isSafeInteger(moId) || moId <= 0) {
      throw new OdooClientError('Invalid manufacturing order ID for stock check.');
    }

    const productions = await this.searchReadRecords<{
      id: number;
      name: string;
      origin: string | false;
      state: string;
      product_id: [number, string] | false;
    }>('mrp.production', {
      domain: [['id', '=', moId]],
      fields: ['id', 'name', 'origin', 'state', 'product_id'],
      limit: 1,
    });

    const production = productions[0];
    if (!production) {
      throw new OdooClientError(`Manufacturing order ${moId} was not found in Odoo.`);
    }

    const manufacturedProductName = Array.isArray(production.product_id) ? production.product_id[1] : '';
    if (isStockExemptEdgeBandingService(manufacturedProductName)) {
      return {
        moId: production.id,
        moName: production.name,
        moState: production.state,
        isFullyAvailable: true,
        totalComponents: 0,
        missingComponents: [],
        hasMissingBoards: false,
        hasMissingHardware: false,
      };
    }

    if (production.state === 'done') {
      return {
        moId: production.id,
        moName: production.name,
        moState: production.state,
        isFullyAvailable: true,
        totalComponents: 0,
        missingComponents: [],
        hasMissingBoards: false,
        hasMissingHardware: false,
      };
    }

    // Attempt to allocate/reserve any recently received stock to this MO (only if not already in progress or completed)
    if (!['cancel', 'done', 'progress'].includes(production.state)) {
      try {
        await this.callRecordMethod('mrp.production', 'action_assign', [moId]);
      } catch (_) { }
    }

    const rawMoves = await this.searchReadRecords<{
      id: number;
      product_id: [number, string] | false;
      product_uom_qty: number;
      quantity: number;
      product_uom: [number, string] | false;
      state: string;
      forecast_availability: number | string | null | boolean;
    }>('stock.move', {
      domain: [
        ['raw_material_production_id', '=', moId],
        ['state', '!=', 'cancel'],
      ],
      fields: ['id', 'product_id', 'product_uom_qty', 'quantity', 'product_uom', 'state', 'forecast_availability'],
      limit: 1000,
    });

    // Fetch active board logs, loaded pending processes, and PO receipts before noting missing stock.
    // This prevents blocking MOs when Odoo assigns physical stock to an older negative-stock order.
    const [activeLogs, loadedProcesses] = await Promise.all([
      getActiveBoardIntakeLogs().catch(() => []),
      getLoadedShopFloorPendingProcesses().catch(() => []),
    ]);

    let clientId: number | null = null;
    let clientName: string | null = null;
    let relatedPoNames: string[] = [];
    let poLines: PoLineCandidate[] = [];

    if (production.origin) {
      const extractedSo = extractSoNameFromOrigin(production.origin);
      const originKeys = [production.origin, extractedSo, production.name].filter(Boolean) as string[];
      try {
        const sos = await this.searchReadRecords<{ id: number; name: string; partner_id: [number, string] | false }>(
          'sale.order',
          {
            domain: [['name', 'in', originKeys]],
            fields: ['id', 'name', 'partner_id'],
            limit: 5,
          },
        );
        if (sos.length > 0 && Array.isArray(sos[0].partner_id)) {
          clientId = sos[0].partner_id[0];
          clientName = sos[0].partner_id[1];
        }
      } catch (_) { }

      try {
        poLines = await this.getBulkRelatedPurchaseOrderLines(originKeys);
        relatedPoNames = [...new Set(poLines.map((p) => p.orderName).filter((n): n is string => Boolean(n)))];
      } catch (_) { }
    }

    const missingComponents: MoMissingComponent[] = [];

    for (const move of rawMoves) {
      const requiredQty = Number(move.product_uom_qty || 0);
      const availableQty = Number(move.quantity || 0);
      const state = move.state;

      // Moves with 0 demand do not require stock
      if (requiredQty <= 0) continue;

      // Consumed components are fully satisfied
      if (state === 'done') continue;

      const productId = Array.isArray(move.product_id) ? move.product_id[0] : 0;
      const productName = Array.isArray(move.product_id) ? move.product_id[1] : 'Unknown Product';
      const uom = Array.isArray(move.product_uom) ? move.product_uom[1] : 'Units';
      const isBoard = isBoardProductName(productName);

      // For board components on client MOs, ALWAYS require a matching gate board log, loaded
      // pending process, or received PO line — do NOT allow Odoo's global warehouse stock
      // (e.g. another client's boards making state === 'assigned') to bypass gate board logging!
      if (isBoard) {
        const match = findMatchingBoardLog({
          moId: production.id,
          moName: production.name,
          origin: production.origin || null,
          partnerId: clientId,
          partnerName: clientName,
          productId,
          productName,
          relatedPoNames,
          activeLogs,
          loadedProcesses,
          poLines,
        });
        if (match.hasMatch) {
          continue;
        }
        // If this is a client-linked MO and no board log / loaded process / PO receipt exists,
        // block even if Odoo shows generic warehouse stock assigned.
        if (clientId || clientName) {
          missingComponents.push({
            id: move.id,
            productId,
            productName,
            requiredQty,
            availableQty: 0,
            missingQty: requiredQty,
            uom,
            state: 'unlogged_board',
            isBoard: true,
          });
          continue;
        }
      }

      // Non-board components (or internal MOs with no client): if assigned and available >= required, move is satisfied
      if (state === 'assigned' && availableQty >= requiredQty) continue;

      // Otherwise component is missing or partially missing
      const missingQty = Math.max(0, requiredQty - availableQty);

      missingComponents.push({
        id: move.id,
        productId,
        productName,
        requiredQty,
        availableQty,
        missingQty,
        uom,
        state,
        isBoard,
      });
    }

    return {
      moId: production.id,
      moName: production.name,
      moState: production.state,
      isFullyAvailable: missingComponents.length === 0,
      totalComponents: rawMoves.length,
      missingComponents,
      hasMissingBoards: missingComponents.some((c) => c.isBoard),
      hasMissingHardware: missingComponents.some((c) => !c.isBoard),
    };
  }

  async getManufacturingOrderBoardProcurement(moId: number) {
    const [productions, components] = await Promise.all([
      this.searchReadRecords<{
        id: number;
        name: string;
        origin: string | null;
      }>('mrp.production', {
        domain: [['id', '=', moId]],
        fields: ['id', 'name', 'origin'],
        limit: 1,
      }),
      this.searchReadRecords<{
        product_id: [number, string] | false;
        product_uom_qty: number;
        quantity: number;
        state: string;
        forecast_availability: number | string | null | boolean;
      }>('stock.move', {
        domain: [['raw_material_production_id', '=', moId]],
        fields: ['product_id', 'product_uom_qty', 'quantity', 'state', 'forecast_availability'],
        limit: 1000,
      }),
    ]);
    const production = productions[0];
    if (!production) {
      throw new OdooClientError('Manufacturing order was not found in Odoo.');
    }

    const [activeLogs, loadedProcesses] = await Promise.all([
      getActiveBoardIntakeLogs().catch(() => []),
      getLoadedShopFloorPendingProcesses().catch(() => []),
    ]);

    const unavailableBoards = components.filter((component) => {
      const productName = Array.isArray(component.product_id) ? component.product_id[1] : '';
      if (!isBoardProductName(productName) || ['done', 'cancel', 'draft', 'assigned'].includes(component.state)) {
        return false;
      }
      const isUnavail = ['confirmed', 'waiting', 'partially_available'].includes(component.state)
        || !component.forecast_availability
        || component.forecast_availability === 'unavailable';
      if (!isUnavail) return false;

      const compPid = Array.isArray(component.product_id) ? component.product_id[0] : 0;
      const match = findMatchingBoardLog({
        moId: production.id,
        moName: production.name,
        origin: production.origin || null,
        productId: compPid,
        productName,
        activeLogs,
        loadedProcesses,
      });
      if (match.hasMatch) {
        return false;
      }
      return true;
    }).map((component) => ({
      name: Array.isArray(component.product_id) ? component.product_id[1] : 'Board',
      required: Number(component.product_uom_qty || 0),
      available: Number(component.quantity || 0),
    }));

    const purchaseOrders = production.origin
      ? await this.searchReadRecords<{
        id: number;
        name: string;
        state: string;
        partner_id: [number, string] | false;
      }>('purchase.order', {
        domain: [['origin', '=', production.origin], ['state', '!=', 'cancel']],
        fields: ['id', 'name', 'state', 'partner_id'],
        order: 'id desc',
        limit: 100,
      })
      : [];

    return {
      moId: production.id,
      moName: production.name,
      origin: production.origin || null,
      waitingForBoards: unavailableBoards.length > 0,
      unavailableBoards,
      purchaseOrders: purchaseOrders.map((po) => ({
        id: po.id,
        name: po.name,
        state: po.state,
        supplier: Array.isArray(po.partner_id) ? po.partner_id[1] : null,
      })),
    };
  }

  /**
   * Approve all pending purchase orders linked to a manufacturing order.
   * The configured Odoo connection must belong to an account with purchase
   * approval rights (the production deployment uses dbadmin for this).
   */
  async approvePurchaseOrdersForShopFloor(
    purchaseOrders: Array<{ id: number; name: string; state: string }>,
  ): Promise<Array<{ id: number; name: string; state: string }>> {
    const results: Array<{ id: number; name: string; state: string }> = [];
    for (const purchaseOrder of purchaseOrders) {
      let current = String(purchaseOrder.state || '').toLowerCase();
      if (['draft', 'sent'].includes(current)) {
        await this.callRecordMethod<unknown>('purchase.order', 'button_confirm', [purchaseOrder.id]);
        const confirmed = await this.readRecords<{ state: string }>('purchase.order', [purchaseOrder.id], ['state']);
        current = String(confirmed[0]?.state || '').toLowerCase();
      }
      if (current === 'to approve') {
        await this.callRecordMethod<unknown>('purchase.order', 'button_approve', [purchaseOrder.id]);
      }
      const refreshed = await this.readRecords<{ id: number; name: string; state: string }>(
        'purchase.order',
        [purchaseOrder.id],
        ['id', 'name', 'state'],
      );
      const updated = refreshed[0];
      if (!updated || !['purchase', 'done'].includes(String(updated.state || '').toLowerCase())) {
        throw new OdooClientError(
          `Purchase order ${purchaseOrder.name || purchaseOrder.id} could not be approved. Current state: ${updated?.state || 'unknown'}.`,
        );
      }
      results.push(updated);
    }
    return results;
  }

  /**
   * Get client names for multiple sale order names in a single request.
   */
  async getBulkSaleOrderClients(soNames: string[]): Promise<Map<string, string>> {
    const clientMap = new Map<string, string>();
    if (!soNames || soNames.length === 0) return clientMap;
    const sos = await this.request<Array<{ name: string; partner_id: [number, string] | false }>>(
      'sale.order',
      'search_read',
      {
        domain: [['name', 'in', soNames]],
        fields: ['name', 'partner_id'],
        limit: 5000,
      },
    );
    for (const so of sos) {
      if (so.name && so.partner_id) {
        clientMap.set(so.name, so.partner_id[1]);
      }
    }
    return clientMap;
  }

  /**
   * Get confirmation timestamps for multiple sale order names in a single request.
   */
  async getBulkSaleOrderConfirmationDates(soNames: string[]): Promise<Map<string, string>> {
    const dateMap = new Map<string, string>();
    if (!soNames || soNames.length === 0) return dateMap;
    const sos = await this.request<Array<{ name: string; date_order: string | null }>>(
      'sale.order',
      'search_read',
      {
        domain: [['name', 'in', soNames]],
        fields: ['name', 'date_order'],
        limit: 5000,
      },
    );
    for (const so of sos) {
      if (so.name && so.date_order) {
        dateMap.set(so.name, so.date_order);
      }
    }
    return dateMap;
  }

  /**
   * Get payslips for an employee.
   */
  async getEmployeePayslips(employeeId: number, limit = 12) {
    return this.request<Array<{
      id: number;
      name: string;
      date_from: string;
      date_to: string;
      state: string;
      struct_id: [number, string];
    }>>(
      'hr.payslip',
      'search_read',
      {
        domain: [['employee_id', '=', employeeId]],
        fields: ['id', 'name', 'date_from', 'date_to', 'state', 'struct_id'],
        order: 'date_from desc',
        limit,
      },
    );
  }

  /**
   * Get payslip line totals (gross, net, deductions).
   */
  async getPayslipLines(payslipId: number) {
    return this.request<Array<{
      id: number;
      name: string;
      code: string;
      total: number;
      category_id: [number, string] | null;
    }>>(
      'hr.payslip.line',
      'search_read',
      {
        domain: [['slip_id', '=', payslipId]],
        fields: ['id', 'name', 'code', 'total', 'category_id'],
      },
    );
  }

  /**
   * Get payslip display name for download filename.
   */
  async getPayslipName(payslipId: number): Promise<string> {
    const slips = await this.request<Array<{ name: string }>>(
      'hr.payslip', 'search_read',
      { domain: [['id', '=', payslipId]], fields: ['name'], limit: 1 },
    );
    return slips[0]?.name || `payslip-${payslipId}`;
  }

  /**
   * Get payslip PDF by fetching the generated report attachment from ir.attachment.
   * Same approach as vendor bills — looks up the PDF attachment linked to the payslip.
   */
  async getPayslipPdf(payslipId: number): Promise<{ filename: string; data: Buffer } | null> {
    try {
      // 1. Try fetching via Odoo Documents app link (document_access_url) first
      const slips = await this.request<Array<{ name: string; document_access_url?: string | false }>>(
        'hr.payslip',
        'search_read',
        {
          domain: [['id', '=', payslipId]],
          fields: ['name', 'document_access_url'],
          limit: 1,
        }
      );

      if (slips.length > 0 && slips[0].document_access_url) {
        const accessUrl = slips[0].document_access_url;
        const match = accessUrl.match(/\/documents\/([a-zA-Z0-9_\-]+)/);
        if (match && match[1]) {
          const token = match[1];
          const downloadUrl = `${this.baseUrl}/documents/content/${token}`;
          try {
            const response = await enqueueOdooRequest(() =>
              odooAxios.get(downloadUrl, {
                responseType: 'arraybuffer',
                timeout: 15000,
              }),
            );
            if (response.status === 200 && response.data) {
              return {
                filename: slips[0].name ? `${slips[0].name.replace(/[<>:"/\\|?*]/g, '').trim()}.pdf` : `payslip-${payslipId}.pdf`,
                data: Buffer.from(response.data),
              };
            }
          } catch (downloadErr) {
            console.warn(`[odooClient] Failed to download payslip via Documents app link:`, downloadErr instanceof Error ? downloadErr.message : downloadErr);
          }
        }
      }

      // 2. Fall back to searching ir.attachment
      const attachments = await this.request<Array<{ id: number; name: string; datas: string; mimetype: string }>>(
        'ir.attachment',
        'search_read',
        {
          domain: [
            ['res_model', '=', 'hr.payslip'],
            ['res_id', '=', payslipId],
            ['mimetype', '=', 'application/pdf'],
          ],
          fields: ['id', 'name', 'datas', 'mimetype'],
          limit: 1,
          order: 'create_date desc',
        },
      );

      if (attachments.length > 0 && attachments[0].datas) {
        return {
          filename: attachments[0].name || `payslip-${payslipId}.pdf`,
          data: Buffer.from(attachments[0].datas, 'base64'),
        };
      }

      return null;
    } catch {
      return null;
    }
  }

  /**
   * Get attendance rows whose Odoo checkout value is blank. The timestamps
   * may span calendar days; only the row's check_out value determines whether
   * checkout is missing.
   */
  async getFailedCheckouts(employeeId: number): Promise<Array<{ date: string; hours: number; nextDayCheckIn: string | null }>> {
    try {
      const records = await this.request<Array<{ check_in: string; check_out: string | false; worked_hours: number }>>(
        'hr.attendance',
        'search_read',
        {
          domain: [
            ['employee_id', '=', employeeId],
            ['check_out', '=', false],
          ],
          fields: ['check_in', 'check_out', 'worked_hours'],
          order: 'check_in desc',
          limit: 10,
        }
      );

      const recentRecords = await this.request<Array<{ check_in: string; check_out: string | false; worked_hours: number }>>(
        'hr.attendance',
        'search_read',
        {
          domain: [['employee_id', '=', employeeId]],
          fields: ['check_in', 'check_out', 'worked_hours'],
          order: 'check_in asc',
          limit: 100,
        },
      );
      const failed: Array<{ date: string; hours: number; nextDayCheckIn: string | null }> = [];

      for (const rec of records) {
        if (!rec.check_in) continue;
        const checkInDate = new Date(rec.check_in.includes('T') ? rec.check_in : rec.check_in.replace(' ', 'T') + 'Z');
        if (!rec.check_out) {
          const dateStr = checkInDate.toISOString().split('T')[0];
          const nextDate = new Date(checkInDate);
          nextDate.setDate(nextDate.getDate() + 1);
          const nextDayCheckIn = recentRecords.find((candidate) => {
            if (!candidate.check_in) return false;
            const candidateDate = new Date(candidate.check_in.includes('T') ? candidate.check_in : candidate.check_in.replace(' ', 'T') + 'Z');
            return candidateDate.toISOString().slice(0, 10) === nextDate.toISOString().slice(0, 10) && candidateDate > checkInDate;
          })?.check_in || null;
          failed.push({ date: dateStr, hours: Math.round(rec.worked_hours * 10) / 10, nextDayCheckIn });
        }
      }
      return failed;
    } catch {
      return [];
    }
  }

  /**
   * Get the manufacturing team's month-to-date performance through the latest
   * completed reporting day. Before 6 PM, today is still in progress and is not
   * included; after 6 PM, today's completed work is included.
   * 
   * Rating factors (last calendar month):
   * 1. Overdue MOs: MOs linked to these work centers that are still not done and past deadline
   * 2. Completion speed: How many days from SO confirmation (date_order) to MO completion (date_finished)
   * 3. Low-qty slowness: If product_qty is low (<=5) but MO took >2 days to complete
   * 4. WO duration ratio: Actual duration vs expected duration per work order
   * 
   * Final score = weighted average of sub-scores.
   */
  async getWorkCenterPerformance(
    employeeId: number,
    employeeName: string = ''
  ): Promise<{
    percentage: number;
    color: string;
    totalOrders: number;
    overduePending: number;
    avgDaysToComplete: number;
    slowLowQty: number;
    details: string;
  } | null> {
    try {
      const wcDomain: any[] = [];

      // 1. Find allowed work centers
      const workcenters = await this.request<Array<{ id: number; name: string }>>(
        'mrp.workcenter',
        'search_read',
        { domain: wcDomain, fields: ['id', 'name'], limit: 10 }
      );

      if (!workcenters || workcenters.length === 0) return null;
      const wcIds = workcenters.map((w) => w.id);

      // Date range: current reporting month through the latest completed day.
      // The route caches this result by the same 6 PM reporting-day boundary,
      // so Odoo is called only once for each completed reporting day.
      const reportParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: env.APP_TIMEZONE || 'Africa/Nairobi',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false,
      }).formatToParts(new Date());
      const reportValue = (type: string) => reportParts.find((part) => part.type === type)?.value || '';
      const localToday = `${reportValue('year')}-${reportValue('month')}-${reportValue('day')}`;
      const reportDate = new Date(`${localToday}T00:00:00Z`);
      if (Number(reportValue('hour')) < 18) reportDate.setUTCDate(reportDate.getUTCDate() - 1);
      const reportDay = reportDate.toISOString().slice(0, 10);
      const firstDayStr = `${MANUFACTURING_PERFORMANCE_START_DATE} 00:00:00`;
      const lastDayStr = `${reportDay} 23:59:59`;

      // 2. Fetch completed WOs for these work centers last month
      const workorders = await this.request<Array<{
        id: number;
        duration: number;
        duration_expected: number;
        date_start: string;
        date_finished: string;
        state: string;
        production_id: [number, string] | false;
        qty_produced: number;
        qty_production: number;
      }>>(
        'mrp.workorder',
        'search_read',
        {
          domain: [
            ['workcenter_id', 'in', wcIds],
            ['state', '=', 'done'],
            ['date_finished', '>=', firstDayStr],
            ['date_finished', '<=', lastDayStr],
          ],
          fields: ['duration', 'duration_expected', 'date_start', 'date_finished', 'production_id', 'qty_produced', 'qty_production'],
          limit: 200,
        }
      );

      if (!workorders || workorders.length === 0) return null;

      // 3. Count OVERDUE MOs that are still NOT done (linked to these WCs)
      const overdueMos = await this.request<Array<{
        id: number;
        product_qty: number;
      }>>(
        'mrp.production',
        'search_read',
        {
          domain: [
            ['date_deadline', '!=', false],
            ['date_deadline', '>=', firstDayStr],
            ['state', 'not in', ['done', 'cancel']],
            ['date_deadline', '<=', lastDayStr],
          ],
          fields: ['id', 'product_qty'],
          limit: 500,
        }
      );
      const overduePendingMos = overdueMos ? overdueMos.length : 0;

      // 3b. Count overdue WOs that are still open by the end of last month.
      // These are work orders that should have been completed but were still active.
      const overdueWorkorders = await this.request<Array<{
        id: number;
        duration_expected: number;
        date_start: string | null;
        qty_production: number;
        qty_produced: number;
        state: string;
      }>>(
        'mrp.workorder',
        'search_read',
        {
          domain: [
            ['workcenter_id', 'in', wcIds],
            ['state', 'not in', ['done', 'cancel']],
            ['date_start', '!=', false],
            ['date_start', '>=', firstDayStr],
            ['date_start', '<=', lastDayStr],
          ],
          fields: ['id', 'duration_expected', 'date_start', 'qty_production', 'qty_produced', 'state'],
          limit: 500,
        }
      );
      const monthEnd = new Date(`${reportDay}T23:59:59Z`);
      const overduePendingWos = (overdueWorkorders || []).filter((wo) => {
        if (!wo.date_start || wo.duration_expected <= 0) {
          return false;
        }

        const startedAt = parseOdooDateTime(wo.date_start);
        if (!startedAt) {
          return false;
        }

        const elapsedHours = (monthEnd.getTime() - startedAt.getTime()) / (1000 * 60 * 60);
        return elapsedHours > wo.duration_expected;
      }).length;

      // 4. Get unique MO IDs from WOs to fetch their MO details
      const moIds = [...new Set(workorders.filter(w => w.production_id && Array.isArray(w.production_id)).map(w => (w.production_id as [number, string])[0]))];

      let moMap: Map<number, { date_start: string; date_finished: string; product_qty: number; origin: string; date_deadline: string }> = new Map();
      if (moIds.length > 0) {
        const mos = await this.request<Array<{
          id: number;
          date_start: string;
          date_finished: string;
          product_qty: number;
          origin: string;
          date_deadline: string;
        }>>(
          'mrp.production',
          'search_read',
          {
            domain: [['id', 'in', moIds]],
            fields: ['id', 'date_start', 'date_finished', 'product_qty', 'origin', 'date_deadline'],
          }
        );
        for (const mo of mos) {
          moMap.set(mo.id, mo);
        }
      }

      // 5. Fetch SO confirmation dates for origins
      const origins = [...new Set([...moMap.values()].filter(m => m.origin).map(m => m.origin))];
      let soDateMap: Map<string, string> = new Map();
      if (origins.length > 0) {
        const sos = await this.request<Array<{ name: string; date_order: string }>>(
          'sale.order',
          'search_read',
          {
            domain: [['name', 'in', origins]],
            fields: ['name', 'date_order'],
          }
        );
        for (const so of sos) {
          soDateMap.set(so.name, so.date_order);
        }
      }

      // ===== REAL KPI =====
      // We score actual order outcomes, not an averaged mix of duration/speed metrics.
      // Completed MOs get full or partial credit based on time-to-finish.
      // Open overdue MOs/WOs are included in the denominator as unfinished backlog.
      let completedOrders = 0;
      let completedWeight = 0;
      let onTimeWeight = 0;
      let sameDayWeight = 0;
      let lowQtySameDayWeight = 0;
      let lateCompletedWeight = 0;
      let slowLowQty = 0;
      let completionDays: number[] = [];
      const minDate = new Date(`${MANUFACTURING_PERFORMANCE_START_DATE}T00:00:00Z`);
      for (const mo of moMap.values()) {
        if (!mo.date_finished || !mo.origin) continue;
        const soDate = soDateMap.get(mo.origin);
        const soConfirmed = parseOdooDateTime(soDate);
        const moFinished = parseOdooDateTime(mo.date_finished);
        const moStarted = parseOdooDateTime(mo.date_start);
        if (!soConfirmed || !moFinished) continue;
        if (soConfirmed.getTime() < minDate.getTime()) continue;

        const weight = Math.max(1, Number(mo.product_qty || 0));
        const finishDays = (moFinished.getTime() - soConfirmed.getTime()) / (1000 * 60 * 60 * 24);
        const startDays = moStarted ? (moStarted.getTime() - soConfirmed.getTime()) / (1000 * 60 * 60 * 24) : null;
        const sameDayStartFinish = moStarted !== null && moStarted.toDateString() === moFinished.toDateString();
        const lowQty = weight <= 5;

        completedOrders += 1;
        completedWeight += weight;
        if (finishDays >= 0) {
          completionDays.push(finishDays);
        }

        if (finishDays >= 0 && finishDays <= 3) {
          if (sameDayStartFinish) {
            sameDayWeight += weight;
            if (lowQty) {
              lowQtySameDayWeight += weight;
              onTimeWeight += weight;
            } else {
              onTimeWeight += weight * 0.5;
            }
          } else {
            onTimeWeight += weight;
          }
        } else {
          lateCompletedWeight += weight;
        }

        if (lowQty && ((startDays !== null && startDays > 2) || finishDays > 3)) {
          slowLowQty++;
        }
      }

      const overdueMoWeight = (overdueMos || []).reduce((sum, mo) => sum + Math.max(1, Number(mo.product_qty || 0)), 0);
      const overdueWoWeight = (overdueWorkorders || []).reduce(
        (sum, wo) => sum + Math.max(1, Number(wo.qty_production || wo.qty_produced || 0)),
        0,
      );
      const totalWeight = completedWeight + overdueMoWeight + overdueWoWeight;
      const overdueTotal = overduePendingMos + overduePendingWos;
      const percentage = totalWeight > 0
        ? Math.min(100, Math.max(0, Math.round((onTimeWeight / totalWeight) * 100)))
        : 0;
      const avgDays = completionDays.length > 0
        ? completionDays.reduce((sum, days) => sum + days, 0) / completionDays.length
        : 0;

      let color = 'red';
      if (percentage >= 75) color = 'green';
      else if (percentage >= 50) color = 'orange';

      // Build a human-readable detail string
      const details = `Period: 5 Aug 2026 to ${reportDay} | Real rate: ${percentage}% | Avg finish: ${avgDays.toFixed(1)} days from SO confirmation | On-time qty: ${Math.round(onTimeWeight)} | Same-day qty: ${Math.round(sameDayWeight)} | Low-qty same-day: ${Math.round(lowQtySameDayWeight)} | Late qty: ${Math.round(lateCompletedWeight)} | Open backlog: ${overduePendingMos} MO, ${overduePendingWos} WO | Low-qty slow: ${slowLowQty}`;

      return {
        percentage,
        color,
        totalOrders: completedOrders + overdueTotal,
        overduePending: overdueTotal,
        avgDaysToComplete: Math.round(avgDays * 10) / 10,
        slowLowQty,
        details,
      };
    } catch (err) {
      console.warn('[odooClient] Failed to fetch work center performance:', err);
      return null;
    }
  }

  /**
   * Get a June/last-month manufacturing timing summary for the employee's work centers.
   * This keeps start timing and finish timing separate so same-day start/finish orders
   * do not overstate the success rate.
   */
  async getManufacturingTimingSummary(
    employeeId: number,
    employeeName: string = '',
  ): Promise<{
    monthLabel: string;
    totalOrders: number;
    startedWithin1Day: number;
    finishedWithin3Days: number;
    sameDayStartFinish: number;
    withSalesOrders: number;
  } | null> {
    try {
      const wcDomain: any[] = [];

      const workcenters = await this.request<Array<{ id: number; name: string }>>(
        'mrp.workcenter',
        'search_read',
        { domain: wcDomain, fields: ['id', 'name'], limit: 10 },
      );

      if (!workcenters || workcenters.length === 0) return null;
      const wcIds = workcenters.map((w) => w.id);

      const now = new Date();
      const firstDayStr = `${MANUFACTURING_PERFORMANCE_START_DATE} 00:00:00`;
      const lastDayStr = now.toISOString().split('T')[0] + ' 23:59:59';
      const monthLabel = `From 5 August 2026`;

      const workorders = await this.request<Array<{
        id: number;
        date_start: string;
        date_finished: string;
        production_id: [number, string] | false;
      }>>(
        'mrp.workorder',
        'search_read',
        {
          domain: [
            ['workcenter_id', 'in', wcIds],
            ['state', '=', 'done'],
            ['date_start', '>=', firstDayStr],
            ['date_start', '<=', lastDayStr],
          ],
          fields: ['date_start', 'date_finished', 'production_id'],
          limit: 500,
        },
      );

      if (!workorders || workorders.length === 0) {
        return {
          monthLabel,
          totalOrders: 0,
          startedWithin1Day: 0,
          finishedWithin3Days: 0,
          sameDayStartFinish: 0,
          withSalesOrders: 0,
        };
      }

      const moIds = [...new Set(workorders.filter((w) => w.production_id && Array.isArray(w.production_id)).map((w) => (w.production_id as [number, string])[0]))];
      const moMap = new Map<number, { date_start: string; date_finished: string; origin: string }>();

      if (moIds.length > 0) {
        const mos = await this.request<Array<{
          id: number;
          date_start: string;
          date_finished: string;
          origin: string;
        }>>(
          'mrp.production',
          'search_read',
          {
            domain: [['id', 'in', moIds]],
            fields: ['id', 'date_start', 'date_finished', 'origin'],
          },
        );
        for (const mo of mos) {
          moMap.set(mo.id, mo);
        }
      }

      const origins = [...new Set([...moMap.values()].filter((m) => m.origin).map((m) => m.origin))];
      const soDateMap = new Map<string, string>();
      if (origins.length > 0) {
        const sos = await this.request<Array<{ name: string; date_order: string }>>(
          'sale.order',
          'search_read',
          {
            domain: [['name', 'in', origins]],
            fields: ['name', 'date_order'],
          },
        );
        for (const so of sos) {
          soDateMap.set(so.name, so.date_order);
        }
      }

      let startedWithin1Day = 0;
      let finishedWithin3Days = 0;
      let sameDayStartFinish = 0;
      let withSalesOrders = 0;
      const minDate = new Date(`${MANUFACTURING_PERFORMANCE_START_DATE}T00:00:00Z`);

      for (const mo of moMap.values()) {
        if (!mo.origin || !mo.date_start || !mo.date_finished) {
          continue;
        }

        const soConfirmed = parseOdooDateTime(soDateMap.get(mo.origin));
        const moStarted = parseOdooDateTime(mo.date_start);
        const moFinished = parseOdooDateTime(mo.date_finished);
        if (!soConfirmed || !moStarted || !moFinished) {
          continue;
        }
        if (soConfirmed.getTime() < minDate.getTime()) {
          continue;
        }

        withSalesOrders += 1;

        const startDeltaHours = (moStarted.getTime() - soConfirmed.getTime()) / (1000 * 60 * 60);
        const finishDeltaDays = (moFinished.getTime() - soConfirmed.getTime()) / (1000 * 60 * 60 * 24);

        if (startDeltaHours >= 0 && startDeltaHours <= 24) {
          startedWithin1Day += 1;
        }

        if (finishDeltaDays >= 0 && finishDeltaDays <= 3) {
          finishedWithin3Days += 1;
        }

        if (moStarted.toDateString() === moFinished.toDateString()) {
          sameDayStartFinish += 1;
        }
      }

      return {
        monthLabel,
        totalOrders: workorders.length,
        startedWithin1Day,
        finishedWithin3Days,
        sameDayStartFinish,
        withSalesOrders,
      };
    } catch (err) {
      console.warn('[odooClient] Failed to fetch manufacturing timing summary:', err);
      return null;
    }
  }

  /**
   * Get raw manufacturing timing rows for charting by work center or area.
   * This is scoped to the employee's allowed work centers.
   */
  async getManufacturingTimelineData(
    employeeId: number,
    employeeName: string = '',
  ): Promise<{
    monthLabel: string;
    workCenters: Array<{ id: number; name: string }>;
    records: Array<{
      moName: string;
      workCenter: string;
      product: string;
      origin: string | null;
      startedAt: string;
      finishedAt: string;
    }>;
  } | null> {
    try {
      const wcDomain: any[] = [];

      const workcenters = await this.request<Array<{ id: number; name: string }>>(
        'mrp.workcenter',
        'search_read',
        { domain: wcDomain, fields: ['id', 'name'], limit: 20 },
      );

      if (!workcenters || workcenters.length === 0) return null;
      const wcIds = workcenters.map((w) => w.id);

      const now = new Date();
      const firstDayStr = `${MANUFACTURING_PERFORMANCE_START_DATE} 00:00:00`;
      const lastDayStr = now.toISOString().split('T')[0] + ' 23:59:59';
      const monthLabel = `From 5 August 2026`;

      const workorders = await this.request<Array<{
        id: number;
        date_start: string | null;
        date_finished: string | null;
        production_id: [number, string] | false | null;
        workcenter_id: [number, string] | false | null;
      }>>(
        'mrp.workorder',
        'search_read',
        {
          domain: [
            ['workcenter_id', 'in', wcIds],
            ['state', '=', 'done'],
            ['date_finished', '>=', firstDayStr],
            ['date_finished', '<=', lastDayStr],
          ],
          fields: ['id', 'date_start', 'date_finished', 'production_id', 'workcenter_id'],
          limit: 2500,
          order: 'date_finished desc, id desc',
        },
      );

      if (!workorders || workorders.length === 0) {
        return {
          monthLabel,
          workCenters: workcenters,
          records: [],
        };
      }

      const moIds = [...new Set(workorders
        .filter((w) => w.production_id && Array.isArray(w.production_id))
        .map((w) => (w.production_id as [number, string])[0]))];

      const moMap = new Map<number, { origin: string | null; product: string }>();
      if (moIds.length > 0) {
        const mos = await this.request<Array<{
          id: number;
          origin: string | null;
          product_id: [number, string] | false | null;
        }>>(
          'mrp.production',
          'search_read',
          {
            domain: [['id', 'in', moIds]],
            fields: ['id', 'origin', 'product_id'],
          },
        );
        for (const mo of mos) {
          moMap.set(mo.id, {
            origin: mo.origin || null,
            product: Array.isArray(mo.product_id) ? mo.product_id[1] : '',
          });
        }
      }

      const records = workorders
        .map((wo) => {
          const production = Array.isArray(wo.production_id) ? moMap.get(wo.production_id[0]) : null;
          const startedAt = wo.date_start ? parseOdooDateTime(wo.date_start) : null;
          const finishedAt = wo.date_finished ? parseOdooDateTime(wo.date_finished) : null;
          const workCenter = Array.isArray(wo.workcenter_id) ? wo.workcenter_id[1] : '';
          const moName = Array.isArray(wo.production_id) ? wo.production_id[1] : '';

          if (!startedAt || !finishedAt) {
            return null;
          }

          return {
            moName,
            workCenter,
            product: production?.product || '',
            origin: production?.origin || null,
            startedAt: startedAt.toISOString(),
            finishedAt: finishedAt.toISOString(),
          };
        })
        .filter((row): row is NonNullable<typeof row> => Boolean(row))
        .sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));

      return {
        monthLabel,
        workCenters: workcenters,
        records,
      };
    } catch (err) {
      console.warn('[odooClient] Failed to fetch manufacturing timeline data:', err);
      return null;
    }
  }

  /**
   * Compare board receipts expected from incoming stock moves against board rows
   * captured in physical inventory history. Edge banding is excluded.
   */
  async getBoardRegistrationSummary(stockScope?: {
    warehouseId?: string;
    pickingTypeId?: string;
    locationId?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<{
    monthLabel: string;
    registeredBoards: number;
    expectedBoards: number;
    missingBoards: number;
    registeredMoves: number;
    expectedMoves: number;
    missingMoves?: number;
    missingBoardSheets?: number;
    expectedBoardSheets?: number;
    registeredBoardSheets?: number;
    coveragePercent: number;
    details: string;
  } | null> {
    try {
      const targetCompanyId = await this.getTargetCompanyId();
      const now = new Date();
      const defaultFromDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      const defaultToDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()).padStart(2, '0')}`;
      const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(String(stockScope?.fromDate || ''))
        ? String(stockScope!.fromDate)
        : defaultFromDate;
      const toDate = /^\d{4}-\d{2}-\d{2}$/.test(String(stockScope?.toDate || ''))
        ? String(stockScope!.toDate)
        : defaultToDate;
      const firstDayOfMonth = new Date(`${fromDate}T00:00:00`);
      const lastDayOfMonth = new Date(`${toDate}T23:59:59`);
      const firstDayStr = `${fromDate} 00:00:00`;
      const lastDayStr = `${toDate} 23:59:59`;
      const monthLabel = fromDate === defaultFromDate && toDate === defaultToDate
        ? now.toLocaleString('en-US', { month: 'long', year: 'numeric' })
        : `${fromDate} to ${toDate}`;

      const locationId = Number(stockScope?.locationId || 0) || null;
      const pickingTypeId = Number(stockScope?.pickingTypeId || 0) || null;
      const warehouseId = Number(stockScope?.warehouseId || 0) || null;

      const cuttingOrders = await this.request<Array<{
        id: number;
        name: string;
        origin: string | null;
        product_id?: [number, string] | false | null;
        product_qty?: number | null;
        date_start?: string | null;
        date_finished?: string | null;
        create_date?: string | null;
        state?: string | null;
      }>>(
        'mrp.production',
        'search_read',
        {
          domain: [
            ['company_id', '=', targetCompanyId],
            ['state', 'not in', ['cancel']],
            ['origin', '!=', false],
          ],
          fields: ['id', 'name', 'origin', 'product_id', 'product_qty', 'date_start', 'date_finished', 'create_date', 'state'],
          limit: 5000,
          order: 'date_start desc, id desc',
        },
      );

      const cuttingByOrigin = cuttingOrders.filter((mo) => isCuttingWorkOrderProductName(Array.isArray(mo.product_id) ? mo.product_id[1] : ''));
      const originNames = [...new Set(cuttingByOrigin.map((mo) => mo.origin).filter((origin): origin is string => Boolean(origin)))];

      const saleOrders = originNames.length > 0
        ? await this.request<Array<{
          id: number;
          name: string;
          date_order?: string | null;
        }>>(
          'sale.order',
          'search_read',
          {
            domain: [
              ['company_id', '=', targetCompanyId],
              ['name', 'in', originNames],
            ],
            fields: ['id', 'name', 'date_order'],
            limit: originNames.length,
            order: 'date_order desc, id desc',
          },
        )
        : [];
      const saleOrderMap = new Map<string, { id: number; date_order: string | null }>();
      saleOrders.forEach((so) => {
        saleOrderMap.set(so.name, { id: so.id, date_order: so.date_order || null });
      });

      const purchaseOrders = originNames.length > 0
        ? await this.request<Array<{
          id: number;
          name: string;
          origin: string | false | null;
          state?: string | null;
        }>>(
          'purchase.order',
          'search_read',
          {
            domain: [
              ['company_id', '=', targetCompanyId],
              ['origin', 'in', originNames],
            ],
            fields: ['id', 'name', 'origin', 'state'],
            limit: 2000,
            order: 'id desc',
          },
        )
        : [];
      const purchaseOrderIds = purchaseOrders.map((po) => po.id);
      const purchaseLines = purchaseOrderIds.length > 0
        ? await this.request<Array<{
          id: number;
          order_id: [number, string] | false | null;
          product_id?: [number, string] | false | null;
          product_qty?: number | null;
        }>>(
          'purchase.order.line',
          'search_read',
          {
            domain: [
              ['order_id', 'in', purchaseOrderIds],
            ],
            fields: ['id', 'order_id', 'product_id', 'product_qty'],
            limit: 5000,
            order: 'id asc',
          },
        )
        : [];
      const purchaseLinesByOrigin = new Map<string, Array<{
        id: number;
        product_id?: [number, string] | false | null;
        product_qty?: number | null;
      }>>();
      const purchaseOrderById = new Map<number, string>();
      purchaseOrders.forEach((po) => {
        if (po.origin) {
          purchaseOrderById.set(po.id, po.origin);
        }
      });
      purchaseLines.forEach((line) => {
        if (!Array.isArray(line.order_id)) {
          return;
        }
        const origin = purchaseOrderById.get(line.order_id[0]);
        if (!origin) {
          return;
        }
        if (!purchaseLinesByOrigin.has(origin)) {
          purchaseLinesByOrigin.set(origin, []);
        }
        purchaseLinesByOrigin.get(origin)!.push(line);
      });

      const physicalMoves = await this.request<Array<{
        id: number;
        product_id?: [number, string] | false | null;
        quantity?: number | null;
        product_uom_qty?: number | null;
        reference?: string | null;
        origin?: string | null;
        state?: string | null;
        is_inventory?: boolean | null;
        location_dest_id?: [number, string] | false | null;
        company_id?: [number, string] | false | null;
        date?: string | null;
      }>>(
        'stock.move',
        'search_read',
        {
          domain: [
            ['company_id', '=', targetCompanyId],
            ['state', '=', 'done'],
            ['date', '>=', firstDayStr],
            ['date', '<=', lastDayStr],
          ],
          fields: ['id', 'product_id', 'quantity', 'product_uom_qty', 'reference', 'origin', 'state', 'is_inventory', 'location_dest_id', 'company_id', 'date'],
          limit: 5000,
          order: 'date desc, id desc',
        },
      );

      const boardPurchasesByOrigin = new Set<string>();
      for (const origin of originNames) {
        const lines = purchaseLinesByOrigin.get(origin) || [];
        if (lines.some((line) => isBoardProductName(Array.isArray(line.product_id) ? line.product_id[1] : ''))) {
          boardPurchasesByOrigin.add(origin);
        }
      }

      const dueCuttingOrders = cuttingByOrigin.filter((mo) => {
        if (!mo.origin) {
          return false;
        }
        if (boardPurchasesByOrigin.has(mo.origin)) {
          return false;
        }
        const soDateRaw = saleOrderMap.get(mo.origin)?.date_order || null;
        if (!soDateRaw) return false;
        const soDate = parseOdooDateTime(soDateRaw);
        if (!soDate) return false;
        return soDate >= firstDayOfMonth && soDate <= lastDayOfMonth;
      });

      const dueMoIds = dueCuttingOrders.map((mo) => mo.id);
      const moComponents = dueMoIds.length > 0
        ? await this.getBulkManufacturingOrderComponents(dueMoIds)
        : [];
      const componentsByMoId = new Map<number, typeof moComponents>();
      moComponents.forEach((c) => {
        if (c.raw_material_production_id) {
          const moId = c.raw_material_production_id[0];
          if (!componentsByMoId.has(moId)) componentsByMoId.set(moId, []);
          componentsByMoId.get(moId)!.push(c);
        }
      });

      let totalExpectedBoardSheets = 0;
      let totalRegisteredBoardSheets = 0;

      const registeredCuttingOrders = dueCuttingOrders.filter((mo) => {
        const comps = componentsByMoId.get(mo.id) || [];
        const boardComps = comps.filter((c) => {
          const compName = Array.isArray(c.product_id) ? c.product_id[1] : '';
          return isBoardProductName(compName);
        });

        const soDate = saleOrderMap.get(mo.origin || '')?.date_order || mo.create_date;
        const soDay = soDate ? soDate.slice(0, 10) : '';

        const moRequiredSheets = boardComps.length > 0
          ? boardComps.reduce((sum, c) => sum + (c.product_uom_qty || 0), 0)
          : Math.max(1, Math.round(mo.product_qty || 1));
        totalExpectedBoardSheets += moRequiredSheets;

        const moName = String(mo.name || '').trim();
        const soName = String(mo.origin || '').trim();
        const moveMatchesMoOrSo = (move: typeof physicalMoves[0]) => {
          const ref = String(move.reference || '').trim();
          const orig = String(move.origin || '').trim();
          return Boolean(
            (moName && (ref === moName || orig === moName || ref.includes(moName) || orig.includes(moName))) ||
            (soName && (ref === soName || orig === soName || ref.includes(soName) || orig.includes(soName)))
          );
        };

        let isRegistered = false;
        let moRegisteredSheets = 0;

        if (!boardComps.length) {
          if (['done', 'to_close', 'progress'].includes(mo.state || '')) {
            isRegistered = true;
          } else {
            isRegistered = physicalMoves.some((move) => {
              const moveDay = move.date ? move.date.slice(0, 10) : '';
              const pName = Array.isArray(move.product_id) ? move.product_id[1] : '';
              return moveMatchesMoOrSo(move) && moveDay >= soDay && isBoardProductName(pName) && isPhysicalInventoryMove(move, locationId);
            });
          }
          moRegisteredSheets = isRegistered ? moRequiredSheets : 0;
        } else {
          if (['done', 'to_close'].includes(mo.state || '')) {
            isRegistered = true;
            moRegisteredSheets = moRequiredSheets;
          } else {
            const allCompsRegistered = boardComps.every((c) => {
              const required = c.product_uom_qty || 0;
              const reserved = c.quantity || 0;
              if (reserved >= required && required > 0) return true;

              const compName = Array.isArray(c.product_id) ? c.product_id[1] : '';
              return physicalMoves.some((move) => {
                const moveDay = move.date ? move.date.slice(0, 10) : '';
                const pName = Array.isArray(move.product_id) ? move.product_id[1] : '';
                return moveMatchesMoOrSo(move) && moveDay >= soDay && pName.toLowerCase() === compName.toLowerCase() && isPhysicalInventoryMove(move, locationId);
              });
            });
            isRegistered = allCompsRegistered;
            if (isRegistered) {
              moRegisteredSheets = moRequiredSheets;
            } else {
              moRegisteredSheets = boardComps.reduce((sum, c) => sum + Math.min(c.product_uom_qty || 0, c.quantity || 0), 0);
            }
          }
        }

        totalRegisteredBoardSheets += moRegisteredSheets;
        return isRegistered;
      });

      const expectedMoves = dueCuttingOrders.length;
      const registeredMoves = registeredCuttingOrders.length;
      const missingMoves = Math.max(0, expectedMoves - registeredMoves);

      const expectedBoards = expectedMoves;
      const registeredBoards = registeredMoves;
      const missingBoards = missingMoves;

      const expectedBoardSheets = Math.round(totalExpectedBoardSheets);
      const registeredBoardSheets = Math.round(totalRegisteredBoardSheets);
      const missingBoardSheets = Math.max(0, expectedBoardSheets - registeredBoardSheets);

      const coveragePercent = expectedBoards > 0
        ? Math.min(100, Math.max(0, Math.round((registeredBoards / expectedBoards) * 100)))
        : 0;

      const details = `Period ${fromDate} to ${toDate} | Cutting MOs due on SO confirmation day: ${expectedBoards} | MOs with physical inventory logged: ${registeredBoards} | Missing same-day MO board entries: ${missingBoards}${missingBoardSheets > 0 ? ` (${missingBoardSheets} boards needed)` : ''} | Board purchase component found: ${boardPurchasesByOrigin.size} excluded | Edge banding excluded`;

      return {
        monthLabel,
        registeredBoards,
        expectedBoards,
        missingBoards,
        registeredMoves,
        expectedMoves,
        missingMoves,
        missingBoardSheets,
        expectedBoardSheets,
        registeredBoardSheets,
        coveragePercent,
        details,
      };
    } catch (err) {
      console.warn('[odooClient] Failed to fetch board registration summary:', err);
      return null;
    }
  }

  /**
   * Get the client name for a Sale Order by its name/number.
   */
  async getSaleOrderClient(soName: string): Promise<string | null> {
    const targetCompanyId = await this.getTargetCompanyId();
    const sos = await this.request<Array<{ partner_id: [number, string] }>>(
      'sale.order', 'search_read',
      {
        domain: [
          ['name', '=', soName],
          ['company_id', '=', targetCompanyId],
        ],
        fields: ['partner_id'],
        limit: 1,
      },
    );
    return sos[0] && Array.isArray(sos[0].partner_id) ? sos[0].partner_id[1] : null;
  }

  private classifyWriteError(error: unknown): OdooWriteErrorType {
    if (error instanceof OdooClientError) {
      if (!error.statusCode) {
        return 'network_error';
      }

      if (error.statusCode === 401 || error.statusCode === 403) {
        return 'access_denied';
      }

      if (/access/i.test(error.message) && /denied|forbidden|not allowed/i.test(error.message)) {
        return 'access_denied';
      }

      if (/field/i.test(error.message) && /exist|unknown|invalid/i.test(error.message)) {
        return 'invalid_field';
      }

      return 'api_failure';
    }

    return 'network_error';
  }

  private static readonly SAFE_RETRY_METHODS = new Set([
    'search_read',
    'read',
    'search_count',
    'fields_get',
    'check_access_rights',
  ]);

  private isTransientNetworkError(error: unknown): boolean {
    if (!axios.isAxiosError(error)) {
      return false;
    }
    const code = String(error.code || '').toUpperCase();
    const message = String(error.message || '').toLowerCase();
    return (
      code === 'ECONNRESET' ||
      code === 'EPIPE' ||
      code === 'ETIMEDOUT' ||
      code === 'ECONNABORTED' ||
      code === 'ENOTFOUND' ||
      message.includes('socket hang up') ||
      message.includes('network socket disconnected') ||
      message.includes('client network socket disconnected')
    );
  }

  private async request<T>(
    model: string,
    method: string,
    payload: Record<string, unknown>,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ) {
    const canRetryTransient = OdooClient.SAFE_RETRY_METHODS.has(method);
    const maxTransientRetries = canRetryTransient ? 2 : 0;
    let rateLimitAttempt = 0;
    let transientAttempt = 0;
    try {
      while (true) {
        if (options?.signal?.aborted) {
          throw new OdooClientError('Odoo request cancelled before execution.', 499);
        }

        let response;
        try {
          response = await enqueueOdooRequest(
            () =>
              odooAxios.post<T | OdooErrorResponse>(
                `${this.json2BaseUrl}/${model}/${method}`,
                payload,
                {
                  headers: this.buildHeaders(),
                  timeout: options?.timeoutMs ?? this.timeoutMs,
                  validateStatus: () => true,
                },
              ),
            {
              signal: options?.signal,
              label: `${model}.${method}`,
            },
          );
        } catch (netError) {
          if (
            canRetryTransient &&
            transientAttempt < maxTransientRetries &&
            !options?.signal?.aborted &&
            this.isTransientNetworkError(netError)
          ) {
            transientAttempt += 1;
            await this.wait(1500 * transientAttempt);
            continue;
          }
          throw netError;
        }

        if (response.status >= 200 && response.status < 300) {
          return response.data as T;
        }

        if (response.status === 429 && rateLimitAttempt < this.maxRateLimitRetries) {
          if (options?.signal?.aborted) {
            throw new OdooClientError('Odoo request cancelled before retry.', 499);
          }
          const retryAfterSeconds = Number(response.headers?.['retry-after']);
          const retryAfterMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
            ? retryAfterSeconds * 1000
            : this.rateLimitRetryBaseMs * 2 ** rateLimitAttempt;
          rateLimitAttempt += 1;
          await this.wait(retryAfterMs);
          continue;
        }

        if (
          canRetryTransient &&
          (response.status === 502 || response.status === 503 || response.status === 504) &&
          transientAttempt < maxTransientRetries &&
          !options?.signal?.aborted
        ) {
          transientAttempt += 1;
          await this.wait(1500 * transientAttempt);
          continue;
        }

        throw new OdooClientError(
          this.extractErrorMessage(response.data, response.status),
          response.status,
          response.data,
        );
      }
    } catch (error) {
      if (error instanceof OdooClientError) {
        throw error;
      }

      if (axios.isAxiosError(error)) {
        throw new OdooClientError(
          this.extractAxiosMessage(error, model, method),
          error.response?.status,
          {
            code: error.code,
            model,
            method,
          },
        );
      }

      throw error;
    }
  }

  private buildHeaders() {
    return {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: `bearer ${this.credentials.apiKey}`,
      ...(this.credentials.database.trim()
        ? { 'X-Odoo-Database': this.credentials.database.trim() }
        : {}),
      'User-Agent': 'odoo-job-summary-extractor-node',
      Connection: 'close',
    };
  }

  private async authenticateWebSession(force = false) {
    const sharedSession = sharedOdooWebSessions.get(this.webSessionKey);
    if (!force && sharedSession?.authenticated) {
      this.webSessionCookie = sharedSession.cookie;
      this.webSessionContext = sharedSession.context;
      return;
    }
    if (!force && sharedSession?.awaitingOtp) {
      throw new OdooClientError(
        'Odoo is waiting for the two-factor authentication code. An administrator must verify it in Settings.',
        428,
      );
    }
    if (this.webSessionCookie && !force) {
      return;
    }

    const response = await enqueueOdooRequest(() =>
      odooAxios.post<OdooJsonRpcResponse<{
        uid?: number;
        user_context?: Record<string, unknown>;
      }>>(
        `${this.baseUrl}/web/session/authenticate`,
        {
          jsonrpc: '2.0',
          method: 'call',
          params: {
            db: this.credentials.database.trim(),
            login: this.credentials.username,
            password: this.credentials.shopFloorPassword || this.credentials.apiKey,
          },
          id: ++this.webRpcSequence,
        },
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'User-Agent': 'odoo-job-summary-extractor-node',
          },
          timeout: this.timeoutMs,
          validateStatus: () => true,
        },
      ),
    );

    const responseCookie = this.mergeResponseCookies('', response.headers['set-cookie']);
    if (response.status < 200 || response.status >= 300 || response.data?.error) {
      const authenticationError = this.extractWebRpcError(
        response.data,
        response.status,
        'web session authentication',
      );
      if (responseCookie && /access denied|two-factor|authentication code|verification code|otp/i.test(authenticationError)) {
        this.webSessionCookie = responseCookie;
        this.webSessionContext = {};
        sharedOdooWebSessions.set(this.webSessionKey, {
          cookie: responseCookie,
          context: {},
          authenticated: false,
          awaitingOtp: true,
          updatedAt: Date.now(),
        });
        throw new OdooClientError(
          'Odoo accepted the account password and is waiting for its two-factor authentication code.',
          428,
          response.data,
        );
      }
      throw new OdooClientError(
        authenticationError,
        response.status,
        response.data,
      );
    }

    if (!response.data?.result?.uid) {
      if (responseCookie) {
        const sessionProbe = await enqueueOdooRequest(() =>
          odooAxios.post<OdooJsonRpcResponse<{
            uid?: number;
            user_context?: Record<string, unknown>;
          }>>(
            `${this.baseUrl}/web/session/get_session_info`,
            { jsonrpc: '2.0', method: 'call', params: {}, id: ++this.webRpcSequence },
            {
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                Cookie: responseCookie,
                'User-Agent': 'odoo-job-summary-extractor-node',
              },
              timeout: this.timeoutMs,
              validateStatus: () => true,
            },
          ),
        );
        if (
          sessionProbe.status >= 200 &&
          sessionProbe.status < 300 &&
          !sessionProbe.data?.error &&
          sessionProbe.data?.result?.uid
        ) {
          const authenticatedCookie = this.mergeResponseCookies(
            responseCookie,
            sessionProbe.headers['set-cookie'],
          );
          const context = sessionProbe.data.result.user_context || {};
          this.webSessionCookie = authenticatedCookie;
          this.webSessionContext = context;
          sharedOdooWebSessions.set(this.webSessionKey, {
            cookie: authenticatedCookie,
            context,
            authenticated: true,
            awaitingOtp: false,
            updatedAt: Date.now(),
          });
          return;
        }

        this.webSessionCookie = responseCookie;
        this.webSessionContext = {};
        sharedOdooWebSessions.set(this.webSessionKey, {
          cookie: responseCookie,
          context: {},
          authenticated: false,
          awaitingOtp: true,
          updatedAt: Date.now(),
        });
        throw new OdooClientError(
          'Odoo accepted the account password and is waiting for its two-factor authentication code.',
          428,
          response.data,
        );
      }
      throw new OdooClientError(
        'The configured Odoo account could not open an authenticated Shop Floor session. Save its normal Odoo web password in Settings.',
        401,
        response.data,
      );
    }

    const sessionCookie = responseCookie;
    if (!sessionCookie) {
      throw new OdooClientError(
        'Odoo authenticated the account but did not return a Shop Floor session cookie.',
        502,
      );
    }

    this.webSessionCookie = sessionCookie;
    this.webSessionContext = response.data.result.user_context || {};
    sharedOdooWebSessions.set(this.webSessionKey, {
      cookie: sessionCookie,
      context: this.webSessionContext,
      authenticated: true,
      awaitingOtp: false,
      updatedAt: Date.now(),
    });
  }

  async beginShopFloorSession(): Promise<{ connected: boolean; requiresOtp: boolean }> {
    sharedOdooWebSessions.delete(this.webSessionKey);
    this.webSessionCookie = null;
    this.webSessionContext = {};

    const loginPage = await enqueueOdooRequest(() =>
      odooAxios.get<string>(
        `${this.baseUrl}/web/login`,
        {
          params: { db: this.credentials.database.trim(), redirect: '/web' },
          headers: { 'User-Agent': 'odoo-job-summary-extractor-node' },
          timeout: this.timeoutMs,
          maxRedirects: 0,
          responseType: 'text',
          validateStatus: () => true,
        },
      ),
    );
    if (loginPage.status < 200 || loginPage.status >= 400) {
      throw new OdooClientError(
        `Could not open the Odoo login page (${loginPage.status}).`,
        loginPage.status,
      );
    }
    const initialCookie = this.mergeResponseCookies('', loginPage.headers['set-cookie']);
    const csrfToken =
      loginPage.data.match(/name=["']csrf_token["'][^>]*value=["']([^"']+)["']/i)?.[1] ||
      loginPage.data.match(/value=["']([^"']+)["'][^>]*name=["']csrf_token["']/i)?.[1];
    if (!initialCookie || !csrfToken) {
      throw new OdooClientError('Odoo did not provide a valid web-login session.', 502);
    }

    const loginBody = new URLSearchParams({
      csrf_token: csrfToken,
      db: this.credentials.database.trim(),
      login: this.credentials.username,
      password: this.credentials.shopFloorPassword || '',
      redirect: '/web',
    }).toString();
    const loginResponse = await enqueueOdooRequest(() =>
      odooAxios.post<string>(
        `${this.baseUrl}/web/login`,
        loginBody,
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Cookie: initialCookie,
            'User-Agent': 'odoo-job-summary-extractor-node',
          },
          timeout: this.timeoutMs,
          maxRedirects: 0,
          responseType: 'text',
          validateStatus: () => true,
        },
      ),
    );
    const loginCookie = this.mergeResponseCookies(
      initialCookie,
      loginResponse.headers['set-cookie'],
    );
    const location = String(loginResponse.headers.location || '');

    if (/\/web\/login\/totp/i.test(location)) {
      const otpPage = await enqueueOdooRequest(() =>
        odooAxios.get<string>(
          new URL(location, this.baseUrl).toString(),
          {
            headers: {
              Cookie: loginCookie,
              'User-Agent': 'odoo-job-summary-extractor-node',
            },
            timeout: this.timeoutMs,
            maxRedirects: 0,
            responseType: 'text',
            validateStatus: () => true,
          },
        ),
      );
      const otpCookie = this.mergeResponseCookies(loginCookie, otpPage.headers['set-cookie']);
      const otpCsrfToken =
        otpPage.data.match(/name=["']csrf_token["'][^>]*value=["']([^"']+)["']/i)?.[1] ||
        otpPage.data.match(/value=["']([^"']+)["'][^>]*name=["']csrf_token["']/i)?.[1];
      sharedOdooWebSessions.set(this.webSessionKey, {
        cookie: otpCookie,
        context: {},
        authenticated: false,
        awaitingOtp: true,
        csrfToken: otpCsrfToken,
        updatedAt: Date.now(),
      });
      this.webSessionCookie = otpCookie;
      return { connected: false, requiresOtp: true };
    }

    const sessionInfoResponse = await enqueueOdooRequest(() =>
      odooAxios.post<OdooJsonRpcResponse<{
        uid?: number;
        user_context?: Record<string, unknown>;
      }>>(
        `${this.baseUrl}/web/session/get_session_info`,
        { jsonrpc: '2.0', method: 'call', params: {}, id: ++this.webRpcSequence },
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            Cookie: loginCookie,
            'User-Agent': 'odoo-job-summary-extractor-node',
          },
          timeout: this.timeoutMs,
          validateStatus: () => true,
        },
      ),
    );
    if (
      sessionInfoResponse.status < 200 ||
      sessionInfoResponse.status >= 300 ||
      sessionInfoResponse.data?.error ||
      !sessionInfoResponse.data?.result?.uid
    ) {
      throw new OdooClientError(
        'Odoo did not accept the configured username and web password.',
        401,
        sessionInfoResponse.data,
      );
    }
    const finalCookie = this.mergeResponseCookies(
      loginCookie,
      sessionInfoResponse.headers['set-cookie'],
    );
    const context = sessionInfoResponse.data.result.user_context || {};
    this.webSessionCookie = finalCookie;
    this.webSessionContext = context;
    sharedOdooWebSessions.set(this.webSessionKey, {
      cookie: finalCookie,
      context,
      authenticated: true,
      awaitingOtp: false,
      updatedAt: Date.now(),
    });
    return { connected: true, requiresOtp: false };
  }

  async verifyShopFloorOtp(code: string): Promise<{ connected: true }> {
    const normalizedCode = code.replace(/\s+/g, '');
    if (!/^\d{4,10}$/.test(normalizedCode)) {
      throw new OdooClientError('Enter the numeric authentication code sent by Odoo.', 400);
    }
    const pendingSession = sharedOdooWebSessions.get(this.webSessionKey);
    if (!pendingSession?.awaitingOtp || !pendingSession.cookie) {
      throw new OdooClientError(
        'No Odoo authentication code is currently pending. Request a new code first.',
        409,
      );
    }

    const formBody = new URLSearchParams({
      ...(pendingSession.csrfToken ? { csrf_token: pendingSession.csrfToken } : {}),
      totp_token: normalizedCode,
      redirect: '/web',
      remember: '1',
    }).toString();
    const response = await enqueueOdooRequest(() =>
      odooAxios.post(
        `${this.baseUrl}/web/login/totp`,
        formBody,
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Cookie: pendingSession.cookie,
            'User-Agent': 'odoo-job-summary-extractor-node',
          },
          maxRedirects: 0,
          timeout: this.timeoutMs,
          responseType: 'text',
          validateStatus: () => true,
        },
      ),
    );
    const cookie = this.mergeResponseCookies(
      pendingSession.cookie,
      response.headers['set-cookie'],
    );

    const sessionInfoResponse = await enqueueOdooRequest(() =>
      odooAxios.post<OdooJsonRpcResponse<{
        uid?: number;
        user_context?: Record<string, unknown>;
      }>>(
        `${this.baseUrl}/web/session/get_session_info`,
        { jsonrpc: '2.0', method: 'call', params: {}, id: ++this.webRpcSequence },
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            Cookie: cookie,
            'User-Agent': 'odoo-job-summary-extractor-node',
          },
          timeout: this.timeoutMs,
          validateStatus: () => true,
        },
      ),
    );
    if (
      sessionInfoResponse.status < 200 ||
      sessionInfoResponse.status >= 300 ||
      sessionInfoResponse.data?.error ||
      !sessionInfoResponse.data?.result?.uid
    ) {
      throw new OdooClientError(
        'Odoo did not accept that authentication code. Request a new code or enter the latest code received.',
        401,
        sessionInfoResponse.data,
      );
    }

    const finalCookie = this.mergeResponseCookies(
      cookie,
      sessionInfoResponse.headers['set-cookie'],
    );
    const context = sessionInfoResponse.data.result.user_context || {};
    this.webSessionCookie = finalCookie;
    this.webSessionContext = context;
    sharedOdooWebSessions.set(this.webSessionKey, {
      cookie: finalCookie,
      context,
      authenticated: true,
      awaitingOtp: false,
      updatedAt: Date.now(),
    });
    return { connected: true };
  }

  private mergeResponseCookies(
    existingCookie: string,
    setCookieHeaders: string[] | undefined,
  ) {
    const cookies = new Map<string, string>();
    for (const part of existingCookie.split(/;\s*/).filter(Boolean)) {
      const separatorIndex = part.indexOf('=');
      if (separatorIndex > 0) {
        cookies.set(part.slice(0, separatorIndex), part.slice(separatorIndex + 1));
      }
    }
    for (const header of setCookieHeaders || []) {
      const cookiePart = header.split(';', 1)[0];
      const separatorIndex = cookiePart.indexOf('=');
      if (separatorIndex > 0) {
        cookies.set(cookiePart.slice(0, separatorIndex), cookiePart.slice(separatorIndex + 1));
      }
    }
    return [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  private async callNativeShopFloorMethod<T>(
    model: string,
    method: string,
    args: unknown[],
    kwargs: Record<string, unknown> = {},
    retrySession = true,
  ): Promise<T> {
    await this.authenticateWebSession();
    const context = {
      ...this.webSessionContext,
      ...(
        kwargs.context && typeof kwargs.context === 'object'
          ? kwargs.context as Record<string, unknown>
          : {}
      ),
    };
    const response = await enqueueOdooRequest(() =>
      odooAxios.post<OdooJsonRpcResponse<T>>(
        `${this.baseUrl}/web/dataset/call_kw/${encodeURIComponent(model)}/${encodeURIComponent(method)}`,
        {
          jsonrpc: '2.0',
          method: 'call',
          params: {
            model,
            method,
            args,
            kwargs: {
              ...kwargs,
              context,
            },
          },
          id: ++this.webRpcSequence,
        },
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            Cookie: this.webSessionCookie || '',
            'User-Agent': 'odoo-job-summary-extractor-node',
            'X-Requested-With': 'XMLHttpRequest',
          },
          timeout: this.timeoutMs,
          validateStatus: () => true,
        },
      ),
    );

    const sessionExpired =
      response.status === 401 ||
      /session.*expired|not authenticated/i.test(this.extractWebRpcError(response.data, response.status, method));
    if (sessionExpired && retrySession) {
      sharedOdooWebSessions.delete(this.webSessionKey);
      this.webSessionCookie = null;
      this.webSessionContext = {};
      await this.authenticateWebSession(true);
      return this.callNativeShopFloorMethod<T>(model, method, args, kwargs, false);
    }

    if (response.status < 200 || response.status >= 300 || response.data?.error) {
      throw new OdooClientError(
        this.extractWebRpcError(response.data, response.status, `${model}.${method}`),
        response.status,
        response.data,
      );
    }
    return response.data.result as T;
  }

  private extractWebRpcError(
    payload: OdooJsonRpcResponse<unknown> | undefined,
    status: number,
    operation: string,
  ) {
    const error = payload?.error;
    const details = error?.data?.message || error?.message;
    return details
      ? `Odoo ${operation} failed: ${details}`
      : `Odoo ${operation} failed (${status}).`;
  }

  /**
   * Fetch team penalty metrics: unmarked deliveries and undone receipts.
   */
  async getTeamPenalties(stockScope?: { warehouseId?: string; pickingTypeId?: string }): Promise<{ unmarkedDeliveries: number; undoneReceipts: number }> {
    try {
      const scopedWarehouseId = Number(stockScope?.warehouseId || 0);
      if (scopedWarehouseId > 0) {
        const warehouse = await this.getVerifiedTargetWarehouse(scopedWarehouseId);
        const scopedPickings = await this.searchReadRecords<{ name: string; picking_type_code: string }>('stock.picking', {
          domain: [['company_id', '=', warehouse.companyId], ['picking_type_id.warehouse_id', '=', warehouse.id], ['state', 'in', ['waiting', 'confirmed', 'assigned']]],
          fields: ['name', 'picking_type_code'],
          limit: 2000,
        });
        return {
          unmarkedDeliveries: scopedPickings.filter((p) => p.picking_type_code === 'outgoing' && String(p.name || '').toUpperCase().startsWith(`${warehouse.code}/OUT/`)).length,
          undoneReceipts: scopedPickings.filter((p) => p.picking_type_code === 'incoming' && String(p.name || '').toUpperCase().startsWith(`${warehouse.code}/IN/`)).length,
        };
      }

      const pickings = await this.request<Array<{ picking_type_code: string; state: string }>>(
        'stock.picking',
        'search_read',
        {
          domain: [['state', 'not in', ['done', 'cancel']]],
          fields: ['picking_type_code', 'state'],
        }
      );

      let unmarkedDeliveries = 0;
      let undoneReceipts = 0;

      for (const p of pickings) {
        if (p.picking_type_code === 'outgoing') unmarkedDeliveries++;
      }

      const pickingTypeId = String(stockScope?.pickingTypeId || '').trim();
      if (pickingTypeId) {
        const receiptCounters = await this.request<Array<{ count_picking: number }>>(
          'stock.picking.type',
          'search_read',
          {
            domain: [['id', '=', Number(pickingTypeId)]],
            fields: ['count_picking'],
            limit: 1,
          },
        );

        undoneReceipts = Number(receiptCounters[0]?.count_picking || 0);
      } else if (String(stockScope?.warehouseId || '').trim()) {
        const warehouseId = Number(stockScope?.warehouseId || 0);
        if (warehouseId > 0) {
          const warehouses = await this.request<Array<{ in_type_id: [number, string] | false }>>(
            'stock.warehouse',
            'search_read',
            {
              domain: [['id', '=', warehouseId]],
              fields: ['in_type_id'],
              limit: 1,
            },
          );
          const inTypeId = Array.isArray(warehouses[0]?.in_type_id) ? warehouses[0].in_type_id[0] : null;
          if (inTypeId) {
            const receiptCounters = await this.request<Array<{ count_picking: number }>>(
              'stock.picking.type',
              'search_read',
              {
                domain: [['id', '=', inTypeId]],
                fields: ['count_picking'],
                limit: 1,
              },
            );
            undoneReceipts = Number(receiptCounters[0]?.count_picking || 0);
          } else {
            undoneReceipts = pickings.filter((p) => p.picking_type_code === 'incoming').length;
          }
        }
      } else {
        undoneReceipts = pickings.filter((p) => p.picking_type_code === 'incoming').length;
      }

      return { unmarkedDeliveries, undoneReceipts };
    } catch {
      return { unmarkedDeliveries: 0, undoneReceipts: 0 };
    }
  }

  private extractErrorMessage(data: unknown, status: number): string {
    if (data && typeof data === 'object') {
      const payload = data as any;
      if (payload.message) {
        return payload.message;
      }
      if (payload.error?.data?.message) {
        return payload.error.data.message;
      }
      if (payload.error?.message) {
        return payload.error.message;
      }
      if (payload.name) {
        return `${payload.name} (${status})`;
      }
    }

    return `Odoo API request failed with status ${status}.`;
  }

  private extractAxiosMessage(error: AxiosError, model: string, method: string): string {
    if (error.response) {
      return `Odoo API request failed with status ${error.response.status} while calling ${model}/${method}.`;
    }

    if (error.code === 'ECONNABORTED') {
      return `Odoo request timed out while calling ${model}/${method}.`;
    }

    return error.message;
  }

  /**
   * Get all active maintenance equipment from Odoo.
   */
  async getMaintenanceEquipment(): Promise<Array<{ id: number; name: string }>> {
    return this.searchReadRecords<{ id: number; name: string }>('maintenance.equipment', {
      domain: [],
      fields: ['id', 'name', 'state'],
      order: 'name asc',
    });
  }

  /**
   * Get maintenance requests from Odoo.
   */
  async getMaintenanceRequests(limit = 50): Promise<any[]> {
    return this.searchReadRecords<any>('maintenance.request', {
      domain: [],
      fields: [
        'id',
        'name',
        'description',
        'employee_id',
        'request_date',
        'close_date',
        'stage_id',
        'priority',
      ],
      limit,
      order: 'request_date desc, id desc',
    });
  }

  /**
   * Create a new maintenance request in Odoo.
   */
  async createMaintenanceRequest(input: {
    equipmentId: number | null;
    machineName: string;
    description: string;
    employeeId: number | null;
    priority: string;
  }): Promise<number> {
    return this.createRecord('maintenance.request', {
      name: `Breakdown: ${input.machineName}`,
      description: input.description,
      equipment_id: input.equipmentId || false,
      employee_id: input.employeeId || false,
      maintenance_type: 'corrective',
      priority: input.priority,
      request_date: new Date().toISOString().split('T')[0],
    });
  }

  /**
   * Resolve a maintenance request in Odoo by setting stage to 'Repaired'.
   */
  async resolveMaintenanceRequest(id: number): Promise<boolean> {
    const stages = await this.searchReadRecords<{ id: number; name: string }>('maintenance.stage', {
      domain: [['name', '=', 'Repaired']],
      fields: ['id'],
      limit: 1,
    });
    const stageId = stages && stages.length > 0 ? stages[0].id : 3;
    return this.writeRecord('maintenance.request', [id], {
      stage_id: stageId,
      close_date: new Date().toISOString().split('T')[0],
    });
  }

  /**
   * Get active equipment assigned to an employee in Odoo.
   */
  async getEmployeeAssignedEquipment(employeeId: number): Promise<Array<{ id: number; name: string; assign_date: string | null; serial_no: string | null }>> {
    return this.searchReadRecords<any>('maintenance.equipment', {
      domain: [['employee_id', '=', employeeId]],
      fields: ['id', 'name', 'assign_date', 'serial_no'],
      order: 'assign_date desc, name asc',
    });
  }

  /**
   * Get all active equipments assigned to any employee in Odoo.
   */
  async getBulkAssignedEquipment(): Promise<Array<{ id: number; name: string; employee_id: [number, string]; assign_date: string | null }>> {
    return this.searchReadRecords<any>('maintenance.equipment', {
      domain: [['employee_id', '!=', false]],
      fields: ['id', 'name', 'employee_id', 'assign_date'],
      limit: 2000,
    });
  }

  /**
   * Assign an equipment by name to an employee identified by email.
   * If the equipment does not exist in Odoo, it creates one.
   */
  async assignEquipmentToEmployee(email: string, itemName: string, assignDate: string): Promise<boolean> {
    try {
      const employee = await this.findEmployeeByWorkEmail(email);
      if (!employee) {
        throw new Error(`Employee with email ${email} not found in Odoo.`);
      }

      // Search for equipment by name
      const equipments = await this.searchReadRecords<{ id: number }>('maintenance.equipment', {
        domain: [['name', '=', itemName]],
        fields: ['id'],
        limit: 1,
      });

      let equipmentId: number;
      if (equipments && equipments.length > 0) {
        equipmentId = equipments[0].id;
      } else {
        // Create new equipment
        equipmentId = await this.createRecord('maintenance.equipment', {
          name: itemName,
        });
      }

      // Assign to employee
      await this.writeRecord('maintenance.equipment', [equipmentId], {
        employee_id: employee.id,
        assign_date: assignDate,
      });
      return true;
    } catch (err) {
      console.error('[OdooClient] Failed to assign equipment to employee:', err);
      throw err;
    }
  }

  async getBoardProducts(warehouseId?: number): Promise<Array<{
    id: number; name: string; qty_available: number; free_qty: number;
    virtual_available: number; incoming_qty: number; outgoing_qty: number;
  }>> {
    let categoryId: number | null = null;
    try {
      const categories = await this.searchReadRecords<{ id: number }>('product.category', {
        domain: [['complete_name', '=', 'Goods / Boards']],
        fields: ['id'],
        limit: 1,
      });
      if (categories && categories.length > 0) {
        categoryId = categories[0].id;
      }
    } catch (err) {
      console.warn('[OdooClient] Failed to fetch product category for boards:', err);
    }

    if (categoryId === null) {
      throw new Error('The Odoo product category "Goods / Boards" could not be found.');
    }

    // Board Logging must only offer products in Goods / Boards (including its
    // child categories). Name-based fallbacks can leak unrelated products into
    // the picker, so keep this domain deliberately strict.
    const domain: any[] = [
      ['active', '=', true],
      ['type', 'in', ['product', 'consu']],
      ['categ_id', 'child_of', categoryId],
      ['name', 'not ilike', 'Cutting%'],
    ];

    const products = await this.searchReadRecords<any>('product.product', {
      domain,
      fields: ['id', 'name', 'qty_available', 'free_qty', 'virtual_available', 'incoming_qty', 'outgoing_qty'],
      limit: 1000,
      order: 'name asc',
      context: warehouseId && warehouseId > 0 ? { warehouse: warehouseId } : undefined,
    });
    return products.map(p => ({
      id: p.id,
      name: p.name,
      qty_available: Number(p.qty_available || 0),
      free_qty: Number(p.free_qty ?? p.qty_available ?? 0),
      virtual_available: Number(p.virtual_available ?? p.qty_available ?? 0),
      incoming_qty: Number(p.incoming_qty || 0),
      outgoing_qty: Number(p.outgoing_qty || 0),
    }));
  }

  /**
   * Get active customers from Odoo.
   */
  async getOdooCustomers(limit = 500): Promise<Array<{ id: number; name: string }>> {
    return this.searchPartners('', limit);
  }

  /**
   * Search partner records from Odoo using the broadest practical match set.
   * This keeps board intake usable even when the desired client is not in the
   * first active-customer page or when Odoo stores the client as a contact,
   * company, or archived partner record.
   */
  async searchPartners(searchTerm: string, limit = 500): Promise<Array<{
    id: number;
    name: string;
    email?: string | null;
    phone?: string | null;
    ref?: string | null;
    active?: boolean | null;
  }>> {
    const trimmed = String(searchTerm || '').trim();
    const domain: unknown[] = [];

    if (trimmed) {
      domain.push(
        '|',
        '|',
        '|',
        ['name', 'ilike', trimmed],
        ['email', 'ilike', trimmed],
        ['phone', 'ilike', trimmed],
        ['ref', 'ilike', trimmed],
      );
    }

    return this.searchReadRecords<{
      id: number;
      name: string;
      email?: string | null;
      phone?: string | null;
      ref?: string | null;
      active?: boolean | null;
    }>('res.partner', {
      domain,
      fields: ['id', 'name', 'email', 'phone', 'ref', 'active'],
      limit,
      order: 'name asc',
    });
  }

  async getPartnerById(partnerId: number): Promise<{ id: number; name: string } | null> {
    if (!Number.isFinite(partnerId) || partnerId <= 0) {
      return null;
    }

    const partners = await this.readRecords<{ id: number; name: string }>('res.partner', [partnerId], ['id', 'name']);
    return partners[0] || null;
  }

  /**
   * Get active board reservations from Odoo (represented as draft/waiting internal transfers).
   */
  async getActiveBoardReservations(): Promise<any[]> {
    try {
      const pickings = await this.searchReadRecords<any>('stock.picking', {
        domain: [
          ['state', 'in', ['draft', 'waiting', 'confirmed', 'assigned']],
          ['picking_type_code', '=', 'internal']
        ],
        fields: ['id', 'name', 'partner_id', 'origin', 'state', 'location_id', 'location_dest_id', 'scheduled_date'],
        limit: 100,
        order: 'scheduled_date desc, id desc',
      });

      if (!pickings || pickings.length === 0) return [];
      const pickingIds = pickings.map(p => p.id);

      const moves = await this.searchReadRecords<any>('stock.move', {
        domain: [['picking_id', 'in', pickingIds]],
        fields: ['id', 'picking_id', 'product_id', 'product_uom_qty'],
        limit: 1000,
      });

      const movesMap = new Map<number, any[]>();
      for (const m of moves) {
        if (!m.picking_id) continue;
        const pId = Array.isArray(m.picking_id) ? m.picking_id[0] : m.picking_id;
        if (!movesMap.has(pId)) movesMap.set(pId, []);
        movesMap.get(pId)!.push({
          productId: Array.isArray(m.product_id) ? m.product_id[0] : m.product_id,
          productName: Array.isArray(m.product_id) ? m.product_id[1] : '',
          quantity: Number(m.product_uom_qty || 0),
        });
      }

      return pickings.map(p => ({
        id: p.id,
        name: p.name,
        client: Array.isArray(p.partner_id) ? p.partner_id[1] : 'No Client',
        clientId: Array.isArray(p.partner_id) ? p.partner_id[0] : null,
        origin: p.origin || 'Direct Reservation',
        state: p.state,
        scheduledDate: p.scheduled_date,
        items: movesMap.get(p.id) || [],
      }));
    } catch (err) {
      console.error('[OdooClient] Failed to fetch active board reservations:', err);
      return [];
    }
  }

  /**
   * Get the main warehouse stock location ID (e.g. WH/Stock).
   * Finds the lot_stock_id from stock.warehouse for the target company.
   */
  async getMainWarehouseLocationId(): Promise<number> {
    const targetCompanyId = await this.getTargetCompanyId();
    const warehouses = await this.searchReadRecords<{
      id: number;
      lot_stock_id: [number, string] | false;
    }>('stock.warehouse', {
      domain: [['company_id', '=', targetCompanyId]],
      fields: ['id', 'lot_stock_id'],
      limit: 1,
      order: 'id asc',
    });

    if (warehouses.length > 0 && warehouses[0].lot_stock_id) {
      return warehouses[0].lot_stock_id[0];
    }

    // Fallback: find first internal location
    const locations = await this.searchReadRecords<{ id: number }>('stock.location', {
      domain: [['usage', '=', 'internal']],
      fields: ['id'],
      limit: 1,
    });
    if (!locations.length) throw new OdooClientError('No stock location found in Odoo.');
    return locations[0].id;
  }

  async ensureBoardProductIsStockable(productId: number): Promise<{
    changed: boolean;
    productName: string;
    templateId: number;
  }> {
    const variants = await this.request<Array<{
      id: number;
      display_name?: string;
      product_tmpl_id?: [number, string] | false;
    }>>('product.product', 'read', {
      ids: [productId],
      fields: ['id', 'display_name', 'product_tmpl_id'],
    });
    const variant = variants[0];
    const templateId = Array.isArray(variant?.product_tmpl_id) ? Number(variant.product_tmpl_id[0]) : 0;
    const productName = String(variant?.display_name || `Product ${productId}`);
    if (!variant || !templateId) {
      throw new OdooClientError(`Odoo board product ${productId} was not found or has no product template.`);
    }

    const availableFields = await this.request<Record<string, unknown>>('product.template', 'fields_get', {
      attributes: ['type', 'readonly'],
    });
    const fields = ['id', 'name'];
    if (availableFields.is_storable) fields.push('is_storable');
    if (availableFields.detailed_type) fields.push('detailed_type');
    if (availableFields.type) fields.push('type');
    const templates = await this.request<Array<Record<string, unknown>>>('product.template', 'read', {
      ids: [templateId],
      fields,
    });
    const template = templates[0];
    if (!template) throw new OdooClientError(`Odoo product template ${templateId} was not found.`);

    const alreadyStockable =
      template.is_storable === true ||
      template.detailed_type === 'product' ||
      template.type === 'product';
    if (alreadyStockable) return { changed: false, productName, templateId };

    if (availableFields.is_storable) {
      await this.writeRecord('product.template', [templateId], { is_storable: true });
    } else if (availableFields.detailed_type) {
      await this.writeRecord('product.template', [templateId], { detailed_type: 'product' });
    } else if (availableFields.type) {
      await this.writeRecord('product.template', [templateId], { type: 'product' });
    } else {
      throw new OdooClientError(
        `${productName} is a consumable and this Odoo version exposes no writable stockable-product field.`,
      );
    }

    return { changed: true, productName, templateId };
  }

  /**
   * Add boards to stock at the main warehouse location.
   * Increments current quantity by the given amount via inventory adjustment.
   */
  async addBoardsToStock(input: {
    productId: number;
    quantity: number;
    locationId?: number;
  }): Promise<{ locationId: number; previousQty: number; newQty: number }> {
    const locationId = input.locationId || await this.getMainWarehouseLocationId();
    const quants = await this.getStockQuants(input.productId, locationId);

    let quantId: number;
    let previousQty = 0;

    if (quants.length > 0) {
      quantId = quants[0].id;
      previousQty = Number(quants[0].quantity || 0);
      await this.writeRecord('stock.quant', [quantId], {
        inventory_quantity: previousQty + input.quantity,
      });
    } else {
      quantId = await this.createRecord('stock.quant', {
        product_id: input.productId,
        location_id: locationId,
        inventory_quantity: input.quantity,
      });
    }

    await this.callRecordMethod('stock.quant', 'action_apply_inventory', [quantId]);

    return {
      locationId,
      previousQty,
      newQty: previousQty + input.quantity,
    };
  }

  /** Reverse a board-intake inventory adjustment at the same warehouse location. */
  async removeBoardsFromStock(input: {
    productId: number;
    quantity: number;
    locationId?: number;
  }): Promise<{ locationId: number; previousQty: number; newQty: number }> {
    if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
      throw new OdooClientError('The revert quantity must be positive.');
    }
    const locationId = input.locationId || await this.getMainWarehouseLocationId();
    const quants = await this.getStockQuants(input.productId, locationId);
    if (!quants.length) throw new OdooClientError('No Odoo stock record exists for this board, so the intake cannot be reverted.');
    const quantId = quants[0].id;
    const previousQty = Number(quants[0].quantity || 0);
    const newQty = previousQty - input.quantity;
    if (newQty < -0.0001) {
      throw new OdooClientError(`Odoo currently has ${previousQty} board(s), but this log requires reverting ${input.quantity}. The stock may already have been used.`);
    }
    await this.writeRecord('stock.quant', [quantId], { inventory_quantity: Math.max(0, newQty) });
    await this.callRecordMethod('stock.quant', 'action_apply_inventory', [quantId]);
    return { locationId, previousQty, newQty: Math.max(0, newQty) };
  }

  async getVerifiedTargetWarehouse(warehouseId: number) {
    const targetCompanyId = await this.getTargetCompanyId();
    const cacheKey = `${targetCompanyId}:${warehouseId}`;
    const cached = OdooClient.verifiedWarehouseCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < 15 * 60 * 1000) {
      return cached;
    }

    const warehouses = await this.searchReadRecords<{ id: number; name: string; code: string }>('stock.warehouse', {
      domain: [['id', '=', warehouseId], ['company_id', '=', targetCompanyId]],
      fields: ['id', 'name', 'code'],
      limit: 1,
    });
    if (!warehouses.length) throw new OdooClientError(`Configured warehouse ${warehouseId} does not belong to ${env.ODOO_TARGET_COMPANY_NAME}.`);
    const code = String(warehouses[0].code || '').trim().toUpperCase();
    if (!code) throw new OdooClientError(`Configured warehouse ${warehouseId} has no Odoo warehouse code.`);
    const verified = { ...warehouses[0], code, companyId: targetCompanyId, cachedAt: Date.now() };
    OdooClient.verifiedWarehouseCache.set(cacheKey, verified);
    return verified;
  }

  async getOpenBoardReceipts(warehouseId: number) {
    const warehouse = await this.getVerifiedTargetWarehouse(warehouseId);
    const pickings = await this.searchReadRecords<any>('stock.picking', {
      domain: [['company_id', '=', warehouse.companyId], ['picking_type_id.warehouse_id', '=', warehouse.id], ['picking_type_code', '=', 'incoming'], ['state', 'in', ['waiting', 'confirmed', 'assigned']]],
      fields: ['id', 'name', 'partner_id', 'origin', 'state', 'scheduled_date'],
      limit: 200,
      order: 'scheduled_date asc, id asc',
    });
    const scopedPickings = pickings.filter((p) => String(p.name || '').toUpperCase().startsWith(`${warehouse.code}/IN/`));
    if (!scopedPickings.length) return [];
    const moves = await this.searchReadRecords<any>('stock.move', {
      domain: [['picking_id', 'in', scopedPickings.map((p) => p.id)], ['state', 'not in', ['done', 'cancel']]],
      fields: ['picking_id', 'product_id', 'product_uom_qty', 'quantity'],
      limit: 2000,
    });
    const byPicking = new Map<number, any[]>();
    moves.forEach((move) => {
      const id = Array.isArray(move.picking_id) ? move.picking_id[0] : move.picking_id;
      const name = Array.isArray(move.product_id) ? String(move.product_id[1] || '') : '';
      // RULE: Receipts should ONLY show items that are NOT boards! Boards are received strictly via Board Logs.
      if (isBoardProductName(name)) {
        return;
      }
      if (!byPicking.has(id)) byPicking.set(id, []);
      byPicking.get(id)!.push({ name, ordered: Number(move.product_uom_qty || 0), received: Number(move.quantity || 0) });
    });

    // Only return pickings that have non-board items (hardware, edge banding, accessories) to receive
    const eligiblePickings = scopedPickings.filter((p) => (byPicking.get(p.id) || []).length > 0);
    if (!eligiblePickings.length) return [];

    return eligiblePickings.map((p) => {
      const items = byPicking.get(p.id) || [];
      return {
        ...p,
        items,
        hasBoards: false,
        clientName: null,
        soName: null,
      };
    });
  }

  private async assertPickingBelongsToWarehouse(pickingId: number, warehouseId: number, operation: 'incoming' | 'outgoing') {
    const warehouse = await this.getVerifiedTargetWarehouse(warehouseId);
    const records = await this.searchReadRecords<any>('stock.picking', {
      domain: [['id', '=', pickingId], ['company_id', '=', warehouse.companyId], ['picking_type_id.warehouse_id', '=', warehouse.id], ['picking_type_code', '=', operation]],
      fields: ['id', 'name'],
      limit: 1,
    });
    const expectedSegment = operation === 'incoming' ? 'IN' : 'OUT';
    const expectedPrefix = `${warehouse.code}/${expectedSegment}/`;
    if (!records.length || !String(records[0].name || '').toUpperCase().startsWith(expectedPrefix)) {
      throw new OdooClientError(`This ${operation === 'incoming' ? 'receipt' : 'delivery'} does not belong to the configured Urban Vibe warehouse.`);
    }
    return records[0] as { id: number; name: string; state: string };
  }

  private async getOperatorOnlineFieldName(model: string): Promise<string | null> {
    try {
      const fields = await this.searchReadRecords<{ name: string; field_description?: string }>('ir.model.fields', {
        domain: [
          ['model', '=', model],
          '|',
          ['field_description', 'ilike', 'Operator'],
          ['name', 'ilike', 'operator'],
        ],
        fields: ['name', 'field_description'],
        limit: 20,
      });
      const exact = fields.find((f) => String(f.field_description || '').trim().toLowerCase() === 'operator online');
      if (exact) return exact.name;
      const exactName = fields.find((f) => f.name === 'x_operator_online' || f.name === 'x_studio_operator_online');
      if (exactName) return exactName.name;
      const matchDesc = fields.find((f) => String(f.field_description || '').toLowerCase().includes('operator'));
      if (matchDesc) return matchDesc.name;
      const matchName = fields.find((f) => f.name.includes('operator'));
      if (matchName) return matchName.name;
      return null;
    } catch {
      return null;
    }
  }

  private async getValidationDatetimeFieldName(model: string): Promise<string | null> {
    try {
      const fields = await this.searchReadRecords<{ name: string; field_description?: string }>('ir.model.fields', {
        domain: [
          ['model', '=', model],
          '|',
          ['field_description', 'ilike', 'Validation'],
          ['name', 'ilike', 'validation'],
        ],
        fields: ['name', 'field_description'],
        limit: 20,
      });
      const exact = fields.find((f) => String(f.field_description || '').trim().toLowerCase() === 'validation datetime');
      if (exact) return exact.name;
      const exactName = fields.find((f) => f.name === 'x_validation_datetime' || f.name === 'x_studio_validation_datetime');
      if (exactName) return exactName.name;
      const matchDesc = fields.find((f) => String(f.field_description || '').toLowerCase().includes('validation'));
      if (matchDesc) return matchDesc.name;
      const matchName = fields.find((f) => f.name.includes('validation'));
      if (matchName) return matchName.name;
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Attribute the stock move created by a board inventory adjustment to the
   * operator who logged the boards. Odoo creates this move as a side effect
   * of action_apply_inventory, so it must be located after that action.
   */
  async populateInventoryAdjustmentOperator(productId: number, operatorName: string): Promise<boolean> {
    if (!Number.isFinite(productId) || productId <= 0 || !operatorName.trim()) return false;
    try {
      const since = new Date(Date.now() - 15 * 60 * 1000).toISOString().replace('T', ' ').substring(0, 19);
      const moves = await this.searchReadRecords<any>('stock.move', {
        domain: [
          ['product_id', '=', productId],
          ['state', '=', 'done'],
          ['date', '>=', since],
        ],
        fields: ['id', 'reference', 'origin', 'date'],
        order: 'date desc, id desc',
        limit: 20,
      });
      const move = moves.find((candidate) => {
        const text = `${candidate.reference || ''} ${candidate.origin || ''}`.toLowerCase();
        return text.includes('inventory') || text.includes('adjustment') || /\binv\//.test(text);
      });
      if (!move?.id) return false;

      const [operatorMoveField, operatorLineField] = await Promise.all([
        this.getOperatorOnlineFieldName('stock.move'),
        this.getOperatorOnlineFieldName('stock.move.line'),
      ]);
      const moveId = Number(move.id);
      const lines = await this.searchReadRecords<any>('stock.move.line', {
        domain: [['move_id', '=', moveId]],
        fields: ['id'],
        limit: 100,
      });
      const lineIds = lines.map((line) => Number(line.id)).filter((id) => id > 0);
      const writes: Promise<unknown>[] = [];
      if (operatorMoveField) {
        writes.push(this.writeRecord('stock.move', [moveId], { [operatorMoveField]: operatorName.trim() }));
      }
      if (operatorLineField && lineIds.length) {
        writes.push(this.writeRecord('stock.move.line', lineIds, { [operatorLineField]: operatorName.trim() }));
      }
      await Promise.all(writes);
      return writes.length > 0;
    } catch {
      return false;
    }
  }

  async populatePickingValidationMetadata(pickingId: number, actorEmail: string): Promise<void> {
    try {
      const pickings = await this.searchReadRecords<any>('stock.picking', {
        domain: [['id', '=', pickingId]],
        fields: ['id', 'partner_id', 'owner_id', 'origin', 'purchase_id'],
        limit: 1,
      });
      if (!pickings.length) return;
      const picking = pickings[0];
      const partnerId = Array.isArray(picking.partner_id)
        ? Number(picking.partner_id[0])
        : Number(picking.partner_id || 0);

      const ownerId = partnerId > 0 ? partnerId : undefined;

      const rawOrigin = String(picking.origin || '').trim();
      const purchasePoName = Array.isArray(picking.purchase_id)
        ? String(picking.purchase_id[1] || '').trim()
        : '';
      const sourceDoc = rawOrigin || purchasePoName || undefined;
      const nowFormatted = new Date().toISOString().replace('T', ' ').substring(0, 19);

      const [moves, moveLines, operatorPickingField, operatorMoveField, operatorLineField, valDtPickingField, valDtMoveField, valDtLineField] = await Promise.all([
        this.searchReadRecords<any>('stock.move', {
          domain: [['picking_id', '=', pickingId]],
          fields: ['id'],
          limit: 1000,
        }),
        this.searchReadRecords<any>('stock.move.line', {
          domain: [['picking_id', '=', pickingId]],
          fields: ['id'],
          limit: 1000,
        }),
        this.getOperatorOnlineFieldName('stock.picking'),
        this.getOperatorOnlineFieldName('stock.move'),
        this.getOperatorOnlineFieldName('stock.move.line'),
        this.getValidationDatetimeFieldName('stock.picking'),
        this.getValidationDatetimeFieldName('stock.move'),
        this.getValidationDatetimeFieldName('stock.move.line'),
      ]);

      const moveIds = moves.map((m) => Number(m.id)).filter((id) => id > 0);
      const moveLineIds = moveLines.map((ml) => Number(ml.id)).filter((id) => id > 0);

      if (ownerId) {
        const updateOwnerVals = { owner_id: ownerId };
        await Promise.all([
          this.writeRecord('stock.picking', [pickingId], updateOwnerVals).catch(() => null),
          moveIds.length ? this.writeRecord('stock.move', moveIds, updateOwnerVals).catch(() => null) : null,
          moveLineIds.length ? this.writeRecord('stock.move.line', moveLineIds, updateOwnerVals).catch(() => null) : null,
        ]);
      }

      if (sourceDoc) {
        const updateOriginVals = { origin: sourceDoc };
        await Promise.all([
          this.writeRecord('stock.picking', [pickingId], updateOriginVals).catch(() => null),
          moveIds.length ? this.writeRecord('stock.move', moveIds, updateOriginVals).catch(() => null) : null,
          moveLineIds.length ? this.writeRecord('stock.move.line', moveLineIds, updateOriginVals).catch(() => null) : null,
        ]);
      }

      const dtPromises: Promise<unknown>[] = [];
      if (valDtPickingField) {
        dtPromises.push(this.writeRecord('stock.picking', [pickingId], { [valDtPickingField]: nowFormatted }).catch(() => null));
      }
      if (valDtMoveField && moveIds.length) {
        dtPromises.push(this.writeRecord('stock.move', moveIds, { [valDtMoveField]: nowFormatted }).catch(() => null));
      }
      if (valDtLineField && moveLineIds.length) {
        dtPromises.push(this.writeRecord('stock.move.line', moveLineIds, { [valDtLineField]: nowFormatted }).catch(() => null));
      }
      const fallbackDtFields = ['x_studio_validation_datetime', 'x_validation_datetime', 'x_validation_date', 'x_studio_validation_date'];
      if (!valDtPickingField) {
        for (const f of fallbackDtFields) {
          dtPromises.push(this.writeRecord('stock.picking', [pickingId], { [f]: nowFormatted }).catch(() => null));
        }
      }
      if (!valDtMoveField && moveIds.length) {
        for (const f of fallbackDtFields) {
          dtPromises.push(this.writeRecord('stock.move', moveIds, { [f]: nowFormatted }).catch(() => null));
        }
      }
      if (!valDtLineField && moveLineIds.length) {
        for (const f of fallbackDtFields) {
          dtPromises.push(this.writeRecord('stock.move.line', moveLineIds, { [f]: nowFormatted }).catch(() => null));
        }
      }
      await Promise.all(dtPromises);

      if (actorEmail) {
        const writePromises: Promise<unknown>[] = [];
        if (operatorPickingField) {
          writePromises.push(this.writeRecord('stock.picking', [pickingId], { [operatorPickingField]: actorEmail }).catch(() => null));
        }
        if (operatorMoveField && moveIds.length) {
          writePromises.push(this.writeRecord('stock.move', moveIds, { [operatorMoveField]: actorEmail }).catch(() => null));
        }
        if (operatorLineField && moveLineIds.length) {
          writePromises.push(this.writeRecord('stock.move.line', moveLineIds, { [operatorLineField]: actorEmail }).catch(() => null));
        }
        const fallbackFields = ['x_studio_operator_online', 'x_operator_online', 'x_operator', 'x_studio_operator'];
        if (!operatorPickingField) {
          for (const f of fallbackFields) {
            writePromises.push(this.writeRecord('stock.picking', [pickingId], { [f]: actorEmail }).catch(() => null));
          }
        }
        if (!operatorMoveField && moveIds.length) {
          for (const f of fallbackFields) {
            writePromises.push(this.writeRecord('stock.move', moveIds, { [f]: actorEmail }).catch(() => null));
          }
        }
        if (!operatorLineField && moveLineIds.length) {
          for (const f of fallbackFields) {
            writePromises.push(this.writeRecord('stock.move.line', moveLineIds, { [f]: actorEmail }).catch(() => null));
          }
        }
        await Promise.all(writePromises);
      }
    } catch {
      // Non-blocking metadata enrichment
    }
  }

  /**
   * Adjusts the required board component quantity (product_uom_qty on stock.move)
   * on a Cutting MO when a Purchase Order or Board Intake quantity mismatch occurs.
   * Posts a labeled plain-text audit note on the MO chatter and re-evaluates reservation.
   */
  async adjustMOComponentQuantity(
    moId: number,
    productId: number,
    targetQty: number,
    sourceDescription: string,
    actorName?: string,
  ): Promise<boolean> {
    if (!Number.isFinite(targetQty) || targetQty <= 0) return false;
    try {
      const moves = await this.searchReadRecords<{
        id: number;
        product_id: [number, string] | false;
        product_uom_qty: number;
      }>('stock.move', {
        domain: [
          ['raw_material_production_id', '=', moId],
          ['product_id', '=', productId],
        ],
        fields: ['id', 'product_id', 'product_uom_qty'],
        limit: 10,
      });

      if (!moves.length) return false;

      let updated = false;
      for (const move of moves) {
        const currentQty = Number(move.product_uom_qty || 0);
        if (Math.abs(currentQty - targetQty) > 0.001) {
          await this.writeRecord('stock.move', [move.id], { product_uom_qty: targetQty });
          updated = true;
          const productName = Array.isArray(move.product_id) ? move.product_id[1] : `Board #${productId}`;
          const actorInfo = actorName ? `\nUpdated by: ${actorName}` : '';
          const auditNote = `Component quantity updated: ${productName} required quantity adjusted from ${currentQty} to ${targetQty} based on ${sourceDescription}.${actorInfo}`;
          await this.postModelChatterMessage('mrp.production', moId, auditNote).catch(() => null);
        }
      }

      if (updated) {
        await this.callRecordMethod('mrp.production', 'action_assign', [moId]).catch(() => null);
      }
      return updated;
    } catch (err) {
      console.warn(`[OdooClient] Failed to adjust MO ${moId} component quantity:`, err);
      return false;
    }
  }

  /**
   * Reconciles MO raw material component quantities with related Purchase Orders.
   * Checks if any linked PO lines specify a different board quantity than what the MO requires,
   * and updates the MO component product_uom_qty accordingly.
   */
  async reconcileMOComponentQuantitiesWithRelatedPO(moId: number, actorName?: string): Promise<void> {
    try {
      const mos = await this.searchReadRecords<{ id: number; name: string; origin: string | false }>('mrp.production', {
        domain: [['id', '=', moId]],
        fields: ['id', 'name', 'origin'],
        limit: 1,
      });
      if (!mos.length || !mos[0].origin) return;
      const mo = mos[0];
      const originName = String(mo.origin).trim();

      const pos = await this.searchReadRecords<{ id: number; name: string }>('purchase.order', {
        domain: [['origin', 'ilike', originName]],
        fields: ['id', 'name'],
        limit: 10,
      });
      if (!pos.length) return;

      const poIds = pos.map((p) => p.id);
      const poLines = await this.searchReadRecords<{
        order_id: [number, string];
        product_id: [number, string] | false;
        product_qty: number;
      }>('purchase.order.line', {
        domain: [['order_id', 'in', poIds]],
        fields: ['order_id', 'product_id', 'product_qty'],
        limit: 200,
      });

      const poProductQtyMap = new Map<number, { poName: string; qty: number }>();
      const poNameMap = new Map<number, string>(pos.map((p) => [p.id, p.name]));

      for (const line of poLines) {
        if (line.product_id && Array.isArray(line.product_id)) {
          const prodId = line.product_id[0];
          const poId = Array.isArray(line.order_id) ? line.order_id[0] : 0;
          const poName = poNameMap.get(poId) || 'PO';
          const qty = Number(line.product_qty || 0);
          if (qty > 0) {
            poProductQtyMap.set(prodId, { poName, qty });
          }
        }
      }

      if (!poProductQtyMap.size) return;

      const components = await this.searchReadRecords<{
        id: number;
        product_id: [number, string] | false;
        product_uom_qty: number;
      }>('stock.move', {
        domain: [['raw_material_production_id', '=', moId]],
        fields: ['id', 'product_id', 'product_uom_qty'],
        limit: 100,
      });

      for (const comp of components) {
        if (comp.product_id && Array.isArray(comp.product_id)) {
          const prodId = comp.product_id[0];
          const poInfo = poProductQtyMap.get(prodId);
          if (poInfo && poInfo.qty > 0) {
            await this.adjustMOComponentQuantity(
              moId,
              prodId,
              poInfo.qty,
              `related Purchase Order (${poInfo.poName}) difference`,
              actorName,
            );
          }
        }
      }
    } catch (err) {
      console.warn(`[OdooClient] Failed to reconcile MO ${moId} with related PO:`, err);
    }
  }

  async autoReserveConfirmedMOs(warehouseId: number): Promise<{ reserved: number[]; failed: number[] }> {
    try {
      const warehouse = await this.getVerifiedTargetWarehouse(warehouseId);
      const openMOs = await this.searchReadRecords<{ id: number; name: string }>('mrp.production', {
        domain: [
          ['company_id', '=', warehouse.companyId],
          ['picking_type_id.warehouse_id', '=', warehouse.id],
          ['state', 'in', ['confirmed', 'progress', 'to_close']],
        ],
        fields: ['id', 'name'],
        limit: 500,
      });
      if (!openMOs.length) return { reserved: [], failed: [] };

      const openMoIds = openMOs.map((mo) => mo.id);
      const unreservedMoves = await this.searchReadRecords<{
        id: number;
        raw_material_production_id: [number, string] | number | false;
      }>('stock.move', {
        domain: [
          ['raw_material_production_id', 'in', openMoIds],
          ['state', 'in', ['confirmed', 'partially_available', 'waiting']],
        ],
        fields: ['id', 'raw_material_production_id'],
        limit: 1000,
      }).catch(() => []);

      const candidateMoIds = unreservedMoves.length > 0
        ? [...new Set(
          unreservedMoves
            .map((m) => (Array.isArray(m.raw_material_production_id) ? m.raw_material_production_id[0] : Number(m.raw_material_production_id || 0)))
            .filter((id) => id > 0),
        )]
        : [];

      if (!candidateMoIds.length) return { reserved: [], failed: [] };
      return this.reserveStockOnMOs(candidateMoIds);
    } catch (err) {
      console.warn('[OdooClient] autoReserveConfirmedMOs error:', err);
      return { reserved: [], failed: [] };
    }
  }

  async validateBoardReceipt(pickingId: number, actorEmail: string, warehouseId: number) {
    const receipt = await this.assertPickingBelongsToWarehouse(pickingId, warehouseId, 'incoming');
    await this.postModelChatterMessage('stock.picking', pickingId, `Receipt validation performed in OPERATOR MOBILE APP\nUser: ${actorEmail}\nDate: ${new Date().toISOString()}`);
    if (receipt.state === 'draft') await this.callRecordMethod('stock.picking', 'action_confirm', [pickingId]);
    await this.callRecordMethod('stock.picking', 'action_assign', [pickingId]).catch(() => null);
    await this.populatePickingValidationMetadata(pickingId, actorEmail);
    const result = await this.callRecordMethod<any>('stock.picking', 'button_validate', [pickingId]);
    if (result && typeof result === 'object' && result.res_model) {
      try {
        const wizardContext = {
          active_model: 'stock.picking',
          active_id: pickingId,
          active_ids: [pickingId],
          button_validate_picking_ids: [pickingId],
          ...(result.context || {}),
        };
        const wizardId = result.res_id;
        if (wizardId) {
          await this.callRecordMethod(result.res_model, 'process', [wizardId], { context: wizardContext });
        } else {
          const createdWizId = await this.createRecord(result.res_model, {
            pick_ids: [[6, 0, [pickingId]]],
          }, { context: wizardContext }).catch(() => null);
          if (createdWizId) {
            await this.callRecordMethod(result.res_model, 'process', [createdWizId], { context: wizardContext });
          }
        }
      } catch (wizErr) {
        console.warn('[validateBoardReceipt] Backorder wizard note:', wizErr);
      }
    }
    // Run factory-wide stock reservation detached in the background so receipt validation completes instantly
    void this.autoReserveConfirmedMOs(warehouseId).catch(() => null);
    return result;
  }

  async getOpenDeliveries(warehouseId: number) {
    const warehouse = await this.getVerifiedTargetWarehouse(warehouseId);
    const pickings = await this.searchReadRecords<any>('stock.picking', {
      domain: [['company_id', '=', warehouse.companyId], ['picking_type_id.warehouse_id', '=', warehouse.id], ['picking_type_code', '=', 'outgoing'], ['state', 'in', ['waiting', 'confirmed', 'assigned']]],
      fields: ['id', 'name', 'partner_id', 'origin', 'state', 'scheduled_date'],
      limit: 200,
      order: 'scheduled_date asc, id asc',
    });
    const scopedPickings = pickings.filter((p) => String(p.name || '').toUpperCase().startsWith(`${warehouse.code}/OUT/`));
    if (!scopedPickings.length) return [];
    const moves = await this.searchReadRecords<any>('stock.move', {
      domain: [['picking_id', 'in', scopedPickings.map((p) => p.id)], ['state', 'not in', ['done', 'cancel']]],
      fields: ['picking_id', 'product_id', 'product_uom_qty', 'quantity'],
      limit: 3000,
    });
    const byPicking = new Map<number, any[]>();
    moves.forEach((move) => {
      const id = Array.isArray(move.picking_id) ? move.picking_id[0] : move.picking_id;
      if (!byPicking.has(id)) byPicking.set(id, []);
      byPicking.get(id)!.push({
        name: Array.isArray(move.product_id) ? String(move.product_id[1] || '') : 'Item',
        ordered: Number(move.product_uom_qty || 0),
        delivered: Number(move.quantity || 0),
      });
    });
    return scopedPickings.map((p) => ({ ...p, items: byPicking.get(p.id) || [] }));
  }

  async validateDelivery(pickingId: number, actorEmail: string, warehouseId: number) {
    const delivery = await this.assertPickingBelongsToWarehouse(pickingId, warehouseId, 'outgoing');
    if (delivery.state !== 'assigned') {
      throw new OdooClientError('This delivery is not ready yet. Complete the preceding operation or reserve its stock in Odoo first.');
    }
    await this.postModelChatterMessage('stock.picking', pickingId, `Delivery validation performed in OPERATOR MOBILE APP\nUser: ${actorEmail}\nDate: ${new Date().toISOString()}`);
    await this.populatePickingValidationMetadata(pickingId, actorEmail);
    const result = await this.callRecordMethod<any>('stock.picking', 'button_validate', [pickingId]);
    if (result && typeof result === 'object' && result.res_model) {
      try {
        const wizardContext = {
          active_model: 'stock.picking',
          active_id: pickingId,
          active_ids: [pickingId],
          button_validate_picking_ids: [pickingId],
          ...(result.context || {}),
        };
        const wizardId = result.res_id;
        if (wizardId) {
          await this.callRecordMethod(result.res_model, 'process', [wizardId], { context: wizardContext });
        } else {
          const createdWizId = await this.createRecord(result.res_model, {
            pick_ids: [[6, 0, [pickingId]]],
          }, { context: wizardContext }).catch(() => null);
          if (createdWizId) {
            await this.callRecordMethod(result.res_model, 'process', [createdWizId], { context: wizardContext });
          }
        }
      } catch (wizErr) {
        console.warn('[validateBoardReceipt] Backorder wizard note:', wizErr);
      }
    }
    await this.populatePickingValidationMetadata(pickingId, actorEmail);
    return result;
  }

  async getCompletedDeliveriesInRange(
    startUtc: string,
    endUtc: string,
    warehouseId?: number,
    limit = 400,
  ): Promise<
    Array<{
      id: number;
      name: string;
      origin: string;
      partnerName: string;
      dateDone: string;
      operatorOnline: string;
      userName: string;
      writeUserName: string;
    }>
  > {
    const operatorField = await this.getOperatorOnlineFieldName('stock.picking').catch(() => null);
    const domain: unknown[] = [
      ['picking_type_code', '=', 'outgoing'],
      ['state', '=', 'done'],
      ['date_done', '>=', startUtc],
      ['date_done', '<=', endUtc],
    ];
    if (warehouseId && Number.isFinite(warehouseId) && warehouseId > 0) {
      domain.push(['picking_type_id.warehouse_id', '=', warehouseId]);
    }
    const fields = ['id', 'name', 'origin', 'partner_id', 'date_done', 'user_id', 'write_uid'];
    if (operatorField && !fields.includes(operatorField)) {
      fields.push(operatorField);
    }

    const pickings = await this.searchReadRecords<Record<string, any>>('stock.picking', {
      domain,
      fields,
      limit,
      order: 'date_done desc, id desc',
    }).catch(() => []);

    return pickings.map((p) => ({
      id: Number(p.id),
      name: String(p.name || `DEL-${p.id}`),
      origin: String(p.origin || ''),
      partnerName: Array.isArray(p.partner_id) ? String(p.partner_id[1] || '') : '',
      dateDone: String(p.date_done || ''),
      operatorOnline: operatorField && p[operatorField] ? String(p[operatorField]).trim() : '',
      userName: Array.isArray(p.user_id) ? String(p.user_id[1] || '').trim() : '',
      writeUserName: Array.isArray(p.write_uid) ? String(p.write_uid[1] || '').trim() : '',
    }));
  }

  async checkManufacturingOrderWorkcenterPermission(
    moId: number,
    action: 'start' | 'finish',
    employeeId?: number,
  ): Promise<{ allowed: boolean; code?: string; message?: string; workcenterName?: string }> {
    if (!employeeId || !Number.isSafeInteger(employeeId) || employeeId <= 0) {
      return {
        allowed: false,
        code: 'employee_not_linked',
        message: 'Your account is not linked to a valid Odoo employee. Ask an administrator to link your account before starting or finishing work orders.',
      };
    }

    const workorders = await this.searchReadRecords<{
      id: number;
      state: string;
      workcenter_id: [number, string] | false;
    }>('mrp.workorder', {
      domain: [['production_id', '=', moId], ['state', 'not in', ['done', 'cancel']]],
      fields: ['id', 'state', 'workcenter_id'],
      limit: 50,
      order: 'id asc',
    });

    const targetWorkorder = action === 'start'
      ? (workorders.find((item) => item.state === 'ready' || item.state === 'pending') ||
        workorders.find((item) => item.state === 'progress') ||
        workorders[0])
      : (workorders.find((item) => item.state === 'progress') || workorders[0]);

    if (!targetWorkorder) {
      if (action === 'finish') {
        return { allowed: true };
      }
      return {
        allowed: false,
        code: 'no_active_workorder',
        message: 'No active work operation is available to start for this manufacturing order.',
      };
    }

    if (!Array.isArray(targetWorkorder.workcenter_id)) {
      return {
        allowed: false,
        code: 'workcenter_missing',
        message: 'This operation has no Odoo work centre assigned.',
      };
    }

    const workcenterId = targetWorkorder.workcenter_id[0];
    const workcenterName = targetWorkorder.workcenter_id[1];
    const workcenters = await this.searchReadRecords<{ id: number; employee_ids: number[] }>('mrp.workcenter', {
      domain: [['id', '=', workcenterId]],
      fields: ['id', 'employee_ids'],
      limit: 1,
    });
    const allowedEmployees = workcenters[0]?.employee_ids || [];
    if (allowedEmployees.length && !allowedEmployees.includes(employeeId)) {
      return {
        allowed: false,
        code: 'workcenter_not_allowed',
        workcenterName,
        message: `You are not assigned to ${workcenterName} in Odoo. Ask an administrator to add you under Allowed Employees.`,
      };
    }

    return { allowed: true, workcenterName };
  }

  async advanceManufacturingOrder(
    moId: number,
    action: 'start' | 'finish',
    employeeId?: number,
    precheckedStock?: MoStockAvailabilityResult,
  ) {
    if (!employeeId || !Number.isSafeInteger(employeeId)) {
      throw new OdooClientError('Your account is not linked to a valid Odoo employee.');
    }
    const [productions, workorders] = await Promise.all([
      this.searchReadRecords<{ id: number; name: string; state: string }>('mrp.production', {
        domain: [['id', '=', moId]],
        fields: ['id', 'name', 'state'],
        limit: 1,
      }),
      this.searchReadRecords<{
        id: number;
        state: string;
        workcenter_id: [number, string] | false;
        employee_ids: number[];
        qty_producing: number;
        qty_production: number;
      }>('mrp.workorder', {
        domain: [['production_id', '=', moId], ['state', 'not in', ['done', 'cancel']]],
        fields: ['id', 'state', 'workcenter_id', 'employee_ids', 'qty_producing', 'qty_production'],
        limit: 100,
        order: 'id asc',
      }),
    ]);
    const production = productions[0];
    if (!production || ['done', 'cancel'].includes(production.state)) {
      throw new OdooClientError('This manufacturing order is no longer active.');
    }
    if (!String(production.name || '').toUpperCase().startsWith('WH/MO/')) {
      throw new OdooClientError('This manufacturing order is outside the Shop Floor warehouse.');
    }

    // Strictly enforce that 100% of required stock is available before starting or finishing
    const stockCheck = precheckedStock || (await this.checkManufacturingOrderStockAvailability(moId));
    if (!stockCheck.isFullyAvailable) {
      const missingDetails = stockCheck.missingComponents
        .map((c) => `${c.productName} (Required: ${c.requiredQty} ${c.uom}, Available: ${c.availableQty} ${c.uom})`)
        .join('; ');
      const actionVerb = action === 'finish' ? 'finish or close' : 'start';
      const error = new OdooClientError(
        `Cannot ${actionVerb} ${stockCheck.moName}: Missing required components in stock. Add or receive stock before proceeding. Missing: ${missingDetails}`,
      );
      (error as any).code = 'stock_missing';
      (error as any).stockAvailability = stockCheck;
      throw error;
    }

    const assertEmployeeMayUseWorkcenter = async (workorder: {
      id: number;
      workcenter_id: [number, string] | false;
    }) => {
      if (!Array.isArray(workorder.workcenter_id)) {
        throw new OdooClientError('This operation has no Odoo work centre assigned.');
      }
      const workcenters = await this.searchReadRecords<{ id: number; employee_ids: number[] }>('mrp.workcenter', {
        domain: [['id', '=', workorder.workcenter_id[0]]],
        fields: ['id', 'employee_ids'],
        limit: 1,
      });
      const allowedEmployees = workcenters[0]?.employee_ids || [];
      if (allowedEmployees.length && !allowedEmployees.includes(employeeId)) {
        throw new OdooClientError(
          `You are not assigned to ${workorder.workcenter_id[1]} in Odoo. Ask an administrator to add you under Allowed Employees.`,
        );
      }
    };

    if (action === 'start') {
      const workorder =
        workorders.find((item) => item.state === 'ready' || item.state === 'pending') ||
        workorders.find((item) => item.state === 'progress') ||
        workorders[0];
      if (!workorder) {
        throw new OdooClientError('No work operation is available to start for this manufacturing order.');
      }
      await assertEmployeeMayUseWorkcenter(workorder);
      // Directly start/resume the work order in Odoo
      try {
        await this.callRecordMethod('mrp.workorder', 'button_start', [workorder.id]);
      } catch (_) { }

      if (employeeId && Number.isSafeInteger(employeeId)) {
        try {
          await this.callRecordMethod(
            'mrp.workorder',
            'start_employee',
            [workorder.id],
            { employee_id: employeeId },
          );
        } catch (_) { }
      }

      const verifiedWorkorder = await this.searchReadRecords<{ id: number; state: string; employee_ids: number[] }>('mrp.workorder', {
        domain: [['id', '=', workorder.id]],
        fields: ['id', 'state', 'employee_ids'],
        limit: 1,
      });
      if (verifiedWorkorder[0]?.state !== 'progress') {
        try {
          await this.callRecordMethod('mrp.workorder', 'button_start', [workorder.id]);
        } catch (_) { }
      }
      return { workorderId: workorder.id, state: 'progress' as const, operatorLinked: true };
    }

    const activeWorkorder = workorders.find((item) => item.state === 'progress') || workorders[0];
    if (!activeWorkorder) {
      // If there is no operation currently in progress, check if operations are already done or MO is ready to close
      const remainingUnfinished = workorders.filter((item) => !['done', 'cancel'].includes(item.state));
      if (remainingUnfinished.length === 0 || production.state === 'to_close' || production.state === 'progress') {
        try {
          await this.callRecordMethod('mrp.production', 'button_mark_done', [moId]);
          return { workorderId: 0, state: 'done' as const, operatorLinked: true };
        } catch (closeErr) {
          throw new OdooClientError(
            `Could not close manufacturing order in Odoo: ${closeErr instanceof Error ? closeErr.message : String(closeErr)}`,
          );
        }
      }
      throw new OdooClientError('This manufacturing order has no operation in progress.');
    }
    await assertEmployeeMayUseWorkcenter(activeWorkorder);

    if (Number(activeWorkorder.qty_producing || 0) <= 0) {
      const quantityToProduce = Number(activeWorkorder.qty_production || 0);
      if (quantityToProduce <= 0) {
        throw new OdooClientError(
          'Odoo has no production quantity for this operation. Set its quantity before finishing.',
        );
      }
      await this.writeRecord('mrp.workorder', [activeWorkorder.id], {
        qty_producing: quantityToProduce,
      });
    }

    // Stop all employees currently running timers on this work order
    const employeesToStop = [
      ...new Set([
        ...(activeWorkorder.employee_ids || []),
        ...(employeeId && Number.isSafeInteger(employeeId) ? [employeeId] : []),
      ]),
    ];
    if (employeesToStop.length > 0) {
      await this.callRecordMethod(
        'mrp.workorder',
        'stop_employee',
        [activeWorkorder.id],
        { employee_ids: employeesToStop },
      ).catch(() => null);
    }

    // Finish the work order directly
    try {
      await this.callRecordMethod('mrp.workorder', 'button_finish', [activeWorkorder.id]);
    } catch (_) {
      try {
        await this.callRecordMethod('mrp.workorder', 'do_finish', [activeWorkorder.id], {
          context: { no_start_next: true },
        });
      } catch (_) { }
    }

    const verification = await this.searchReadRecords<{ id: number; state: string }>('mrp.workorder', {
      domain: [['id', '=', activeWorkorder.id]],
      fields: ['id', 'state'],
      limit: 1,
    });
    if (verification[0]?.state !== 'done') {
      throw new OdooClientError('Odoo did not verify that the operation was completed.');
    }

    // Check if all workorders on this MO are now done. If so, close the MO in Odoo!
    try {
      const remainingWorkorders = await this.searchReadRecords<{ id: number; state: string }>('mrp.workorder', {
        domain: [['production_id', '=', moId], ['state', 'not in', ['done', 'cancel']]],
        fields: ['id', 'state'],
        limit: 1,
      });
      if (remainingWorkorders.length === 0) {
        await this.callRecordMethod('mrp.production', 'button_mark_done', [moId]);
      }
    } catch (closeErr) {
      console.warn(`[OdooClient] Note: button_mark_done on MO ${moId}:`, closeErr);
    }

    return { workorderId: activeWorkorder.id, state: 'done' as const, operatorLinked: true };
  }

  async pauseManufacturingOrder(
    moId: number,
    options: { createBackorder?: boolean; qtyProduced?: number },
    employeeId?: number,
  ) {
    const [productions, workorders] = await Promise.all([
      this.searchReadRecords<{ id: number; name: string; state: string; qty_producing?: number }>('mrp.production', {
        domain: [['id', '=', moId]],
        fields: ['id', 'name', 'state', 'qty_producing'],
        limit: 1,
      }),
      this.searchReadRecords<{
        id: number;
        state: string;
        workcenter_id: [number, string] | false;
        employee_ids: number[];
      }>('mrp.workorder', {
        domain: [['production_id', '=', moId], ['state', 'in', ['progress', 'ready']]],
        fields: ['id', 'state', 'workcenter_id', 'employee_ids'],
        limit: 100,
        order: 'id asc',
      }),
    ]);
    const production = productions[0];
    if (!production || ['done', 'cancel'].includes(production.state)) {
      throw new OdooClientError('This manufacturing order is no longer active.');
    }

    const activeWorkorders = workorders.filter((item) => item.state === 'progress');
    const workordersToPause = activeWorkorders.length > 0 ? activeWorkorders : workorders;

    for (const workorder of workordersToPause) {
      // 1. Explicitly end all active workcenter productivity timers for all users on this work order
      await this.callRecordMethod(
        'mrp.workorder',
        'end_previous',
        [workorder.id],
        { doall: true },
      ).catch(() => null);

      // 2. Query any productivity timers on this work order that remain unclosed (date_end = False)
      const openProductivity = await this.searchReadRecords<{
        id: number;
        employee_id: [number, string] | false;
        user_id: [number, string] | false;
      }>('mrp.workcenter.productivity', {
        domain: [['workorder_id', '=', workorder.id], ['date_end', '=', false]],
        fields: ['id', 'employee_id', 'user_id'],
      }).catch(() => []);

      // 3. Fallback: forcefully close any lingering open productivity records so is_user_working flips to False
      if (openProductivity.length > 0) {
        const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
        await this.writeRecord(
          'mrp.workcenter.productivity',
          openProductivity.map((p) => p.id),
          { date_end: nowStr },
        ).catch(() => null);
      }

      // 4. Stop all assigned and working employees on this work order
      const employeesToStop = [
        ...new Set([
          ...(workorder.employee_ids || []),
          ...(employeeId && Number.isSafeInteger(employeeId) ? [employeeId] : []),
          ...openProductivity
            .map((p) => (Array.isArray(p.employee_id) ? p.employee_id[0] : 0))
            .filter((id) => id > 0),
        ]),
      ];
      if (employeesToStop.length > 0) {
        await this.callRecordMethod(
          'mrp.workorder',
          'stop_employee',
          [workorder.id],
          {
            employee_ids: employeesToStop,
          },
        ).catch(() => null);
      }

      // 5. Call standard Odoo button_pending to trigger standard work order pending hooks
      await this.callRecordMethod(
        'mrp.workorder',
        'button_pending',
        [workorder.id],
      ).catch(() => null);

      // 6. If partial quantity produced was entered, record it on the work order
      if (typeof options.qtyProduced === 'number' && options.qtyProduced > 0) {
        await this.writeRecord('mrp.workorder', [workorder.id], { qty_producing: options.qtyProduced }).catch(() => null);
      }
    }

    if (typeof options.qtyProduced === 'number' && options.qtyProduced > 0) {
      await this.writeRecord('mrp.production', [moId], { qty_producing: options.qtyProduced }).catch(() => null);
    }

    const qtyText = typeof options.qtyProduced === 'number' && options.qtyProduced > 0
      ? ` with ${options.qtyProduced} unit(s) completed so far`
      : '';
    const backorderNotice = options.createBackorder
      ? ' (backorder requested for remaining units)'
      : '';
    const auditNote = `Manufacturing Order paused by Operator${qtyText}${backorderNotice}.`;
    await this.postModelChatterMessage('mrp.production', moId, auditNote).catch(() => null);

    return { moId, state: 'paused' as const, backorderRequested: Boolean(options.createBackorder) };
  }

  /**
   * Find manufacturing orders that need a specific board product as a component,
   * matching a specific client (partner_id), where the linked SO has no purchase
   * order covering that board product.
   *
   * Logic:
   * 1. Find active MOs (confirmed/progress) for this partner
   * 2. Get their raw material moves and filter for the target board product
   * 3. Exclude MOs whose origin SO has a PO that includes the same board product
   * 4. Return most recently created first
   */
  async findMOsForBoardIntake(input: {
    productId: number;
    partnerId: number;
  }): Promise<Array<{
    moId: number;
    moName: string;
    origin: string | null;
    soId: number | null;
    soName: string | null;
    soUserId?: number | null;
    soUserName?: string | null;
    hasBoardPo?: boolean;
    boardPoNames?: string[];
    qtyNeeded: number;
    qtyReserved: number;
    state: string;
  }>> {
    try {
      if (input.partnerId === 350) return [];
      const targetCompanyId = await this.getTargetCompanyId();

      // 1. Find active MOs for target company (strictly excluding URBAN VIBE 2)
      const rawActiveMOs = await this.searchReadRecords<{
        id: number;
        name: string;
        state: string;
        origin: string | null;
        create_date: string | null;
      }>('mrp.production', {
        domain: [
          ['company_id', '=', targetCompanyId],
          ['state', 'in', ['confirmed', 'progress']],
        ],
        fields: ['id', 'name', 'state', 'origin', 'create_date'],
        limit: 200,
        order: 'create_date desc, id desc',
      });

      const activeMOs = rawActiveMOs.filter(
        (mo) => !String(mo.name || '').toUpperCase().startsWith('VA/')
      );

      if (!activeMOs.length) return [];

      // 2. Get raw material component moves for these MOs
      const moIds = activeMOs.map(mo => mo.id);
      const rawMoves = await this.getBulkManufacturingOrderComponents(moIds);

      // Filter moves to those requiring the target board product
      const matchingMoves = rawMoves.filter(m => {
        const productId = Array.isArray(m.product_id) ? m.product_id[0] : 0;
        return productId === input.productId;
      });

      if (!matchingMoves.length) return [];

      // Get the set of MO IDs that need this board product
      const moIdsNeedingBoard = new Set(
        matchingMoves.map(m => {
          const rmId = Array.isArray(m.raw_material_production_id)
            ? m.raw_material_production_id[0]
            : m.raw_material_production_id;
          return rmId;
        })
      );

      // Filter MOs to only those needing the board
      const candidateMOs = activeMOs.filter(mo => moIdsNeedingBoard.has(mo.id));
      if (!candidateMOs.length) return [];

      // 3. Check which MOs' origin SOs belong to this partner
      const originNames = [...new Set(
        candidateMOs.flatMap(mo => {
          const list: string[] = [];
          if (mo.origin) {
            list.push(mo.origin);
            const extracted = extractSoNameFromOrigin(mo.origin);
            if (extracted && extracted !== mo.origin) list.push(extracted);
          }
          return list;
        })
      )];

      let clientFilteredMOs = candidateMOs;
      const soPartnerMap = new Map<string, number>();
      const soIdMap = new Map<string, number>();
      const soUserMap = new Map<string, { id: number; name: string }>();

      if (originNames.length > 0) {
        // Get partner_id and user_id (salesperson) for each SO within the target company
        const soPartners = await this.searchReadRecords<{
          id: number;
          name: string;
          partner_id: [number, string] | false;
          user_id: [number, string] | false;
        }>('sale.order', {
          domain: [
            ['company_id', '=', targetCompanyId],
            ['name', 'in', originNames],
          ],
          fields: ['id', 'name', 'partner_id', 'user_id'],
          limit: 500,
        });

        for (const so of soPartners) {
          soIdMap.set(so.name, so.id);
          if (so.partner_id && Array.isArray(so.partner_id)) {
            soPartnerMap.set(so.name, so.partner_id[0]);
          }
          if (so.user_id && Array.isArray(so.user_id)) {
            soUserMap.set(so.name, { id: so.user_id[0], name: String(so.user_id[1]) });
          }
        }

        // Filter: only MOs where the SO's partner matches the intake partner (and not URBAN VIBE 2)
        clientFilteredMOs = candidateMOs.filter(mo => {
          if (!mo.origin) return false;
          const soName = extractSoNameFromOrigin(mo.origin) || mo.origin;
          const soPartnerId = soPartnerMap.get(mo.origin) ?? (soName ? soPartnerMap.get(soName) : undefined);
          return soPartnerId === input.partnerId && soPartnerId !== 350;
        });
      } else {
        // No origins — can't match by client, return empty
        return [];
      }

      if (!clientFilteredMOs.length) return [];

      // 4. Check if the related SO or MO has a Purchase Order with this board product line
      const candidateOrigins = [...new Set(
        clientFilteredMOs.flatMap(mo => {
          const list: string[] = [];
          if (mo.origin) {
            list.push(mo.origin);
            const extracted = extractSoNameFromOrigin(mo.origin);
            if (extracted) list.push(extracted);
          }
          if (mo.name) list.push(mo.name);
          return list;
        }).filter(Boolean) as string[]
      )];

      const purchaseOrders = candidateOrigins.length > 0
        ? await this.searchReadRecords<{
          id: number;
          name: string;
          origin: string | false;
        }>('purchase.order', {
          domain: [
            ['company_id', '=', targetCompanyId],
            ['origin', 'in', candidateOrigins],
            ['state', 'not in', ['cancel']],
          ],
          fields: ['id', 'name', 'origin'],
          limit: 500,
        })
        : [];

      // Check PO lines for matching board products (origin -> Set of PO names)
      const soOriginsWithBoardPO = new Map<string, Set<string>>();
      if (purchaseOrders.length > 0) {
        const poIds = purchaseOrders.map(po => po.id);
        const poLines = await this.searchReadRecords<{
          order_id: [number, string];
          product_id: [number, string] | false;
        }>('purchase.order.line', {
          domain: [['order_id', 'in', poIds]],
          fields: ['order_id', 'product_id'],
          limit: 2000,
        });

        // Map PO ID to origin and PO name
        const poInfoMap = new Map<number, { origin: string; name: string }>();
        for (const po of purchaseOrders) {
          if (po.origin) poInfoMap.set(po.id, { origin: po.origin, name: po.name });
        }

        for (const line of poLines) {
          const poId = Array.isArray(line.order_id) ? line.order_id[0] : 0;
          // Check if the PO line is for the SAME board product
          const productId = Array.isArray(line.product_id) ? line.product_id[0] : 0;
          if (productId === input.productId) {
            const info = poInfoMap.get(poId);
            if (info && info.origin) {
              const orig = info.origin;
              const extracted = extractSoNameFromOrigin(orig);
              if (!soOriginsWithBoardPO.has(orig)) soOriginsWithBoardPO.set(orig, new Set());
              soOriginsWithBoardPO.get(orig)!.add(info.name);
              if (extracted) {
                if (!soOriginsWithBoardPO.has(extracted)) soOriginsWithBoardPO.set(extracted, new Set());
                soOriginsWithBoardPO.get(extracted)!.add(info.name);
              }
            }
          }
        }
      }

      // Exclude MOs whose SO has a PO covering this board
      const finalMOs = clientFilteredMOs.filter(mo => {
        if (!mo.origin) return false;
        const soName = extractSoNameFromOrigin(mo.origin) || mo.origin;
        const hasPo = (mo.origin && soOriginsWithBoardPO.has(mo.origin)) ||
          (soName && soOriginsWithBoardPO.has(soName)) ||
          (mo.name && soOriginsWithBoardPO.has(mo.name));
        return !hasPo;
      });

      // 5. Build result with quantity info from the matching moves and PO flags
      return finalMOs.map(mo => {
        const move = matchingMoves.find(m => {
          const rmId = Array.isArray(m.raw_material_production_id)
            ? m.raw_material_production_id[0]
            : m.raw_material_production_id;
          return rmId === mo.id;
        });

        const soName = mo.origin ? (extractSoNameFromOrigin(mo.origin) || mo.origin) : null;
        const soId = (mo.origin ? soIdMap.get(mo.origin) : undefined) ?? (soName ? soIdMap.get(soName) : null) ?? null;
        const soUser = (mo.origin ? soUserMap.get(mo.origin) : undefined) ?? (soName ? soUserMap.get(soName) : null) ?? null;

        const poNamesSet = new Set<string>();
        if (mo.origin && soOriginsWithBoardPO.has(mo.origin)) {
          for (const name of soOriginsWithBoardPO.get(mo.origin)!) poNamesSet.add(name);
        }
        if (soName && soOriginsWithBoardPO.has(soName)) {
          for (const name of soOriginsWithBoardPO.get(soName)!) poNamesSet.add(name);
        }
        if (mo.name && soOriginsWithBoardPO.has(mo.name)) {
          for (const name of soOriginsWithBoardPO.get(mo.name)!) poNamesSet.add(name);
        }
        const boardPoNames = Array.from(poNamesSet);
        const hasBoardPo = boardPoNames.length > 0;

        return {
          moId: mo.id,
          moName: mo.name,
          origin: mo.origin,
          soId,
          soName,
          soUserId: soUser?.id ?? null,
          soUserName: soUser?.name ?? null,
          hasBoardPo,
          boardPoNames,
          qtyNeeded: move ? Number(move.product_uom_qty || 0) : 0,
          qtyReserved: move ? Number(move.quantity || 0) : 0,
          state: mo.state,
        };
      });
    } catch (err) {
      console.error('[OdooClient] Failed to find MOs for board intake:', err);
      return [];
    }
  }

  /**
   * Reserve stock on manufacturing orders by calling action_assign.
   * This triggers Odoo's built-in reservation engine to allocate available stock.
   */
  async reserveStockOnMOs(moIds: number[]): Promise<{ reserved: number[]; failed: number[] }> {
    const uniqueMoIds = [...new Set(moIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
    if (!uniqueMoIds.length) {
      return { reserved: [], failed: [] };
    }

    try {
      await this.callRecordMethod('mrp.production', 'action_assign', uniqueMoIds);
      return { reserved: uniqueMoIds, failed: [] };
    } catch (batchErr) {
      console.warn(`[OdooClient] Batch action_assign failed for [${uniqueMoIds.join(', ')}], falling back to per-MO:`, batchErr);
    }

    const reserved: number[] = [];
    const failed: number[] = [];

    for (const moId of uniqueMoIds) {
      try {
        await this.callRecordMethod('mrp.production', 'action_assign', [moId]);
        reserved.push(moId);
      } catch (err) {
        console.warn(`[OdooClient] Failed to reserve stock on MO ${moId}:`, err);
        failed.push(moId);
      }
    }

    return { reserved, failed };
  }

  /**
   * Fetch pending board component requirements for active MOs of a specific client.
   * Only returns components where the origin SO has no Purchase Order covering that board.
   */
  async getCustomerBoardRequirements(partnerId: number): Promise<Array<{
    moId: number;
    moName: string;
    origin: string | null;
    productId: number;
    productName: string;
    qtyNeeded: number;
    qtyReserved: number;
    qtyMissing: number;
  }>> {
    try {
      if (partnerId === 350) return [];
      const targetCompanyId = await this.getTargetCompanyId();

      // 1. Get all active MOs for target company (strictly excluding URBAN VIBE 2)
      const rawActiveMOs = await this.searchReadRecords<{
        id: number;
        name: string;
        state: string;
        origin: string | null;
        product_id?: [number, string] | false;
        product_qty?: number;
      }>('mrp.production', {
        domain: [
          ['company_id', '=', targetCompanyId],
          ['state', 'in', ['confirmed', 'progress']],
        ],
        fields: ['id', 'name', 'state', 'origin', 'product_id', 'product_qty'],
        limit: 200,
        order: 'create_date desc, id desc',
      });

      const activeMOs = rawActiveMOs.filter(
        (mo) => !String(mo.name || '').toUpperCase().startsWith('VA/')
      );

      if (!activeMOs.length) return [];

      // 2. Filter active MOs to the ones matching partnerId (via SO partner_id)
      const originNames = [...new Set(activeMOs.map(mo => mo.origin).filter(Boolean) as string[])];
      if (originNames.length === 0) return [];

      const soPartners = await this.searchReadRecords<{
        name: string;
        partner_id: [number, string] | false;
      }>('sale.order', {
        domain: [
          ['company_id', '=', targetCompanyId],
          ['name', 'in', originNames],
        ],
        fields: ['name', 'partner_id'],
        limit: 500,
      });

      const soPartnerMap = new Map<string, number>();
      for (const so of soPartners) {
        if (so.partner_id && Array.isArray(so.partner_id)) {
          soPartnerMap.set(so.name, so.partner_id[0]);
        }
      }

      const clientMOs = activeMOs.filter(mo => {
        if (!mo.origin) return false;
        const pId = soPartnerMap.get(mo.origin);
        return pId === partnerId && pId !== 350;
      });

      if (!clientMOs.length) return [];

      // 3. Get raw components for client MOs
      const moIds = clientMOs.map(mo => mo.id);
      const rawMoves = await this.getBulkManufacturingOrderComponents(moIds);

      // Filter moves to only board products
      const boardMoves = rawMoves.filter(m => {
        const productName = Array.isArray(m.product_id) ? m.product_id[1] : '';
        return isBoardProductName(productName);
      });

      if (!boardMoves.length) return [];

      // Build requirement list, aggregating multiple moves for the same MO and product
      const requirementsMap = new Map<string, {
        moId: number;
        moName: string;
        origin: string | null;
        productId: number;
        productName: string;
        qtyNeeded: number;
        qtyReserved: number;
        qtyMissing: number;
      }>();

      // Group board moves by MO ID to enforce single board component rule for cutting operations
      const boardMovesByMoId = new Map<number, typeof boardMoves>();
      for (const move of boardMoves) {
        const rmId = Array.isArray(move.raw_material_production_id)
          ? move.raw_material_production_id[0]
          : move.raw_material_production_id;
        if (!rmId) continue;
        const list = boardMovesByMoId.get(rmId) || [];
        list.push(move);
        boardMovesByMoId.set(rmId, list);
      }

      const filteredBoardMoves: typeof boardMoves = [];
      for (const [rmId, moMoves] of boardMovesByMoId.entries()) {
        const mo = clientMOs.find(m => m.id === rmId);
        if (!mo) continue;
        const moProductName = Array.isArray(mo.product_id) ? mo.product_id[1] : '';
        const isCutting = isCuttingProductOrWorkOrder(moProductName, mo.name);

        if (isCutting && moMoves.length > 1) {
          const chosen = selectBestBoardComponent({
            moProductName,
            moQty: mo.product_qty,
            boardMoves: moMoves as any,
            sheetMaterials: [],
          });
          filteredBoardMoves.push({
            ...chosen.chosenMove,
            product_uom_qty: chosen.alignedQty,
          } as any);
        } else {
          filteredBoardMoves.push(...moMoves);
        }
      }

      for (const move of filteredBoardMoves) {
        const moId = Array.isArray(move.raw_material_production_id)
          ? move.raw_material_production_id[0]
          : move.raw_material_production_id;

        const mo = clientMOs.find(m => m.id === moId);
        if (!mo) continue;

        const productId = Array.isArray(move.product_id) ? move.product_id[0] : 0;
        const productName = Array.isArray(move.product_id) ? move.product_id[1] : '';

        const moProductName = Array.isArray(mo.product_id) ? mo.product_id[1] : '';
        const isCutting = isCuttingProductOrWorkOrder(moProductName, mo.name);

        let qtyNeeded = Number(move.product_uom_qty || 0);
        if (isCutting && typeof mo.product_qty === 'number' && mo.product_qty > 0) {
          qtyNeeded = Math.min(qtyNeeded, mo.product_qty);
        }

        const qtyReserved = Number(move.quantity || 0);
        const key = `${moId}_${productId}`;
        const existing = requirementsMap.get(key);

        if (existing) {
          existing.qtyNeeded += qtyNeeded;
          existing.qtyReserved += qtyReserved;
          existing.qtyMissing = Math.max(0, existing.qtyNeeded - existing.qtyReserved);
        } else {
          requirementsMap.set(key, {
            moId: mo.id,
            moName: mo.name,
            origin: mo.origin,
            productId,
            productName,
            qtyNeeded,
            qtyReserved,
            qtyMissing: Math.max(0, qtyNeeded - qtyReserved),
          });
        }
      }

      return Array.from(requirementsMap.values()).filter(r => r.qtyMissing > 0);
    } catch (err) {
      console.error('[OdooClient] Failed to get customer board requirements:', err);
      return [];
    }
  }
}
