"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MISSING_JOB_SUMMARY_ACTIVITY_PATTERNS = exports.DAILY_MISSING_JS_SWEEP_LOG_MESSAGE = exports.MISSING_JOB_SUMMARY_SWEEP_LOOKBACK_DAYS = exports.MISSING_JOB_SUMMARY_DAILY_SWEEP_MINUTE = exports.MISSING_JOB_SUMMARY_GRACE_MINUTES = exports.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY = exports.JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY = void 0;
exports.isJobSummaryExcludedClientName = isJobSummaryExcludedClientName;
exports.resetMissingJobSummaryDedupeCaches = resetMissingJobSummaryDedupeCaches;
exports.resetDailyMissingJobSummarySweepState = resetDailyMissingJobSummarySweepState;
exports.parseOdooUtcDateMs = parseOdooUtcDateMs;
exports.evaluateMissingJobSummaryReminderEligibility = evaluateMissingJobSummaryReminderEligibility;
exports.getLocalReminderClock = getLocalReminderClock;
exports.shouldRunDailyMissingJobSummarySweep = shouldRunDailyMissingJobSummarySweep;
exports.withSaleOrderMissingJsLock = withSaleOrderMissingJsLock;
exports.isMissingJobSummaryActivitySummary = isMissingJobSummaryActivitySummary;
exports.findAnyOpenMissingJobSummaryActivity = findAnyOpenMissingJobSummaryActivity;
exports.recordMissingJobSummaryActivityCreated = recordMissingJobSummaryActivityCreated;
exports.hasExistingMissingJobSummaryChatterNote = hasExistingMissingJobSummaryChatterNote;
exports.postSingleMissingJobSummarySaleOrderNote = postSingleMissingJobSummarySaleOrderNote;
exports.closeOpenJobSummaryReminderActivities = closeOpenJobSummaryReminderActivities;
exports.ensureMissingJobSummaryReminder = ensureMissingJobSummaryReminder;
exports.runDailyMissingJobSummaryReminderSweep = runDailyMissingJobSummaryReminderSweep;
exports.maybeRunDailyMissingJobSummaryReminderSweep = maybeRunDailyMissingJobSummaryReminderSweep;
const db_1 = require("../models/db");
const env_1 = require("../utils/env");
const helpers_1 = require("../utils/helpers");
const logService_1 = require("./logService");
const odooClient_1 = require("./odooClient");
const odooActivityService_1 = require("./odooActivityService");
exports.JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY = 'UPLOAD JOB SUMMARY';
exports.CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY = 'CHARLES IS WAITING FOR JOB SUMMARY';
exports.MISSING_JOB_SUMMARY_GRACE_MINUTES = 90;
exports.MISSING_JOB_SUMMARY_DAILY_SWEEP_MINUTE = 16 * 60 + 40;
exports.MISSING_JOB_SUMMARY_SWEEP_LOOKBACK_DAYS = 7;
exports.DAILY_MISSING_JS_SWEEP_LOG_MESSAGE = 'Daily missing Job Summary reminder sweep completed';
exports.MISSING_JOB_SUMMARY_ACTIVITY_PATTERNS = [
    'upload job summary',
    'charles is waiting for job summary',
    'await job summary',
    'job summary required',
    'job summary missing',
];
const EDGE_BANDING_REMINDER_THRESHOLD = 1000;
const EDGE_BANDING_LINE_PREFIX = /^\s*(?:\[[^\]]+\]\s*)?(?:edge\s+banding\s+services?|edge\s+band\s+services?)\b/i;
const JOB_SUMMARY_EXCLUDED_CLIENT_PATTERNS = [
    /\bflorence\s+masese\b/i,
];
function isJobSummaryExcludedClientName(name) {
    const normalized = String(name || '').trim().replace(/\s+/g, ' ');
    if (!normalized)
        return false;
    return JOB_SUMMARY_EXCLUDED_CLIENT_PATTERNS.some((pattern) => pattern.test(normalized));
}
// Per-Sales-Order in-flight lock and short-term cache to prevent duplicate
// activities or notes within the same scheduler run or concurrent webhook calls.
const inFlightMissingJsLocks = new Map();
const recentMissingJsSoNoteCache = new Map();
const recentMissingJsActivityCache = new Map();
const IN_MEMORY_DEDUPE_TTL_MS = 10 * 60 * 1000;
function resetMissingJobSummaryDedupeCaches() {
    inFlightMissingJsLocks.clear();
    recentMissingJsSoNoteCache.clear();
    recentMissingJsActivityCache.clear();
}
let lastDailyMissingJsSweepDate = null;
let lastDailySweepDbChecked = false;
let dailyMissingJsSweepInFlight = null;
function resetDailyMissingJobSummarySweepState() {
    lastDailyMissingJsSweepDate = null;
    lastDailySweepDbChecked = false;
    dailyMissingJsSweepInFlight = null;
}
function parseOdooUtcDateMs(value) {
    if (!value) {
        return 0;
    }
    const trimmed = String(value).trim();
    if (!trimmed) {
        return 0;
    }
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)) {
        const parsedUtc = Date.parse(`${trimmed.replace(' ', 'T')}Z`);
        if (Number.isFinite(parsedUtc)) {
            return parsedUtc;
        }
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
}
/**
 * Evaluates whether a confirmed Sales Order without a Job Summary PDF has passed the
 * confirmation grace period (default 90 minutes = 1.5h) and should receive an
 * "UPLOAD JOB SUMMARY" reminder activity on the current scheduler pass.
 */
