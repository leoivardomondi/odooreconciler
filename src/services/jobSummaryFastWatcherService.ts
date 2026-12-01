import { queryAll } from '../models/db';
import {
  getExtractedResultByHistoryId,
  getSettings,
} from '../models/repositories';
import { AttachmentInfo, ParsedJobSummaryResult, SalesOrderSummary } from '../models/types';
import {
  formatOdooDateTime,
  hasOdooConfiguration,
  isJobSummaryAttachment,
  sortAttachmentsNewestFirst,
} from '../utils/helpers';
import { extractAttachmentForOrder, sendExtractedResultToOdoo } from './extractionService';
import {
  closeOpenJobSummaryReminderActivities,
  maybeRunDailyMissingJobSummaryReminderSweep,
} from './jobSummaryReminderService';
import { logEvent } from './logService';
import { OdooClient, getEatScheduledPriority, isOdooTrafficPaused, runWithOdooPriority } from './odooClient';
import {
  auditLinkedPurchaseOrdersForSaleOrder,
  maybeRunConfirmedPoAuditSweep,
} from './poJobSummaryAuditService';
import { processSaleOrderStock } from './stockProcessingService';

export interface RecentJobSummaryAttachmentRow {
  id: number;
  res_id: number;
  name: string;
  create_date?: string | false;
  mimetype?: string | false;
}

const WATCHER_INTERVAL_MS = 90 * 1000; // Check every 90s for freshly uploaded Job Summary PDFs
const PO_REALTIME_FALLBACK_INTERVAL_MS = 30 * 1000; // Ultra-lightweight 30s fallback for freshly confirmed POs
const WATCHER_LOOKBACK_HOURS = 48;
const WATCHER_MAX_ORDERS_PER_PASS = 5;
const WATCHER_RETRY_COOLDOWN_MS = 15 * 60 * 1000; // Retry failed attachment after 15m
const PO_AUDIT_TIMEOUT_MS = 45_000;

let watcherTimer: NodeJS.Timeout | null = null;
let poWatcherTimer: NodeJS.Timeout | null = null;
let watcherPassRunning = false;
const activeOrderProcessingIds = new Set<number>();
const recentAttemptTimestamps = new Map<number, number>(); // attachmentId -> lastAttemptMs

function parseOdooUtcMs(value: string | false | null | undefined): number {
  if (!value) return 0;
  const trimmed = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(trimmed)) {
    const parsed = Date.parse(`${trimmed.replace(' ', 'T')}Z`);
    if (Number.isFinite(parsed)) return parsed;
  }
  const fallback = Date.parse(trimmed);
  return Number.isFinite(fallback) ? fallback : 0;
}

/**
 * Pure helper: given recent `ir.attachment` rows on `sale.order`, filters to Job Summary PDFs
 * whose attachment ID has not yet been processed, keeps the newest attachment per Sales Order,
 * and orders newest upload first.
 */
export function findUnprocessedJobSummaryAttachments(
  recentAttachments: RecentJobSummaryAttachmentRow[],
  processedAttachmentIds: Set<number>,
  filenameKeyword: string,
): RecentJobSummaryAttachmentRow[] {
  const matching = (recentAttachments || []).filter((att) => {
    if (!att || !Number.isSafeInteger(Number(att.id)) || Number(att.id) <= 0) return false;
    if (!Number.isSafeInteger(Number(att.res_id)) || Number(att.res_id) <= 0) return false;
    const asInfo: AttachmentInfo = {
      id: Number(att.id),
      name: String(att.name || ''),
      mimetype: att.mimetype ? String(att.mimetype) : undefined,
      create_date: att.create_date ? String(att.create_date) : undefined,
    };
    return isJobSummaryAttachment(asInfo, filenameKeyword);
  });

  // Sort newest upload first so the latest attachment per SO wins
  matching.sort((a, b) => {
    const timeDiff = parseOdooUtcMs(b.create_date) - parseOdooUtcMs(a.create_date);
    if (timeDiff !== 0) return timeDiff;
    return Number(b.id) - Number(a.id);
  });

  const latestByOrderId = new Map<number, RecentJobSummaryAttachmentRow>();
  for (const att of matching) {
    const orderId = Number(att.res_id);
    if (!latestByOrderId.has(orderId)) {
      latestByOrderId.set(orderId, att);
    }
  }

  return [...latestByOrderId.values()].filter((att) => !processedAttachmentIds.has(Number(att.id)));
}