function evaluateMissingJobSummaryReminderEligibility(order, options = {}) {
    const graceMinutes = Math.max(0, Number.isFinite(Number(options.graceMinutes))
        ? Number(options.graceMinutes)
        : exports.MISSING_JOB_SUMMARY_GRACE_MINUTES);
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    const confirmedMs = parseOdooUtcDateMs(order.date_order);
    const orderAgeMinutes = confirmedMs > 0 ? Math.max(0, Math.floor((nowMs - confirmedMs) / 60000)) : null;
    if (options.forceImmediate) {
        return {
            eligible: true,
            orderAgeMinutes,
            graceMinutes,
            remainingMinutes: 0,
            eligibleAfterIso: null,
            forcedImmediate: true,
        };
    }
    if (confirmedMs <= 0 || graceMinutes === 0) {
        return {
            eligible: true,
            orderAgeMinutes,
            graceMinutes,
            remainingMinutes: 0,
            eligibleAfterIso: null,
            forcedImmediate: false,
        };
    }
    const graceMs = graceMinutes * 60 * 1000;
    const elapsedMs = nowMs - confirmedMs;
    if (elapsedMs >= graceMs) {
        return {
            eligible: true,
            orderAgeMinutes,
            graceMinutes,
            remainingMinutes: 0,
            eligibleAfterIso: null,
            forcedImmediate: false,
        };
    }
    const remainingMinutes = Math.max(1, Math.ceil((graceMs - elapsedMs) / 60000));
    return {
        eligible: false,
        orderAgeMinutes,
        graceMinutes,
        remainingMinutes,
        eligibleAfterIso: new Date(confirmedMs + graceMs).toISOString(),
        forcedImmediate: false,
    };
}
function getLocalReminderClock(now = new Date(), timeZone = env_1.env.APP_TIMEZONE || 'Africa/Nairobi') {
    const formatter = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
        hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(now);
    const value = (type) => parts.find((part) => part.type === type)?.value || '00';
    const hour = Number(value('hour'));
    const minute = Number(value('minute'));
    const safeHour = Number.isFinite(hour) ? hour : 0;
    const safeMinute = Number.isFinite(minute) ? minute : 0;
    const localDate = `${value('year')}-${value('month')}-${value('day')}`;
    return {
        timeZone,
        localDate,
        hour: safeHour,
        minute: safeMinute,
        localMinute: safeHour * 60 + safeMinute,
        label: `${localDate} ${value('hour')}:${value('minute')}:${value('second')}`,
    };
}
/**
 * Pure check for whether the once-per-day catch-up sweep should run.
 * Unlike a narrow 10-minute window (e.g. 16:40-16:50), this triggers on the FIRST pass
 * at or after `targetMinute` (default 16:40 EAT) each local calendar day, so cooldowns
 * or scheduler lock contention can never cause a day's sweep to be missed.
 */
function shouldRunDailyMissingJobSummarySweep(params) {
    const targetMinute = Number.isFinite(Number(params.targetMinute))
        ? Number(params.targetMinute)
        : exports.MISSING_JOB_SUMMARY_DAILY_SWEEP_MINUTE;
    if (!params.localDate) {
        return false;
    }
    if (params.lastSweepDate === params.localDate) {
        return false;
    }
    return params.localMinute >= targetMinute;
}
async function withSaleOrderMissingJsLock(saleOrderId, fn) {
    const previous = inFlightMissingJsLocks.get(saleOrderId) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
        release = resolve;
    });
    const chained = previous.then(() => current);
    inFlightMissingJsLocks.set(saleOrderId, chained);
    await previous;
    try {
        return await fn();
    }
    finally {
        release();
        if (inFlightMissingJsLocks.get(saleOrderId) === chained) {
            inFlightMissingJsLocks.delete(saleOrderId);
        }
    }
}
function isMissingJobSummaryActivitySummary(summary) {
    const clean = (0, odooActivityService_1.stripSummaryTimestamp)(String(summary || ''));
    if (!clean)
        return false;
    return exports.MISSING_JOB_SUMMARY_ACTIVITY_PATTERNS.some((pattern) => clean.includes(pattern));
}
function relationId(value) {
    return Array.isArray(value) ? Number(value[0]) : null;
}
function relationLabel(value) {
    return Array.isArray(value) ? value[1] : '';
}
function lineDisplayName(line) {
    return relationLabel(line.product_id) || line.name || '';
}
function isEdgeBandingServiceLine(line) {
    const candidates = [lineDisplayName(line), line.name || ''];
    return candidates.some((candidate) => EDGE_BANDING_LINE_PREFIX.test(candidate));
}
function getLineAmount(line) {
    const priceTotal = Number(line.price_total);
    if (Number.isFinite(priceTotal) && priceTotal > 0) {
        return priceTotal;
    }
    const priceSubtotal = Number(line.price_subtotal);
    return Number.isFinite(priceSubtotal) ? priceSubtotal : 0;
}
function formatAmount(value) {
    return new Intl.NumberFormat('en-KE', {
        style: 'currency',
        currency: 'KES',
        maximumFractionDigits: 2,
    }).format(value);
}
function reminderAssigneeId(order) {
    return relationId(order.user_id) || relationId(order.create_uid);
}
/**
 * Checks whether ANY open missing-Job-Summary activity already exists for this Sales Order
 * (either directly on `sale.order` or on any linked `purchase.order`).
 * Enforces the rule: at most ONE missing Job Summary activity per Sales Order.
 */
async function findAnyOpenMissingJobSummaryActivity(client, input) {
    const now = Date.now();
    const cached = recentMissingJsActivityCache.get(input.saleOrderId);
    if (cached && now - cached.at < IN_MEMORY_DEDUPE_TTL_MS) {
        return {
            exists: true,
            activityId: cached.activityId,
            sourceModel: 'sale.order',
            summary: exports.JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY,
        };
    }
    // 1. Check all open activities on the Sales Order itself
    const soActivities = await (0, odooActivityService_1.findOpenActivities)(client, {
        modelName: 'sale.order',
        recordId: input.saleOrderId,
    }).catch(() => []);
    const matchingSoActivity = soActivities.find((act) => isMissingJobSummaryActivitySummary(act.summary));
    if (matchingSoActivity) {
        recentMissingJsActivityCache.set(input.saleOrderId, { activityId: matchingSoActivity.id, at: Date.now() });
        return {
            exists: true,
            activityId: matchingSoActivity.id,
            sourceModel: 'sale.order',
            summary: String(matchingSoActivity.summary || ''),
        };
    }
    // 2. Check open activities on the specific PO (if provided) and any sibling POs linked to the same SO
    const poIdsToCheck = new Set();
    if (input.purchaseOrderId && input.purchaseOrderId > 0) {
        poIdsToCheck.add(input.purchaseOrderId);
    }
    const cleanSoName = String(input.saleOrderName || '').trim();
    if (cleanSoName) {
        const linkedPos = await client
            .searchReadRecords('purchase.order', {
            domain: [
                ['origin', 'ilike', cleanSoName],
                ['state', '!=', 'cancel'],
            ],
            fields: ['id'],
            limit: 20,
        })
            .catch(() => []);
        for (const po of linkedPos) {
            if (po?.id)
                poIdsToCheck.add(po.id);
        }
    }
    if (poIdsToCheck.size > 0) {
        const poActivities = await client
            .searchReadRecords('mail.activity', {
            domain: [
                ['res_model', '=', 'purchase.order'],
                ['res_id', 'in', Array.from(poIdsToCheck)],
            ],
            fields: ['id', 'summary', 'note', 'user_id', 'date_deadline', 'create_date'],
            limit: 50,
            order: 'id desc',
        })
            .catch(() => []);
        const matchingPoActivity = poActivities.find((act) => isMissingJobSummaryActivitySummary(act.summary));
        if (matchingPoActivity) {
            recentMissingJsActivityCache.set(input.saleOrderId, { activityId: matchingPoActivity.id, at: Date.now() });
            return {
                exists: true,
                activityId: matchingPoActivity.id,
                sourceModel: 'purchase.order',
                summary: String(matchingPoActivity.summary || ''),
            };
        }
    }
    return { exists: false, activityId: null, sourceModel: null, summary: null };
}
function recordMissingJobSummaryActivityCreated(saleOrderId, activityId) {
    recentMissingJsActivityCache.set(saleOrderId, { activityId, at: Date.now() });
}
/**
 * Checks whether ANY missing-Job-Summary chatter note already exists on the Sales Order
 * (including older mirrored PO notes or prior "Job Summary Required" notes).
 */