/**
 * Pure helper used by Sales Order Scheduler to guarantee that any Sales Order with a freshly
 * uploaded / unprocessed Job Summary PDF jumps strictly to the front of the batch — even if
 * the order was previously deprioritized as `missing_job_summary` or `already_reconciled`.
 */
export function prioritizeSalesOrdersWithFreshJobSummaries(params: {
  candidateOrders: SalesOrderSummary[];
  unprocessedAttachments: RecentJobSummaryAttachmentRow[];
  recentlyRoutineOrderIds: Set<number>;
  batchSize: number;
  maxUrgentBatchSize?: number;
}): {
  selectedOrders: SalesOrderSummary[];
  urgentOrderIds: number[];
} {
  const safeBatchSize = Math.max(1, Number(params.batchSize) || 1);
  const maxUrgent = Math.max(safeBatchSize, Number(params.maxUrgentBatchSize || 8) || 8);

  const urgentOrderRank = new Map<number, number>();
  params.unprocessedAttachments.forEach((att, idx) => {
    const orderId = Number(att.res_id);
    if (!urgentOrderRank.has(orderId)) {
      urgentOrderRank.set(orderId, idx);
    }
  });

  const urgent: SalesOrderSummary[] = [];
  const preferred: SalesOrderSummary[] = [];
  const fallback: SalesOrderSummary[] = [];

  for (const order of params.candidateOrders || []) {
    if (urgentOrderRank.has(order.id)) {
      urgent.push(order);
    } else if (!params.recentlyRoutineOrderIds.has(order.id)) {
      preferred.push(order);
    } else {
      fallback.push(order);
    }
  }

  urgent.sort((a, b) => (urgentOrderRank.get(a.id) ?? 9999) - (urgentOrderRank.get(b.id) ?? 9999));

  const effectiveLimit = urgent.length > safeBatchSize
    ? Math.min(maxUrgent, urgent.length)
    : safeBatchSize;

  return {
    selectedOrders: [...urgent, ...preferred, ...fallback].slice(0, effectiveLimit),
    urgentOrderIds: urgent.map((o) => o.id),
  };
}