async function hasExistingMissingJobSummaryChatterNote(client, saleOrderId) {
    const cachedAt = recentMissingJsSoNoteCache.get(saleOrderId);
    if (cachedAt && Date.now() - cachedAt < IN_MEMORY_DEDUPE_TTL_MS) {
        return true;
    }
    try {
        const existing = await client.searchReadRecords('mail.message', {
            domain: [
                ['model', '=', 'sale.order'],
                ['res_id', '=', saleOrderId],
                '|',
                '|',
                ['body', 'ilike', 'Job Summary Required'],
                ['body', 'ilike', 'Job Summary Missing Alert'],
                ['body', 'ilike', 'no Job Summary PDF is attached'],
            ],
            fields: ['id'],
            limit: 1,
        });
        if (Array.isArray(existing) && existing.length > 0) {
            recentMissingJsSoNoteCache.set(saleOrderId, Date.now());
            return true;
        }
        return false;
    }
    catch {
        return false;
    }
}
/**
 * Posts at most ONE missing-Job-Summary chatter note on the Sales Order using the concise
 * "Job Summary Required" format (never mirrored from PO chatter and never duplicated across runs).
 */
async function postSingleMissingJobSummarySaleOrderNote(client, input) {
    const alreadyExists = await hasExistingMissingJobSummaryChatterNote(client, input.saleOrderId);
    if (alreadyExists) {
        return { posted: false, reason: 'already_exists' };
    }
    const cleanPoName = String(input.poName || '').trim();
    const bodyHtml = cleanPoName
        ? `<p>⚠️ <strong>Job Summary Required for PO ${cleanPoName}:</strong></p>` +
            `<p>Purchase Order <strong>${cleanPoName}</strong> is confirmed, but no Job Summary PDF is attached to this Sales Order. Please attach the Job Summary PDF ASAP in this log note area so procurement can be verified.</p>`
        : `<p>⚠️ <strong>Job Summary Required:</strong></p>` +
            `<p>No Job Summary PDF is attached to this Sales Order. Please attach the Job Summary PDF ASAP in this log note area so production and procurement can be verified.</p>`;
    await client.postModelChatterMessage('sale.order', input.saleOrderId, bodyHtml, undefined, { skipSoSync: true });
    recentMissingJsSoNoteCache.set(input.saleOrderId, Date.now());
    return { posted: true, reason: 'posted' };
}
async function closeOpenJobSummaryReminderActivities(client, orderId, feedback = 'Job Summary PDF was uploaded.', saleOrderName) {
    recentMissingJsActivityCache.delete(orderId);
    const openSoActivities = await (0, odooActivityService_1.findOpenActivities)(client, {
        modelName: 'sale.order',
        recordId: orderId,
    });
    const matchingSoIds = openSoActivities
        .filter((act) => isMissingJobSummaryActivitySummary(act.summary))
        .map((act) => act.id);
    let matchingPoIds = [];
    const cleanSoName = String(saleOrderName || '').trim();
    if (cleanSoName) {
        const linkedPos = await client
            .searchReadRecords('purchase.order', {
            domain: [
                ['origin', 'ilike', cleanSoName],
                ['state', '!=', 'cancel'],
            ],
            fields: ['id'],
            limit: 20,
        })
            .catch(() => []);
        if (linkedPos.length > 0) {
            const poActivities = await client
                .searchReadRecords('mail.activity', {
                domain: [
                    ['res_model', '=', 'purchase.order'],
                    ['res_id', 'in', linkedPos.map((p) => p.id)],
                ],
                fields: ['id', 'summary'],
                limit: 50,
            })
                .catch(() => []);
            matchingPoIds = poActivities
                .filter((act) => isMissingJobSummaryActivitySummary(act.summary))
                .map((act) => act.id);
        }
    }
    const allIds = [...new Set([...matchingSoIds, ...matchingPoIds])];
    if (allIds.length === 0) {
        return { closedCount: 0, activityIds: [] };
    }
    const result = await (0, odooActivityService_1.closeActivities)(client, allIds, feedback);
    return { ...result, activityIds: allIds };
}
async function ensureMissingJobSummaryReminder(client, order, filenameKeyword, preloadedAttachments) {
    const clientName = relationLabel(order.partner_id);
    const salespersonName = relationLabel(order.user_id);
    if (isJobSummaryExcludedClientName(clientName) || isJobSummaryExcludedClientName(salespersonName)) {
        return {
            status: 'excluded_client',
            clientName: clientName || salespersonName,
        };
    }
    return withSaleOrderMissingJsLock(order.id, async () => {
        const attachments = preloadedAttachments ?? (await client.getAttachments(order.id));
        const hasJobSummary = attachments.some((attachment) => (0, helpers_1.isJobSummaryAttachment)(attachment, filenameKeyword));
        if (hasJobSummary) {
            const closeResult = await closeOpenJobSummaryReminderActivities(client, order.id, 'Job Summary PDF was detected.', order.name);
            return {
                status: closeResult.closedCount > 0 ? 'closed_after_upload' : 'has_job_summary',
                closeResult,
            };
        }
        const lines = await client.getSaleOrderLines(order.id);
        const edgeBandingLines = lines.filter((line) => !line.display_type && isEdgeBandingServiceLine(line));
        const edgeBandingTotal = edgeBandingLines.reduce((total, line) => total + getLineAmount(line), 0);
        if (edgeBandingTotal <= EDGE_BANDING_REMINDER_THRESHOLD) {
            return {
                status: 'below_threshold',
                edgeBandingTotal,
                threshold: EDGE_BANDING_REMINDER_THRESHOLD,
                edgeBandingLineCount: edgeBandingLines.length,
            };
        }
        // Unified check across BOTH sale.order and any linked purchase.order:
        // never duplicate an existing missing-Job-Summary activity or note.
        const existingAny = await findAnyOpenMissingJobSummaryActivity(client, {
            saleOrderId: order.id,
            saleOrderName: order.name,
        });
        if (existingAny.exists) {
            return {
                status: 'already_exists',
                activityId: existingAny.activityId,
                sourceModel: existingAny.sourceModel,
                edgeBandingTotal,
                edgeBandingLineCount: edgeBandingLines.length,
            };
        }
        const userId = reminderAssigneeId(order);
        if (!userId) {
            return {
                status: 'missing_assignee',
                edgeBandingTotal,
                edgeBandingLineCount: edgeBandingLines.length,
            };
        }
        const activityId = await (0, odooActivityService_1.createTodoActivity)(client, {
            modelName: 'sale.order',
            recordId: order.id,
            userId,
            summary: exports.JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY,
            noteLines: [
                `Sales Order: ${order.name}`,
                `Edge banding service total: ${formatAmount(edgeBandingTotal)}`,
                `Matching edge banding line(s): ${edgeBandingLines.length}`,
                `No matching Job Summary PDF was found. Please attach the Job Summary PDF ASAP in this log note area.`,
            ],
        });
        recordMissingJobSummaryActivityCreated(order.id, activityId);
        const noteResult = await postSingleMissingJobSummarySaleOrderNote(client, {
            saleOrderId: order.id,
        }).catch(() => ({ posted: false, reason: 'already_exists' }));
        return {
            status: 'created',
            activityId,
            notePosted: noteResult.posted,
            assignedUserId: userId,
            edgeBandingTotal,
            edgeBandingLineCount: edgeBandingLines.length,
        };
    });
}
async function getLastLoggedDailySweepDate() {
    try {
        const row = await (0, db_1.queryOne)(`SELECT context_json FROM logs WHERE message = ? ORDER BY created_at DESC LIMIT 1`, [exports.DAILY_MISSING_JS_SWEEP_LOG_MESSAGE]);
        if (!row?.context_json) {
            return null;
        }
        const parsed = (0, helpers_1.safeJsonParse)(row.context_json, {});
        const localDate = typeof parsed.localDate === 'string' ? parsed.localDate.trim() : '';
        return /^\d{4}-\d{2}-\d{2}$/.test(localDate) ? localDate : null;
    }
    catch {
        return null;
    }
}
/**
 * Full catch-up sweep across ALL confirmed target-company Sales Orders from the last 7 days
 * (not limited by the normal scheduler batchSize). Uses bulk `ir.attachment` lookups so it is
 * lightweight on Odoo and creates "UPLOAD JOB SUMMARY" reminders for every eligible order
 * that still lacks a Job Summary PDF past the confirmation grace window.
 */