export async function getProcessedHistoryAttachmentIds(attachmentIds: number[]): Promise<Set<number>> {
  const uniqueIds = [...new Set(attachmentIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!uniqueIds.length) return new Set();

  const processed = new Set<number>();
  for (let i = 0; i < uniqueIds.length; i += 200) {
    const chunk = uniqueIds.slice(i, i + 200);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await queryAll<{ attachment_id: number }>(
      `SELECT DISTINCT attachment_id
       FROM history
       WHERE attachment_id IN (${placeholders})
         AND status IN ('sent_to_odoo', 'signature_unchanged_skipped')`,
      chunk,
    ).catch(() => []);
    for (const row of rows) {
      const id = Number(row.attachment_id);
      if (Number.isSafeInteger(id) && id > 0) processed.add(id);
    }
  }
  return processed;
}

export async function fetchRecentJobSummaryAttachmentsFromOdoo(
  client: OdooClient,
  filenameKeyword: string,
  lookbackHours = WATCHER_LOOKBACK_HOURS,
  limit = 100,
): Promise<RecentJobSummaryAttachmentRow[]> {
  const sinceDate = formatOdooDateTime(new Date(Date.now() - lookbackHours * 60 * 60 * 1000));
  const keyword = String(filenameKeyword || 'Job Summary').trim() || 'Job Summary';
  return client.searchReadRecords<RecentJobSummaryAttachmentRow>('ir.attachment', {
    domain: [
      ['res_model', '=', 'sale.order'],
      ['res_id', '!=', false],
      ['name', 'ilike', keyword],
      ['create_date', '>=', sinceDate],
    ],
    fields: ['id', 'res_id', 'name', 'create_date', 'mimetype'],
    limit,
    order: 'create_date desc, id desc',
  });
}

export interface FastSingleOrderProcessResult {
  processed: boolean;
  skippedReason?: string;
  orderId: number;
  orderName?: string;
  attachmentId?: number;
  attachmentName?: string;
  historyId?: string;
  stockFailedCount?: number;
}

/**
 * Full single-order Job Summary pipeline:
 * 1. Extract Job Summary PDF
 * 2. Send to Odoo (updates SO fields & reconciles cutting work order quantities)
 * 3. Reconcile stock / modify MO components (`processSaleOrderStock`)
 * 4. Audit linked Purchase Orders vs Job Summary match (`auditLinkedPurchaseOrdersForSaleOrder`)
 * 5. Close open missing Job Summary reminder activities
 *
 * Protected by an in-process per-order lock so concurrent webhook, watcher, and scheduler
 * runs never collide on the same Sales Order, and NEVER blocked by the PO Bill Scheduler lock.
 */
export async function processSingleSaleOrderJobSummaryNow(
  orderId: number,
  explicitAttachmentId?: number | null,
  options: {
    triggerSource?: 'fast_watcher' | 'webhook' | 'manual';
    preloadedOrder?: SalesOrderSummary;
    client?: OdooClient;
  } = {},
): Promise<FastSingleOrderProcessResult> {
  if (!Number.isSafeInteger(orderId) || orderId <= 0) {
    return { processed: false, orderId, skippedReason: 'invalid_order_id' };
  }
  if (activeOrderProcessingIds.has(orderId)) {
    return { processed: false, orderId, skippedReason: 'already_processing' };
  }

  activeOrderProcessingIds.add(orderId);
  try {
    const settings = await getSettings();
    if (!hasOdooConfiguration(settings)) {
      return { processed: false, orderId, skippedReason: 'odoo_not_configured' };
    }
    const client = options.client || new OdooClient(settings.odoo);
    const order = options.preloadedOrder || (await client.getSaleOrder(orderId));
    if (!order || !['sale', 'done'].includes(String(order.state || '').toLowerCase())) {
      return {
        processed: false,
        orderId,
        orderName: order?.name,
        skippedReason: `order_not_confirmed:${order?.state || 'missing'}`,
      };
    }

    const attachments = await client.getAttachments(orderId);
    const targetAttachment = explicitAttachmentId
      ? attachments.find((a) => Number(a.id) === Number(explicitAttachmentId))
        || attachments
          .filter((a) => isJobSummaryAttachment(a, settings.parser.filenameKeyword))
          .sort(sortAttachmentsNewestFirst)[0]
      : attachments
          .filter((a) => isJobSummaryAttachment(a, settings.parser.filenameKeyword))
          .sort(sortAttachmentsNewestFirst)[0];

    if (!targetAttachment) {
      return {
        processed: false,
        orderId,
        orderName: order.name,
        skippedReason: 'no_job_summary_attachment',
      };
    }

    // 1. Extract PDF
    const history = await extractAttachmentForOrder(orderId, targetAttachment.id, {
      preloadedOrder: order,
      preloadedAttachments: attachments,
    });

    // 2. Send extracted result to Odoo (also reconciles cutting WO quantities when !skipped)
    const sendResult = await sendExtractedResultToOdoo(history.id, false, {
      orderState: order.state,
      orderName: order.name,
    });

    // 3. Modify MO components & reconcile stock immediately
    const stockResult = await processSaleOrderStock(orderId, { skipMultiSummaryRefetch: true });

    // 4. Check Purchase Order vs Job Summary match
    try {
      const extractedRecord = await getExtractedResultByHistoryId(history.id).catch(() => null);
      await Promise.race([
        auditLinkedPurchaseOrdersForSaleOrder(
          client,
          orderId,
          extractedRecord?.resultJson as ParsedJobSummaryResult | undefined,
          order.name,
          {
            preloadedOrder: {
              id: order.id,
              name: order.name,
              user_id: Array.isArray(order.user_id) ? order.user_id : false,
              partner_id: Array.isArray(order.partner_id) ? order.partner_id : false,
            },
            skipWorkOrderReconciliation: !sendResult.skipped,
          },
        ),
        new Promise<void>((_resolve, reject) => {
          setTimeout(() => reject(new Error(`PO audit timed out after ${PO_AUDIT_TIMEOUT_MS}ms`)), PO_AUDIT_TIMEOUT_MS);
        }),
      ]);
    } catch (poAuditErr) {
      await logEvent('warn', 'Fast Job Summary processor PO audit timed out or failed', {
        triggerSource: options.triggerSource || 'fast_watcher',
        orderId,
        orderName: order.name,
        attachmentId: targetAttachment.id,
        error: poAuditErr instanceof Error ? poAuditErr.message : String(poAuditErr),
      }).catch(() => undefined);
    }

    // 5. Close any open missing Job Summary reminder activities
    await closeOpenJobSummaryReminderActivities(
      client,
      orderId,
      `Job Summary PDF ${targetAttachment.name} was detected and processed automatically.`,
      order.name,
    ).catch(() => undefined);

    await logEvent('info', 'Fast Job Summary processor completed Sales Order reconciliation', {
      triggerSource: options.triggerSource || 'fast_watcher',
      orderId,
      orderName: order.name,
      attachmentId: targetAttachment.id,
      attachmentName: targetAttachment.name,
      historyId: history.id,
      extractionSkipped: sendResult.skipped,
      stockAlreadyProcessed: stockResult.alreadyProcessed,
      stockFailedCount: stockResult.summary.failedCount,
    }).catch(() => undefined);

    return {
      processed: true,
      orderId,
      orderName: order.name,
      attachmentId: targetAttachment.id,
      attachmentName: targetAttachment.name,
      historyId: history.id,
      stockFailedCount: stockResult.summary.failedCount,
    };
  } finally {
    activeOrderProcessingIds.delete(orderId);
  }
}

export async function runJobSummaryFastWatcherPass(): Promise<{
  checkedAttachments: number;
  unprocessedFound: number;
  processedOrders: number;
}> {
  if (watcherPassRunning || isOdooTrafficPaused()) {
    return { checkedAttachments: 0, unprocessedFound: 0, processedOrders: 0 };
  }

  watcherPassRunning = true;
  const passPriority = getEatScheduledPriority('work_hours_high');
  return runWithOdooPriority(passPriority, async () => {
    try {
      const settings = await getSettings();
    if (!hasOdooConfiguration(settings)) {
      return { checkedAttachments: 0, unprocessedFound: 0, processedOrders: 0 };
    }

    const client = new OdooClient(settings.odoo);
    // Run the once-per-day 7-day missing Job Summary catch-up sweep on the first tick at/after
    // 16:40 EAT, completely independent of the Sales Order / PO Bill Scheduler global lock.
    void maybeRunDailyMissingJobSummaryReminderSweep(client, {
      filenameKeyword: settings.parser.filenameKeyword,
      confirmedFromDate: settings.scheduler.confirmedFromDate,
    }).catch(() => undefined);

    // Also run the 5-minute confirmed-PO audit sweep (7-day lookback on boot) so confirmed POs
    // are audited even if Odoo's PO webhook was missed or never fired.
    void maybeRunConfirmedPoAuditSweep(client).catch(() => undefined);

    const recentAttachments = await fetchRecentJobSummaryAttachmentsFromOdoo(
      client,
      settings.parser.filenameKeyword,
      WATCHER_LOOKBACK_HOURS,
      80,
    );
    if (!recentAttachments.length) {
      return { checkedAttachments: 0, unprocessedFound: 0, processedOrders: 0 };
    }

    const processedIds = await getProcessedHistoryAttachmentIds(recentAttachments.map((a) => Number(a.id)));
    const nowMs = Date.now();
    // Prune expired in-memory cooldown entries
    for (const [attId, ts] of recentAttemptTimestamps.entries()) {
      if (nowMs - ts >= WATCHER_RETRY_COOLDOWN_MS) {
        recentAttemptTimestamps.delete(attId);
      }
    }

    const unprocessed = findUnprocessedJobSummaryAttachments(
      recentAttachments,
      processedIds,
      settings.parser.filenameKeyword,
    ).filter((att) => {
      const lastAttempt = recentAttemptTimestamps.get(Number(att.id)) || 0;
      return nowMs - lastAttempt >= WATCHER_RETRY_COOLDOWN_MS;
    });

    if (!unprocessed.length) {
      return { checkedAttachments: recentAttachments.length, unprocessedFound: 0, processedOrders: 0 };
    }

    const targetCompanyId = await client.getTargetCompanyIdValue();
    const orderIds = [...new Set(unprocessed.map((a) => Number(a.res_id)))];
    const confirmedOrders = await client.searchReadRecords<SalesOrderSummary>('sale.order', {
      domain: [
        ['id', 'in', orderIds],
        ['company_id', '=', targetCompanyId],
        ['state', 'in', ['sale', 'done']],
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
      limit: orderIds.length + 5,
    });
    const confirmedById = new Map<number, SalesOrderSummary>(confirmedOrders.map((o) => [o.id, o]));

    let processedOrders = 0;
    for (const att of unprocessed) {
      if (processedOrders >= WATCHER_MAX_ORDERS_PER_PASS) break;
      const order = confirmedById.get(Number(att.res_id));
      if (!order) {
        // Still a draft/sent quotation or other company — do NOT set cooldown so once confirmed it processes immediately
        continue;
      }

      recentAttemptTimestamps.set(Number(att.id), Date.now());
      try {
        const res = await processSingleSaleOrderJobSummaryNow(order.id, Number(att.id), {
          triggerSource: 'fast_watcher',
          preloadedOrder: order,
          client,
        });
        if (res.processed) {
          processedOrders += 1;
        }
      } catch (err) {
        await logEvent('warn', 'Fast Job Summary watcher failed to process Sales Order', {
          orderId: order.id,
          orderName: order.name,
          attachmentId: att.id,
          attachmentName: att.name,
          error: err instanceof Error ? err.message : String(err),
        }).catch(() => undefined);
      }
    }

    return {
      checkedAttachments: recentAttachments.length,
      unprocessedFound: unprocessed.length,
      processedOrders,
    };
    } catch (err) {
      console.warn('[job-summary-fast-watcher] Pass failed:', err instanceof Error ? err.message : err);
      return { checkedAttachments: 0, unprocessedFound: 0, processedOrders: 0 };
    } finally {
      watcherPassRunning = false;
    }
  });
}

export function startJobSummaryFastWatcherInterval(): void {
  if (!watcherTimer) {
    // Run an initial check shortly after startup, then every 90s
    void runJobSummaryFastWatcherPass().catch(() => undefined);
    watcherTimer = setInterval(() => {
      void runJobSummaryFastWatcherPass().catch(() => undefined);
    }, WATCHER_INTERVAL_MS);
    watcherTimer.unref?.();
  }

  if (!poWatcherTimer) {
    // Dedicated 30s realtime fallback poller for freshly confirmed POs (in case an Odoo webhook is dropped).
    // Runs at 'high' priority during EAT work hours and 'background' at night EAT.
    poWatcherTimer = setInterval(() => {
      if (isOdooTrafficPaused()) return;
      const priority = getEatScheduledPriority('work_hours_high');
      void runWithOdooPriority(priority, async () => {
        const settings = await getSettings();
        if (!hasOdooConfiguration(settings)) return;
        const client = new OdooClient(settings.odoo);
        await maybeRunConfirmedPoAuditSweep(client);
      }).catch(() => undefined);
    }, PO_REALTIME_FALLBACK_INTERVAL_MS);
    poWatcherTimer.unref?.();
  }
}

export function stopJobSummaryFastWatcherInterval(): void {
  if (watcherTimer) {
    clearInterval(watcherTimer);
    watcherTimer = null;
  }
  if (poWatcherTimer) {
    clearInterval(poWatcherTimer);
    poWatcherTimer = null;
  }
}