async function runDailyMissingJobSummaryReminderSweep(client, options) {
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    const clock = getLocalReminderClock(new Date(nowMs));
    const localDate = options.localDate || clock.localDate;
    const lookbackDays = Math.max(1, Number.isFinite(Number(options.lookbackDays))
        ? Number(options.lookbackDays)
        : exports.MISSING_JOB_SUMMARY_SWEEP_LOOKBACK_DAYS);
    const graceMinutes = Number.isFinite(Number(options.graceMinutes))
        ? Number(options.graceMinutes)
        : exports.MISSING_JOB_SUMMARY_GRACE_MINUTES;
    const maxOrders = Math.max(20, Number(options.maxOrders) || 200);
    const lookbackMs = nowMs - lookbackDays * 24 * 60 * 60 * 1000;
    const configuredMs = parseOdooUtcDateMs(options.confirmedFromDate || '');
    const effectiveSinceMs = configuredMs > 0 ? Math.max(configuredMs, lookbackMs) : lookbackMs;
    const effectiveSinceDate = (0, helpers_1.formatOdooDateTime)(new Date(effectiveSinceMs));
    const orders = await client.getConfirmedSalesOrdersSince(effectiveSinceDate, maxOrders, 45000);
    const eligibleOrders = orders.filter((order) => evaluateMissingJobSummaryReminderEligibility(order, {
        nowMs,
        graceMinutes,
    }).eligible);
    const keyword = String(options.filenameKeyword || '').trim();
    const ordersWithJobSummary = new Set();
    // Bulk-fetch attachments for eligible SOs in chunks of 100 to avoid per-order RPC overhead
    for (let i = 0; i < eligibleOrders.length; i += 100) {
        const chunkIds = eligibleOrders.slice(i, i + 100).map((o) => o.id);
        if (!chunkIds.length)
            continue;
        const domain = [
            ['res_model', '=', 'sale.order'],
            ['res_id', 'in', chunkIds],
        ];
        if (keyword) {
            domain.push(['name', 'ilike', keyword]);
        }
        const attachments = await client.searchReadRecords('ir.attachment', {
            domain,
            fields: ['id', 'res_id', 'name', 'mimetype', 'create_date'],
            limit: Math.max(200, chunkIds.length * 5),
        });
        for (const att of attachments) {
            const resId = Number(att.res_id);
            if (!Number.isSafeInteger(resId) || resId <= 0)
                continue;
            const asInfo = {
                id: Number(att.id),
                name: String(att.name || ''),
                mimetype: att.mimetype ? String(att.mimetype) : undefined,
                create_date: att.create_date ? String(att.create_date) : undefined,
            };
            if ((0, helpers_1.isJobSummaryAttachment)(asInfo, options.filenameKeyword)) {
                ordersWithJobSummary.add(resId);
            }
        }
    }
    const missingJsOrders = eligibleOrders.filter((order) => !ordersWithJobSummary.has(order.id));
    let createdCount = 0;
    let alreadyExistsCount = 0;
    let belowThresholdCount = 0;
    let failedCount = 0;
    const createdOrderNames = [];
    for (const order of missingJsOrders) {
        try {
            const outcome = await ensureMissingJobSummaryReminder(client, order, options.filenameKeyword, []);
            if (outcome.status === 'created') {
                createdCount += 1;
                createdOrderNames.push(order.name);
            }
            else if (outcome.status === 'already_exists') {
                alreadyExistsCount += 1;
            }
            else if (outcome.status === 'below_threshold') {
                belowThresholdCount += 1;
            }
        }
        catch (err) {
            failedCount += 1;
            if (!options.skipLog) {
                await (0, logService_1.logEvent)('warn', 'Daily missing Job Summary sweep failed for Sales Order', {
                    orderId: order.id,
                    orderName: order.name,
                    localDate,
                    error: err instanceof Error ? err.message : String(err),
                }).catch(() => undefined);
            }
        }
    }
    lastDailyMissingJsSweepDate = localDate;
    lastDailySweepDbChecked = true;
    const result = {
        ran: true,
        localDate,
        lookbackDays,
        scannedOrders: orders.length,
        eligibleAgeOrders: eligibleOrders.length,
        missingJobSummaryOrders: missingJsOrders.length,
        createdCount,
        alreadyExistsCount,
        belowThresholdCount,
        failedCount,
        createdOrderNames,
    };
    if (!options.skipLog) {
        await (0, logService_1.logEvent)('info', exports.DAILY_MISSING_JS_SWEEP_LOG_MESSAGE, {
            ...result,
            effectiveSinceDate,
        }).catch(() => undefined);
    }
    return result;
}
/**
 * Runs the 7-day missing Job Summary catch-up sweep at most once per local calendar day,
 * on the first tick at or after 16:40 EAT. Safe to call from both the fast watcher and
 * the Sales Order Scheduler without lock contention or duplicate execution.
 */
async function maybeRunDailyMissingJobSummaryReminderSweep(client, options) {
    const now = options.now || new Date();
    const clock = getLocalReminderClock(now);
    if ((0, odooClient_1.isOdooTrafficPaused)()) {
        return {
            ran: false,
            skippedReason: 'odoo_traffic_paused',
            localDate: clock.localDate,
            lookbackDays: exports.MISSING_JOB_SUMMARY_SWEEP_LOOKBACK_DAYS,
            scannedOrders: 0,
            eligibleAgeOrders: 0,
            missingJobSummaryOrders: 0,
            createdCount: 0,
            alreadyExistsCount: 0,
            belowThresholdCount: 0,
            failedCount: 0,
            createdOrderNames: [],
        };
    }
    if (dailyMissingJsSweepInFlight) {
        return dailyMissingJsSweepInFlight;
    }
    if (!shouldRunDailyMissingJobSummarySweep({
        localDate: clock.localDate,
        localMinute: clock.localMinute,
        lastSweepDate: lastDailyMissingJsSweepDate,
    })) {
        return {
            ran: false,
            skippedReason: lastDailyMissingJsSweepDate === clock.localDate
                ? 'already_ran_today'
                : 'before_daily_sweep_time',
            localDate: clock.localDate,
            lookbackDays: exports.MISSING_JOB_SUMMARY_SWEEP_LOOKBACK_DAYS,
            scannedOrders: 0,
            eligibleAgeOrders: 0,
            missingJobSummaryOrders: 0,
            createdCount: 0,
            alreadyExistsCount: 0,
            belowThresholdCount: 0,
            failedCount: 0,
            createdOrderNames: [],
        };
    }
    if (!lastDailySweepDbChecked) {
        lastDailySweepDbChecked = true;
        const persistedDate = await getLastLoggedDailySweepDate();
        if (persistedDate) {
            lastDailyMissingJsSweepDate = persistedDate;
            if (persistedDate === clock.localDate) {
                return {
                    ran: false,
                    skippedReason: 'already_ran_today_db',
                    localDate: clock.localDate,
                    lookbackDays: exports.MISSING_JOB_SUMMARY_SWEEP_LOOKBACK_DAYS,
                    scannedOrders: 0,
                    eligibleAgeOrders: 0,
                    missingJobSummaryOrders: 0,
                    createdCount: 0,
                    alreadyExistsCount: 0,
                    belowThresholdCount: 0,
                    failedCount: 0,
                    createdOrderNames: [],
                };
            }
        }
    }
    dailyMissingJsSweepInFlight = runDailyMissingJobSummaryReminderSweep(client, {
        filenameKeyword: options.filenameKeyword,
        confirmedFromDate: options.confirmedFromDate,
        nowMs: now.getTime(),
        localDate: clock.localDate,
    }).finally(() => {
        dailyMissingJsSweepInFlight = null;
    });
    return dailyMissingJsSweepInFlight;
}
