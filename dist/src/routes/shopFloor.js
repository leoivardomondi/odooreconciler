"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.shopFloorCache = exports.IN_FLIGHT_SYNC_TIMEOUT_MS = exports.inFlightWorkOrderSyncs = exports.manuallyPausedMoIds = void 0;
exports.isOverdueOrOldWorkOrder = isOverdueOrOldWorkOrder;
exports.getForceCloseOverdueOrders = getForceCloseOverdueOrders;
exports.getActiveWorkOrderSync = getActiveWorkOrderSync;
exports.isBitcherOnyangoUser = isBitcherOnyangoUser;
exports.isTintInteriorVendor = isTintInteriorVendor;
exports.isBitcherOnyangoRestrictedFromReceipt = isBitcherOnyangoRestrictedFromReceipt;
exports.optimisticallyUpdateSharedWorkOrderState = optimisticallyUpdateSharedWorkOrderState;
exports.reconcileBoardRegistrationWithStockAlerts = reconcileBoardRegistrationWithStockAlerts;
exports.buildInstantMysqlOperatorDashboard = buildInstantMysqlOperatorDashboard;
exports.fetchLiveSharedWorkOrders = fetchLiveSharedWorkOrders;
exports.refreshSharedWorkOrders = refreshSharedWorkOrders;
exports.fetchFastOperatorProfile = fetchFastOperatorProfile;
exports.buildOperatorDashboard = buildOperatorDashboard;
exports.groupWorkOrdersByAreaAndClient = groupWorkOrdersByAreaAndClient;
exports.filterPublicShopFloorOperators = filterPublicShopFloorOperators;
exports.handlePublicShopFloor = handlePublicShopFloor;
exports.handlePublicShopFloorData = handlePublicShopFloorData;
exports.handlePublicShopFloorVerifyPin = handlePublicShopFloorVerifyPin;
exports.handlePublicShopFloorOperatorAvatar = handlePublicShopFloorOperatorAvatar;
exports.logOperatorMoChatterNote = logOperatorMoChatterNote;
exports.handlePublicWorkOrderAction = handlePublicWorkOrderAction;
const express_1 = require("express");
const crypto_1 = require("crypto");
const dayjs_1 = __importDefault(require("dayjs"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const multer_1 = __importDefault(require("multer"));
const repositories_1 = require("../models/repositories");
const boardLogStockMatcher_1 = require("../services/boardLogStockMatcher");
const shopFloorValidationJobService_1 = require("../services/shopFloorValidationJobService");
const odooClient_1 = require("../services/odooClient");
const payrollBridgeService_1 = require("../services/payrollBridgeService");
const repositories_2 = require("../models/repositories");
const mailTransport_1 = require("../services/mailTransport");
const logService_1 = require("../services/logService");
const machineBreakdownCatalog_1 = require("../services/machineBreakdownCatalog");
const env_1 = require("../utils/env");
const paths_1 = require("../utils/paths");
const userIdentityService_1 = require("../services/userIdentityService");
const weeklyShopFloorReportService_1 = require("../services/weeklyShopFloorReportService");
const operatorProfileReportService_1 = require("../services/operatorProfileReportService");
const moOverdueService_1 = require("../services/moOverdueService");
const boardProductClassifier_1 = require("../services/boardProductClassifier");
const moStockShortageReportService_1 = require("../services/moStockShortageReportService");
const dailyBoardReportService_1 = require("../services/dailyBoardReportService");
const stockMirrorService_1 = require("../services/stockMirrorService");
const customerMirrorService_1 = require("../services/customerMirrorService");
const boardIntakeSyncService_1 = require("../services/boardIntakeSyncService");
const boardIntakeEmailNotificationService_1 = require("../services/boardIntakeEmailNotificationService");
const shopFloorOperatorAccessSyncService_1 = require("../services/shopFloorOperatorAccessSyncService");
const shopFloorPendingSyncService_1 = require("../services/shopFloorPendingSyncService");
const operatorActionPopupService_1 = require("../services/operatorActionPopupService");
const poJobSummaryAuditService_1 = require("../services/poJobSummaryAuditService");
const workOrderQuantityReconciliationService_1 = require("../services/workOrderQuantityReconciliationService");
const cuttingBoMReconciliationService_1 = require("../services/cuttingBoMReconciliationService");
const siteAttendanceAccess_1 = require("../utils/siteAttendanceAccess");
const helpers_1 = require("../utils/helpers");
const shopFloorReporting_1 = require("../utils/shopFloorReporting");
const operatorPinVerificationService_1 = require("../services/operatorPinVerificationService");
const similarClientNameService_1 = require("../services/similarClientNameService");
const boardProductClassifier_2 = require("../services/boardProductClassifier");
const clientBoardBalanceService_1 = require("../services/clientBoardBalanceService");
const repositories_3 = require("../models/repositories");
const shopFloorDeviceAuthService_1 = require("../services/shopFloorDeviceAuthService");
const authService_1 = require("../services/authService");
const db_1 = require("../models/db");
const router = (0, express_1.Router)();
// Department names to search for operators (case-insensitive match)
const OPERATOR_DEPARTMENT_NAMES = ['Operations', 'Production', 'Shop Floor', 'Manufacturing', 'Factory'];
const MANUFACTURING_AREAS = ['Table Saw Area', 'Edge Banding Area', 'Panel Rack Area'];
const SHOP_FLOOR_FEATURE_KEYS = [
    'start-finish', 'add-stock', 'receipts', 'deliveries', 'attendance', 'maintenance', 'payroll', 'table-saw', 'edge-banding', 'panel-rack', 'force-close-overdue',
];
const OLD_WORK_ORDER_AGE_MS = 48 * 60 * 60 * 1000; // 48 hours
function parseWorkOrderDateMs(value) {
    if (!value)
        return 0;
    const raw = String(value).trim();
    if (!raw)
        return 0;
    const iso = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
    const parsed = Date.parse(iso);
    return Number.isFinite(parsed) ? parsed : 0;
}
/**
 * Returns true when an unfinished manufacturing/work order is overdue OR older than 48 hours.
 */
function isOverdueOrOldWorkOrder(wo, nowMs = Date.now()) {
    if (!wo)
        return false;
    const state = String(wo.state || '').toLowerCase();
    if (state === 'done' || state === 'cancel')
        return false;
    if (Boolean(wo.isOverdue))
        return true;
    const ts = parseWorkOrderDateMs(wo.dateStart || wo.createDate || wo.createdAt || wo.datePlannedStart);
    if (ts > 0 && nowMs - ts >= OLD_WORK_ORDER_AGE_MS) {
        return true;
    }
    return false;
}
/**
 * Extracts and sorts (oldest first) all overdue/old unfinished MOs that must be closed
 * when the 'force-close-overdue' switch is enabled.
 */
function getForceCloseOverdueOrders(workOrders, nowMs = Date.now()) {
    return (workOrders || [])
        .filter((wo) => isOverdueOrOldWorkOrder(wo, nowMs))
        .sort((a, b) => {
        const aTs = parseWorkOrderDateMs(a.dateStart || a.createDate || a.createdAt || a.datePlannedStart) || Number.MAX_SAFE_INTEGER;
        const bTs = parseWorkOrderDateMs(b.dateStart || b.createDate || b.createdAt || b.datePlannedStart) || Number.MAX_SAFE_INTEGER;
        if (aTs !== bTs)
            return aTs - bTs;
        return String(a.name || '').localeCompare(String(b.name || ''));
    });
}
const purchaseApprovalEmailCooldown = new Map();
const PURCHASE_APPROVAL_EMAIL_COOLDOWN_MS = 30 * 60 * 1000;
exports.manuallyPausedMoIds = new Set();
exports.inFlightWorkOrderSyncs = new Map();
exports.IN_FLIGHT_SYNC_TIMEOUT_MS = 120 * 1000;
function getActiveWorkOrderSync(moId) {
    const sync = exports.inFlightWorkOrderSyncs.get(moId);
    if (!sync)
        return null;
    if (Date.now() - sync.startedAt > exports.IN_FLIGHT_SYNC_TIMEOUT_MS) {
        exports.inFlightWorkOrderSyncs.delete(moId);
        return null;
    }
    return sync;
}
async function sendPurchaseApprovalRequest(input) {
    const pendingOrders = input.procurement.purchaseOrders.filter((po) => ['draft', 'sent', 'to approve'].includes(po.state));
    if (!pendingOrders.length)
        return { sent: false, throttled: false };
    const cooldownKey = pendingOrders.map((po) => po.id).sort((a, b) => a - b).join(',');
    const lastSentAt = purchaseApprovalEmailCooldown.get(cooldownKey) || 0;
    if (Date.now() - lastSentAt < PURCHASE_APPROVAL_EMAIL_COOLDOWN_MS) {
        return { sent: false, throttled: true };
    }
    const users = await (0, repositories_1.getApprovedAuthUsers)();
    const resolvedRecipients = users
        .filter((user) => user.active && ['dbadmin', 'charles'].some((name) => user.email.toLowerCase().includes(name)))
        .map((user) => user.email.trim().toLowerCase());
    const recipients = [...new Set([
            ...resolvedRecipients,
            env_1.env.AUTH_LOCAL_ADMIN_EMAIL.toLowerCase().includes('dbadmin') ? env_1.env.AUTH_LOCAL_ADMIN_EMAIL.trim().toLowerCase() : '',
            'dbadmin@urbanvibeinteriordesign.co.ke',
            'charles@urbanvibeinteriordesign.co.ke',
        ].filter(Boolean))];
    const poRows = pendingOrders.map((po) => `<li><strong>${escapeHtml(po.name)}</strong> — ${escapeHtml(po.state)}${po.supplier ? ` — ${escapeHtml(po.supplier)}` : ''}</li>`).join('');
    const boardRows = input.procurement.unavailableBoards.map((board) => `<li>${escapeHtml(board.name)} — required ${board.required}, available ${board.available}</li>`).join('');
    const appUrl = env_1.env.APP_BASE_URL.replace(/\/+$/, '');
    await (0, mailTransport_1.sendMailWithConfig)(input.settings.mail, {
        to: recipients.join(', '),
        subject: `Purchase approval required for ${input.procurement.moName}`,
        text: [
            `${input.operatorName} attempted to start ${input.procurement.moName}, but its required boards are waiting on an unapproved purchase order.`,
            `Sales order: ${input.procurement.origin || 'Not available'}`,
            `Purchase orders: ${pendingOrders.map((po) => `${po.name} (${po.state})`).join(', ')}`,
            `Open Purchase Orders: ${appUrl}/purchase-orders`,
        ].join('\n'),
        html: `<p><strong>${escapeHtml(input.operatorName)}</strong> (${escapeHtml(input.operatorEmail)}) attempted to start <strong>${escapeHtml(input.procurement.moName)}</strong>, but required boards are waiting on purchase approval.</p>
      <p>Sales order: <strong>${escapeHtml(input.procurement.origin || 'Not available')}</strong></p>
      <h3>Purchase orders requiring approval</h3><ul>${poRows}</ul>
      <h3>Required boards</h3><ul>${boardRows}</ul>
      <p><a href="${escapeHtml(`${appUrl}/purchase-orders`)}">Open Purchase Orders</a></p>`,
    });
    purchaseApprovalEmailCooldown.set(cooldownKey, Date.now());
    await (0, logService_1.logEvent)('info', 'Purchase approval email sent from Shop Floor start attempt', {
        moId: input.procurement.moId,
        moName: input.procurement.moName,
        purchaseOrders: pendingOrders.map((po) => ({ id: po.id, name: po.name, state: po.state })),
        recipients,
        operatorEmail: input.operatorEmail,
    });
    return { sent: true, throttled: false };
}
function canManageShopFloor(req) {
    return Boolean(req.authUser && (req.authUser.role === 'admin' || req.authUser.apps?.includes('shop-floor-admin')));
}
function canUseSiteAttendance(req) {
    if (canManageShopFloor(req))
        return true;
    const clientIp = req.ip || req.socket.remoteAddress || '';
    const normalized = (0, siteAttendanceAccess_1.normalizeIpAddress)(clientIp);
    if (['127.0.0.1', '::1', 'localhost'].includes(normalized))
        return true;
    const xForwardedFor = req.headers['x-forwarded-for'] || '';
    const allIps = [clientIp, ...xForwardedFor.split(',')].map((s) => s.trim()).filter(Boolean);
    for (const ip of allIps) {
        if ((0, siteAttendanceAccess_1.isAllowedAttendanceIp)(ip, env_1.env.ATTENDANCE_ALLOWED_IPS))
            return true;
    }
    return false;
}
function getViewedUserEmail(req) {
    return String(req.viewingAsUser?.email || req.authUser?.email || '').trim();
}
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character] || character));
}
function normalizeManufacturingArea(areaName) {
    const normalized = String(areaName || '').trim().toLowerCase();
    if (!normalized)
        return null;
    if (normalized === 'area-table-saw' ||
        normalized.includes('table saw') ||
        normalized.includes('table-saw') ||
        normalized.includes('saw') ||
        normalized.includes('cutting') ||
        normalized.includes('cut')) {
        return 'Table Saw Area';
    }
    if (normalized === 'area-edge-banding' ||
        normalized.includes('edge banding') ||
        normalized.includes('edge-banding') ||
        normalized.includes('edgeband') ||
        normalized.includes('edging')) {
        return 'Edge Banding Area';
    }
    if (normalized === 'area-panel-rack' ||
        normalized.includes('panel rack') ||
        normalized.includes('panel-rack') ||
        normalized.includes('panel area') ||
        normalized.includes('panel') ||
        normalized.includes('rack') ||
        normalized.includes('optimis')) {
        return 'Panel Rack Area';
    }
    return MANUFACTURING_AREAS.find((area) => area.toLowerCase() === normalized) || null;
}
function detectArea(productName) {
    const n = productName.toLowerCase();
    if (n.includes('edge banding') || n.includes('edgeband') || n.includes('edging'))
        return 'Edge Banding Area';
    if (n.startsWith('cutting') ||
        n.includes('cut ') ||
        n.includes('cutting ') ||
        n.includes('table saw') ||
        n.includes('saw') ||
        (0, boardProductClassifier_1.isBoardProductName)(productName)) {
        return 'Table Saw Area';
    }
    if (n.includes('optimised') || n.includes('optimized') || n.includes('panel') || n.includes('rack')) {
        return 'Panel Rack Area';
    }
    return 'Table Saw Area';
}
function isBoardComponentName(productName) {
    return (0, boardProductClassifier_1.isBoardProductName)(productName);
}
function isBitcherOnyangoUser(user) {
    if (!user)
        return false;
    const name = String(user.displayName || '').toLowerCase().trim();
    const email = String(user.email || '').toLowerCase().trim();
    return name.includes('bitcher') || email.includes('bitcher');
}
function isTintInteriorVendor(partner) {
    if (!partner)
        return false;
    let name = '';
    if (Array.isArray(partner) && partner.length > 1) {
        name = String(partner[1] || '');
    }
    else if (typeof partner === 'object' && partner !== null) {
        name = String(partner.name || partner.display_name || '');
    }
    else if (typeof partner === 'string') {
        name = partner;
    }
    const clean = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    return clean.includes('tintinterior') || (clean.includes('tint') && clean.includes('interior'));
}
function isBitcherOnyangoRestrictedFromReceipt(user, receipt) {
    if (!user || !receipt)
        return false;
    return isBitcherOnyangoUser(user) && isTintInteriorVendor(receipt.partner_id);
}
function toEAT(utcStr) {
    if (!utcStr)
        return null;
    try {
        const iso = utcStr.includes('T') ? utcStr : utcStr.replace(' ', 'T');
        const parsedDate = new Date(iso.endsWith('Z') ? iso : iso + 'Z');
        if (isNaN(parsedDate.getTime()))
            return utcStr;
        const timezone = env_1.env.APP_TIMEZONE || 'Africa/Nairobi';
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: timezone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            hourCycle: 'h23',
        }).formatToParts(parsedDate);
        const value = (type) => parts.find((part) => part.type === type)?.value || '00';
        return `${value('year')}-${value('month')}-${value('day')} ${value('hour')}:${value('minute')}`;
    }
    catch {
        return utcStr;
    }
}
function getOverdueDaysFromDateOrder(dateOrder) {
    if (!dateOrder)
        return 0;
    const timezone = env_1.env.APP_TIMEZONE || 'Africa/Nairobi';
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    });
    const todayParts = formatter.formatToParts(new Date());
    const today = `${todayParts.find((part) => part.type === 'year')?.value || '0000'}-${todayParts.find((part) => part.type === 'month')?.value || '01'}-${todayParts.find((part) => part.type === 'day')?.value || '01'}`;
    const confirmed = toEAT(dateOrder)?.slice(0, 10) || dateOrder.slice(0, 10);
    const confirmedDate = new Date(`${confirmed}T00:00:00Z`);
    const todayDate = new Date(`${today}T00:00:00Z`);
    if (Number.isNaN(confirmedDate.getTime()) || Number.isNaN(todayDate.getTime())) {
        return 0;
    }
    return Math.max(0, Math.floor((todayDate.getTime() - confirmedDate.getTime()) / (1000 * 60 * 60 * 24)));
}
class MemoryCache {
    cache = new Map();
    inFlight = new Map();
    get(key) {
        const entry = this.cache.get(key);
        if (!entry)
            return null;
        if (Date.now() > entry.expiresAt) {
            this.cache.delete(key);
            return null;
        }
        return entry.value;
    }
    set(key, value, ttlMs, freshTtlMs) {
        const now = Date.now();
        this.cache.set(key, {
            value,
            freshUntil: now + (typeof freshTtlMs === 'number' ? freshTtlMs : ttlMs),
            expiresAt: now + ttlMs,
        });
    }
    delete(key) {
        this.cache.delete(key);
        void (0, repositories_1.deleteShopFloorSharedCache)(key).catch(() => { });
    }
    keys() {
        return this.cache.keys();
    }
    getEntry(key) {
        return this.cache.get(key) || null;
    }
    clearPrefix(prefix) {
        for (const key of this.cache.keys()) {
            if (key.startsWith(prefix)) {
                this.cache.delete(key);
            }
        }
        if (prefix === 'shop-floor-dashboard:') {
            const sharedMo = this.cache.get('shop-floor:shared-work-orders:v1');
            if (sharedMo) {
                sharedMo.freshUntil = 0; // Trigger background revalidation while continuing to serve current snapshot
            }
        }
    }
    clear() {
        this.cache.clear();
    }
    /**
     * Stale-While-Revalidate:
     * Returns cached value immediately if present.
     * If stale (or missing), runs fetcher in background or awaits it.
     */
    async getOrFetchSWR(key, freshTtlMs, maxTtlMs, fetcher) {
        const now = Date.now();
        const entry = this.cache.get(key);
        if (entry && now <= entry.expiresAt) {
            // If stale, trigger background revalidation (deduplicated)
            if (now > entry.freshUntil && !this.inFlight.has(key)) {
                const bgPromise = fetcher()
                    .then((fresh) => {
                    this.set(key, fresh, maxTtlMs, freshTtlMs);
                    return fresh;
                })
                    .catch((err) => {
                    console.warn(`[shopFloorCache] Background refresh failed for ${key}:`, err?.message || err);
                    return entry.value;
                })
                    .finally(() => {
                    this.inFlight.delete(key);
                });
                this.inFlight.set(key, bgPromise);
            }
            return entry.value;
        }
        // Not cached or fully expired. Check if another request is already fetching this key.
        if (this.inFlight.has(key)) {
            return this.inFlight.get(key);
        }
        const promise = fetcher()
            .then((fresh) => {
            this.set(key, fresh, maxTtlMs, freshTtlMs);
            return fresh;
        })
            .finally(() => {
            this.inFlight.delete(key);
        });
        this.inFlight.set(key, promise);
        return promise;
    }
    isStale(key) {
        const entry = this.cache.get(key);
        return !entry || Date.now() > entry.freshUntil;
    }
    isInFlight(key) {
        return this.inFlight.has(key);
    }
    /**
     * Multi-tier Stale-While-Revalidate:
     * 1. Check in-memory RAM cache (instant < 1ms)
     * 2. Check MySQL persistent shared cache (instant < 10ms)
     * 3. SWR background revalidation updates both RAM and MySQL
     * 4. Cold miss fetches fresh and persists to both RAM and MySQL
     */
    async getOrFetchTieredSWR(key, freshTtlMs, maxTtlMs, fetcher) {
        const now = Date.now();
        const entry = this.cache.get(key);
        if (entry && now <= entry.expiresAt) {
            if (now > entry.freshUntil && !this.inFlight.has(key)) {
                const bgPromise = fetcher()
                    .then(async (fresh) => {
                    this.set(key, fresh, maxTtlMs, freshTtlMs);
                    try {
                        await (0, repositories_1.saveShopFloorSharedCache)(key, fresh);
                    }
                    catch (err) {
                        console.warn(`[shopFloorCache] MySQL save failed for ${key}:`, err);
                    }
                    return fresh;
                })
                    .catch((err) => {
                    console.warn(`[shopFloorCache] Background refresh failed for ${key}:`, err?.message || err);
                    return entry.value;
                })
                    .finally(() => {
                    this.inFlight.delete(key);
                });
                this.inFlight.set(key, bgPromise);
            }
            return entry.value;
        }
        // Check MySQL persistent shared cache if not in RAM
        try {
            const dbEntry = await (0, repositories_1.getShopFloorSharedCache)(key);
            if (dbEntry && dbEntry.data) {
                this.set(key, dbEntry.data, maxTtlMs, freshTtlMs);
                const ageMs = Math.max(0, now - new Date(dbEntry.syncedAt).getTime());
                if (ageMs > freshTtlMs && !this.inFlight.has(key)) {
                    const bgPromise = fetcher()
                        .then(async (fresh) => {
                        this.set(key, fresh, maxTtlMs, freshTtlMs);
                        try {
                            await (0, repositories_1.saveShopFloorSharedCache)(key, fresh);
                        }
                        catch (err) {
                            console.warn(`[shopFloorCache] MySQL save failed for ${key}:`, err);
                        }
                        return fresh;
                    })
                        .catch((err) => {
                        console.warn(`[shopFloorCache] Background refresh failed for ${key}:`, err?.message || err);
                        return dbEntry.data;
                    })
                        .finally(() => {
                        this.inFlight.delete(key);
                    });
                    this.inFlight.set(key, bgPromise);
                }
                return dbEntry.data;
            }
        }
        catch (err) {
            console.warn(`[shopFloorCache] MySQL read failed for ${key}:`, err);
        }
        if (this.inFlight.has(key)) {
            return this.inFlight.get(key);
        }
        const promise = fetcher()
            .then(async (fresh) => {
            this.set(key, fresh, maxTtlMs, freshTtlMs);
            try {
                await (0, repositories_1.saveShopFloorSharedCache)(key, fresh);
            }
            catch (err) {
                console.warn(`[shopFloorCache] MySQL save failed for ${key}:`, err);
            }
            return fresh;
        })
            .finally(() => {
            this.inFlight.delete(key);
        });
        this.inFlight.set(key, promise);
        return promise;
    }
}
exports.shopFloorCache = new MemoryCache();
async function optimisticallyUpdateSharedWorkOrderState(moId, newState, operatorName, operatorEmail) {
    if (!Number.isFinite(moId) || moId <= 0)
        return;
    if (newState === 'paused') {
        exports.manuallyPausedMoIds.add(moId);
    }
    else {
        exports.manuallyPausedMoIds.delete(moId);
    }
    const mutateOrder = (wo) => {
        if (wo && wo.id === moId) {
            wo.state = newState;
            if (operatorName && (!wo.assignedTo || wo.assignedTo === 'Unassigned')) {
                wo.assignedTo = operatorName;
            }
            if (newState === 'progress' && !wo.dateStarted) {
                wo.dateStarted = new Date().toISOString();
            }
            if (newState === 'done') {
                wo.produced = wo.qty || 1;
                wo.progress = 100;
                wo.dateFinished = new Date().toISOString();
            }
            return true;
        }
        return false;
    };
    const sortOrders = (orders) => {
        orders.sort((a, b) => {
            if (a.state === 'progress' && b.state !== 'progress')
                return -1;
            if (a.state !== 'progress' && b.state === 'progress')
                return 1;
            if (a.state === 'paused' && b.state !== 'paused')
                return -1;
            if (a.state !== 'paused' && b.state === 'paused')
                return 1;
            if (a.stockStatus === 'ready' && b.stockStatus !== 'ready')
                return -1;
            if (a.stockStatus !== 'ready' && b.stockStatus === 'ready')
                return 1;
            return 0;
        });
    };
    // 1. Mutate in RAM shared work orders
    const ramSharedMo = exports.shopFloorCache.get('shop-floor:shared-work-orders:v1');
    if (ramSharedMo?.workOrders) {
        let touched = false;
        for (const wo of ramSharedMo.workOrders) {
            if (mutateOrder(wo))
                touched = true;
        }
        if (touched) {
            sortOrders(ramSharedMo.workOrders);
        }
    }
    // 2. Mutate in all active RAM operator dashboard snapshots
    for (const key of exports.shopFloorCache.keys()) {
        if (key.startsWith('shop-floor-dashboard:')) {
            const dash = exports.shopFloorCache.get(key);
            if (dash?.workOrders) {
                let touched = false;
                for (const wo of dash.workOrders) {
                    if (mutateOrder(wo))
                        touched = true;
                }
                if (touched) {
                    sortOrders(dash.workOrders);
                }
            }
        }
    }
    // 3. Mutate persistent shared cache in MySQL
    try {
        const dbSharedEntry = await (0, repositories_1.getShopFloorSharedCache)('shop-floor:shared-work-orders:v1');
        if (dbSharedEntry?.data?.workOrders) {
            let touched = false;
            for (const wo of dbSharedEntry.data.workOrders) {
                if (mutateOrder(wo))
                    touched = true;
            }
            if (touched) {
                sortOrders(dbSharedEntry.data.workOrders);
                await (0, repositories_1.saveShopFloorSharedCache)('shop-floor:shared-work-orders:v1', dbSharedEntry.data);
            }
        }
    }
    catch (err) {
        console.warn('[optimisticallyUpdateSharedWorkOrderState] MySQL shared cache update failed:', err);
    }
    // 4. Mutate persistent operator dashboard snapshot in MySQL
    if (operatorEmail) {
        try {
            const normEmail = operatorEmail.trim().toLowerCase();
            const userSnap = await (0, repositories_1.getShopFloorDashboardSnapshot)(normEmail);
            if (userSnap?.data?.workOrders) {
                let touched = false;
                for (const wo of userSnap.data.workOrders) {
                    if (mutateOrder(wo))
                        touched = true;
                }
                if (touched) {
                    sortOrders(userSnap.data.workOrders);
                    await (0, repositories_1.saveShopFloorDashboardSnapshot)(normEmail, userSnap.data);
                }
            }
        }
        catch (err) {
            console.warn('[optimisticallyUpdateSharedWorkOrderState] MySQL user snapshot update failed:', err);
        }
    }
}
const optimisticBoardIntakes = [];
function activeOptimisticBoardIntakes() {
    const now = Date.now();
    for (let index = optimisticBoardIntakes.length - 1; index >= 0; index -= 1)
        if (optimisticBoardIntakes[index].expiresAt <= now)
            optimisticBoardIntakes.splice(index, 1);
    return optimisticBoardIntakes;
}
function applyOptimisticBoardIntakes(partnerId, requirements) {
    const remainingByProduct = new Map();
    activeOptimisticBoardIntakes().filter((entry) => entry.partnerId === partnerId).forEach((entry) => remainingByProduct.set(entry.productId, (remainingByProduct.get(entry.productId) || 0) + entry.quantity));
    return requirements.map((requirement) => {
        const remaining = remainingByProduct.get(requirement.productId) || 0;
        const applied = Math.min(remaining, requirement.qtyMissing);
        remainingByProduct.set(requirement.productId, remaining - applied);
        return { ...requirement, qtyReserved: requirement.qtyReserved + applied, qtyMissing: requirement.qtyMissing - applied };
    }).filter((requirement) => requirement.qtyMissing > 0);
}
function applyOptimisticStockAlerts(alerts) {
    const pending = activeOptimisticBoardIntakes().map((entry) => ({ ...entry, remaining: entry.quantity }));
    return alerts.map((alert) => {
        let qtyNeeded = alert.qtyNeeded;
        for (const entry of pending) {
            const sameClient = String(alert.client || '').trim().toLowerCase() === entry.customerName.trim().toLowerCase();
            const alertProduct = String(alert.component || '').toLowerCase();
            const intakeProduct = entry.productName.toLowerCase();
            if (!sameClient || (!alertProduct.includes(intakeProduct) && !intakeProduct.includes(alertProduct)) || entry.remaining <= 0)
                continue;
            const applied = Math.min(entry.remaining, qtyNeeded);
            qtyNeeded -= applied;
            entry.remaining -= applied;
        }
        return { ...alert, qtyNeeded };
    }).filter((alert) => alert.qtyNeeded > 0);
}
function reconcileBoardRegistrationWithStockAlerts(summary, stockAlerts) {
    if (!summary)
        return null;
    const undoneAlerts = (stockAlerts || []).filter((a) => !a.isSyncing);
    const undoneCount = undoneAlerts.length;
    const undoneBoards = undoneAlerts.reduce((sum, a) => sum + (a.qtyNeeded || 0), 0);
    if (undoneCount === 0 && undoneBoards === 0) {
        return summary;
    }
    // Stock alerts indicate active undone board intake jobs
    const missingMoves = Math.max(summary.missingMoves ?? summary.missingBoards, undoneCount);
    const missingBoards = missingMoves;
    const missingBoardSheets = Math.max(summary.missingBoardSheets || 0, undoneBoards);
    const baseExpectedMoves = Math.max(summary.expectedMoves || summary.expectedBoards || 0, 0);
    const expectedMoves = Math.max(baseExpectedMoves, missingMoves);
    const expectedBoards = expectedMoves;
    const registeredMoves = Math.max(0, expectedMoves - missingMoves);
    const registeredBoards = registeredMoves;
    const baseExpectedSheets = Math.max(summary.expectedBoardSheets || 0, summary.registeredBoardSheets || 0);
    const expectedBoardSheets = Math.max(baseExpectedSheets, missingBoardSheets);
    const registeredBoardSheets = Math.max(0, expectedBoardSheets - missingBoardSheets);
    const coveragePercent = expectedMoves > 0
        ? Math.min(99, Math.max(0, Math.round((registeredBoards / expectedMoves) * 100)))
        : 0;
    const baseDetails = summary.details ? summary.details.split(' | Active pending gate stock alerts')[0] : '';
    const details = baseDetails
        ? `${baseDetails} | Active pending gate stock alerts: ${undoneCount} ${undoneCount === 1 ? 'item' : 'items'} (${undoneBoards} boards)`
        : `Active pending gate stock alerts: ${undoneCount} ${undoneCount === 1 ? 'item' : 'items'} (${undoneBoards} boards)`;
    return {
        ...summary,
        expectedBoards,
        registeredBoards,
        missingBoards,
        expectedMoves,
        registeredMoves,
        missingMoves,
        missingBoardSheets,
        expectedBoardSheets,
        registeredBoardSheets,
        coveragePercent,
        details,
    };
}
async function withMaxPageWait(promise, maxWaitMs, fallback) {
    let timer;
    const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), maxWaitMs);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}
function emptyOperatorDashboardShell(userEmail) {
    const sharedMo = exports.shopFloorCache.get('shop-floor:shared-work-orders:v1');
    return {
        employee: {
            id: 0,
            name: (0, userIdentityService_1.emailDisplayName)(userEmail) || 'Operator',
            jobTitle: 'Operator',
            department: null,
            workEmail: userEmail,
            mobilePhone: null,
            manager: null,
            photoUrl: null,
        },
        attendance: null,
        workOrders: sharedMo?.workOrders || [],
        payslips: [],
        salaryAdvances: [],
        stockAlerts: sharedMo?.rawStockAlerts ? applyOptimisticStockAlerts(sharedMo.rawStockAlerts) : [],
        lateCount: 0,
        incidents: [],
        assignedItems: [],
        failedCheckouts: [],
        performanceRate: null,
        areaPerformanceRates: sharedMo?.areaPerformanceRates || [],
        manufacturingTimingSummary: null,
        manufacturingTimelineData: null,
        boardRegistrationSummary: null,
        teamPenalties: null,
        isLimitedDashboard: false,
        machines: [],
        error: null,
        reservedBoardsCount: sharedMo?.reservedBoardsCount || 0,
    };
}
/**
 * Instantly constructs the Operator Dashboard directly from local MySQL tables & shared cache (<10ms).
 * Operators immediately see all 55 active work orders, all pending stock alerts, and machine incidents
 * upon login without waiting on Odoo XML-RPC.
 */
async function buildInstantMysqlOperatorDashboard(userEmail) {
    const normalizedEmail = (userEmail || '').trim().toLowerCase();
    const [sharedMoEntry, pendingProcesses, sharedIncidentsEntry, userSnapshot, receiptsEntry, deliveriesEntry, operatorsListEntry, userProfile] = await Promise.all([
        (0, repositories_1.getShopFloorSharedCache)('shop-floor:shared-work-orders:v1').catch(() => null),
        (0, repositories_1.getPendingShopFloorProcesses)({ status: 'pending' }).catch(() => []),
        (0, repositories_1.getShopFloorSharedCache)('shop-floor:shared-incidents:v1').catch(() => null),
        (0, repositories_1.getShopFloorDashboardSnapshot)(normalizedEmail).catch(() => null),
        (0, repositories_1.getShopFloorSharedCache)('shop-floor:receipts:1').catch(() => null),
        (0, repositories_1.getShopFloorSharedCache)('shop-floor:deliveries:1').catch(() => null),
        (0, repositories_1.getShopFloorSharedCache)('shop-floor:operators-list:v2').catch(() => null),
        (0, repositories_1.getAppUserProfile)(normalizedEmail).catch(() => null),
    ]);
    const sharedMo = sharedMoEntry?.data;
    const workOrders = (sharedMo?.workOrders || []).map((wo) => {
        if (wo.state === 'done' || wo.state === 'cancel') {
            exports.manuallyPausedMoIds.delete(wo.id);
            return wo;
        }
        if (exports.manuallyPausedMoIds.has(wo.id)) {
            return { ...wo, state: 'paused' };
        }
        return wo;
    });
    // Build stock alerts from MySQL shop_floor_pending_processes and merge with any shared MO rawStockAlerts
    const pendingAlerts = pendingProcesses.map((p) => ({
        moName: p.mo_name,
        product: p.product_name,
        component: p.product_name,
        qtyNeeded: p.qty_missing,
        totalNeeded: p.qty_needed,
        qtyReserved: p.qty_reserved,
        client: p.partner_name,
        moId: p.mo_id,
        confirmedAt: null,
        overdueDays: 0,
        partnerId: p.partner_id || null,
        productId: p.product_id || null,
        isSyncing: false,
        isMoClosed: Boolean(p.is_mo_closed),
    }));
    const stockAlerts = pendingAlerts.filter((alert) => alert.qtyNeeded > 0);
    const incidents = (sharedIncidentsEntry?.data || []).map((r) => {
        let machineName = r.name || 'Unknown Machine';
        if (machineName.startsWith('Breakdown: ')) {
            machineName = machineName.replace('Breakdown: ', '');
        }
        const isResolved = r.stage_id ? (r.stage_id[1] === 'Repaired' || r.stage_id[1] === 'Scrap') : false;
        return {
            id: String(r.id),
            machineName,
            description: r.description || null,
            reportedBy: r.employee_id ? r.employee_id[1] : null,
            reportedAt: r.request_date || '',
            status: isResolved ? 'resolved' : 'open',
            resolvedAt: r.close_date || null,
        };
    });
    const cachedOp = Array.isArray(operatorsListEntry?.data)
        ? operatorsListEntry.data.find((o) => {
            const em = o.workEmail || o.email;
            return em && String(em).trim().toLowerCase() === normalizedEmail;
        })
        : null;
    const resolvedName = cachedOp?.name || userProfile?.displayName || (0, userIdentityService_1.emailDisplayName)(normalizedEmail) || 'Operator';
    const resolvedPhoto = userProfile?.photoUrl || null;
    const employee = (userSnapshot?.data?.employee && userSnapshot.data.employee.id > 0)
        ? {
            ...userSnapshot.data.employee,
            name: (userSnapshot.data.employee.name && userSnapshot.data.employee.name !== normalizedEmail.split('@')[0])
                ? userSnapshot.data.employee.name
                : resolvedName,
            photoUrl: resolvedPhoto || userSnapshot.data.employee.photoUrl || null,
        }
        : {
            id: cachedOp?.id || 0,
            name: resolvedName,
            jobTitle: cachedOp?.jobTitle || 'Operator',
            department: cachedOp?.department || null,
            workEmail: normalizedEmail,
            mobilePhone: cachedOp?.phone || null,
            manager: cachedOp?.manager || null,
            photoUrl: resolvedPhoto,
        };
    const attendance = userSnapshot?.data?.attendance || null;
    const areaPerformanceRates = sharedMo?.areaPerformanceRates || [];
    const reservedBoardsCount = sharedMo?.reservedBoardsCount || 0;
    const openReceipts = Array.isArray(receiptsEntry?.data)
        ? receiptsEntry.data.filter((r) => r.state !== 'done' && r.state !== 'cancel').length
        : 0;
    const openDeliveries = Array.isArray(deliveriesEntry?.data)
        ? deliveriesEntry.data.filter((d) => d.state !== 'done' && d.state !== 'cancel').length
        : 0;
    const teamPenalties = userSnapshot?.data?.teamPenalties || {
        undoneReceipts: openReceipts,
        unmarkedDeliveries: openDeliveries,
    };
    return {
        employee,
        attendance,
        workOrders,
        payslips: userSnapshot?.data?.payslips || [],
        salaryAdvances: userSnapshot?.data?.salaryAdvances || [],
        stockAlerts,
        lateCount: userSnapshot?.data?.lateCount || 0,
        incidents,
        assignedItems: userSnapshot?.data?.assignedItems || [],
        failedCheckouts: userSnapshot?.data?.failedCheckouts || [],
        performanceRate: userSnapshot?.data?.performanceRate || null,
        areaPerformanceRates,
        manufacturingTimingSummary: userSnapshot?.data?.manufacturingTimingSummary || null,
        manufacturingTimelineData: userSnapshot?.data?.manufacturingTimelineData || null,
        boardRegistrationSummary: reconcileBoardRegistrationWithStockAlerts(userSnapshot?.data?.boardRegistrationSummary || null, stockAlerts),
        teamPenalties,
        isLimitedDashboard: (0, shopFloorReporting_1.isExcludedFromBoardLogs)({ name: employee?.name, email: normalizedEmail }),
        machines: userSnapshot?.data?.machines || [],
        error: null,
        reservedBoardsCount,
    };
}
const dailyManufacturingAnalytics = new Map();
function manufacturingReportDay() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: env_1.env.APP_TIMEZONE || 'Africa/Nairobi',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false,
    }).formatToParts(new Date());
    const value = (type) => parts.find((part) => part.type === type)?.value || '';
    const today = `${value('year')}-${value('month')}-${value('day')}`;
    if (Number(value('hour')) >= 18)
        return today;
    const previous = new Date(`${today}T00:00:00Z`);
    previous.setUTCDate(previous.getUTCDate() - 1);
    return previous.toISOString().slice(0, 10);
}
function isStockExemptEdgeBandingService(productName) {
    const normalized = String(productName || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return (normalized.includes('edge banding service') ||
        normalized.includes('edge band service') ||
        normalized.includes('edging banding service') ||
        normalized.includes('edging band service'));
}
function getDailyManufacturingAnalytics(key, loader) {
    const reportDay = manufacturingReportDay();
    const cached = dailyManufacturingAnalytics.get(key);
    if (cached?.reportDay === reportDay)
        return cached.value;
    const value = loader().catch((error) => {
        dailyManufacturingAnalytics.delete(key);
        throw error;
    });
    dailyManufacturingAnalytics.set(key, { reportDay, value });
    return value;
}
async function fetchSalaryAdvances(employeeName) {
    const salaryAdvances = [];
    try {
        const batches = await (0, repositories_2.getRecentMpesaStatementBatches)(20);
        const batchesTransactions = await Promise.all(batches.map(async (batch) => {
            try {
                return await (0, repositories_2.getMpesaTransactionsByBatchId)(batch.id);
            }
            catch {
                return [];
            }
        }));
        for (const txs of batchesTransactions) {
            const advances = (0, payrollBridgeService_1.buildPayrollAdvanceRecords)(txs).filter((a) => a.employee_name?.toLowerCase().includes(employeeName.toLowerCase()) ||
                employeeName.toLowerCase().includes(a.employee_name?.toLowerCase() || ''));
            for (const adv of advances) {
                salaryAdvances.push({
                    employeeName: adv.employee_name || '',
                    amount: typeof adv.amount === 'number' ? adv.amount : 0,
                    date: adv.transaction_date || '',
                    reference: adv.mpesa_receipt || '',
                });
            }
        }
    }
    catch {
        // Skip
    }
    return salaryAdvances;
}
/**
 * Fetches all active manufacturing work orders, stock allocations, and area performances directly from Odoo.
 */
async function fetchLiveSharedWorkOrders(client) {
    const [allOrdersRaw, performanceOrders] = await Promise.all([
        client.getAllActiveWorkOrders(100),
        client.getManufacturingPerformanceOrders(),
    ]);
    const allOrders = allOrdersRaw.filter((o) => o.name.startsWith('WH/MO/'));
    const originsToFetch = [...new Set([...allOrders, ...performanceOrders].flatMap((o) => [
            o.origin,
            (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(o.origin),
            o.name,
        ]).filter(Boolean))];
    const moIds = allOrders.map((o) => o.id);
    const [clientMap, saleOrderDateMap, allComponents, poStateMap, woDetails, activeBoardLogs, loadedBoardProcesses, bulkPoLines] = await Promise.all([
        client.getBulkSaleOrderClients(originsToFetch).catch(() => new Map()),
        client.getBulkSaleOrderConfirmationDates(originsToFetch).catch(() => new Map()),
        client.getBulkManufacturingOrderComponents(moIds).catch(() => []),
        client.getBulkRelatedPurchaseOrderStates(originsToFetch).catch(() => new Map()),
        client.getBulkWorkOrderDetails(moIds).catch(() => ({ stateMap: new Map(), areaMap: new Map() })),
        (0, repositories_1.getActiveBoardIntakeLogs)().catch(() => []),
        (0, repositories_1.getLoadedShopFloorPendingProcesses)().catch(() => []),
        client.getBulkRelatedPurchaseOrderLines(originsToFetch).catch(() => []),
    ]);
    const poLinesByOrigin = new Map();
    for (const line of bulkPoLines) {
        const keys = [];
        if (line.origin)
            keys.push(line.origin.trim().toUpperCase());
        const extracted = line.origin ? (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(line.origin) : null;
        if (extracted)
            keys.push(extracted.trim().toUpperCase());
        if (line.orderName)
            keys.push(line.orderName.trim().toUpperCase());
        for (const k of keys) {
            const list = poLinesByOrigin.get(k) || [];
            list.push(line);
            poLinesByOrigin.set(k, list);
        }
    }
    const workOrderStateMap = woDetails.stateMap;
    const workOrderAreaMap = woDetails.areaMap;
    const componentsByMoId = new Map();
    for (const comp of allComponents) {
        if (comp.raw_material_production_id) {
            const moId = comp.raw_material_production_id[0];
            if (!componentsByMoId.has(moId)) {
                componentsByMoId.set(moId, []);
            }
            componentsByMoId.get(moId).push(comp);
        }
    }
    const moIdsWithStockIssues = new Set();
    const localStockAlerts = [];
    const moStockStatus = new Map();
    let reservedBoardsCount = 0;
    for (const o of allOrders) {
        const manufacturedProductName = Array.isArray(o.product_id) ? o.product_id[1] : String(o.product_id || '');
        if (isStockExemptEdgeBandingService(manufacturedProductName)) {
            moStockStatus.set(o.id, 'ready');
            continue;
        }
        if (o.state !== 'cancel') {
            const components = componentsByMoId.get(o.id) || [];
            for (const comp of components) {
                if (comp.state === 'cancel')
                    continue;
                const componentName = Array.isArray(comp.product_id) ? comp.product_id[1] : '';
                if (isBoardComponentName(componentName)) {
                    reservedBoardsCount += (comp.quantity || 0);
                }
            }
        }
        if (o.state === 'done' || o.state === 'cancel') {
            moStockStatus.set(o.id, 'ready');
            continue;
        }
        const components = componentsByMoId.get(o.id) || [];
        const unavailable = components.filter((c) => {
            if (c.state === 'done' || c.state === 'cancel' || c.state === 'draft' || c.state === 'assigned') {
                return false;
            }
            const componentName = Array.isArray(c.product_id) ? c.product_id[1] : '';
            if (isBoardComponentName(componentName)) {
                const compPid = Array.isArray(c.product_id) ? c.product_id[0] : 0;
                const soOrigin = o.origin ? (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(o.origin) : null;
                const resolvedClient = (o.origin && clientMap.get(o.origin)) || (soOrigin && clientMap.get(soOrigin)) || clientMap.get(o.name) || null;
                const linesForMo = [
                    ...(o.origin ? poLinesByOrigin.get(o.origin.trim().toUpperCase()) || [] : []),
                    ...(soOrigin ? poLinesByOrigin.get(soOrigin.trim().toUpperCase()) || [] : []),
                    ...(poLinesByOrigin.get(o.name.trim().toUpperCase()) || []),
                ];
                const match = (0, boardLogStockMatcher_1.findMatchingBoardLog)({
                    moId: o.id,
                    moName: o.name,
                    origin: o.origin,
                    partnerName: resolvedClient,
                    productId: compPid,
                    productName: componentName,
                    activeLogs: activeBoardLogs,
                    loadedProcesses: loadedBoardProcesses,
                    poLines: linesForMo,
                });
                if (match.hasMatch) {
                    return false;
                }
            }
            if (['confirmed', 'waiting', 'partially_available'].includes(c.state)) {
                return true;
            }
            return !c.forecast_availability || c.forecast_availability === 'unavailable';
        });
        // If this is a cutting MO and multiple board components are marked unavailable, only alert on the single chosen board component
        let effectiveUnavailable = unavailable;
        if ((0, workOrderQuantityReconciliationService_1.isCuttingProductOrWorkOrder)(manufacturedProductName, o.name)) {
            const unavailableBoardMoves = unavailable.filter(c => isBoardComponentName(Array.isArray(c.product_id) ? c.product_id[1] : ''));
            if (unavailableBoardMoves.length > 1) {
                const nonBoardUnavailable = unavailable.filter(c => !isBoardComponentName(Array.isArray(c.product_id) ? c.product_id[1] : ''));
                const chosen = (0, cuttingBoMReconciliationService_1.selectBestBoardComponent)({
                    moProductName: manufacturedProductName,
                    moQty: o.product_qty,
                    boardMoves: unavailableBoardMoves,
                    sheetMaterials: [],
                });
                effectiveUnavailable = [...nonBoardUnavailable, chosen.chosenMove];
            }
        }
        if (effectiveUnavailable.length > 0) {
            const soOrigin = o.origin ? (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(o.origin) : null;
            const poState = (o.origin && poStateMap.get(o.origin)) ||
                (soOrigin && poStateMap.get(soOrigin)) ||
                poStateMap.get(o.name) ||
                null;
            const hasActivePo = Boolean(poState && poState !== 'cancel');
            if (!hasActivePo) {
                moStockStatus.set(o.id, 'no_stock');
                moIdsWithStockIssues.add(o.id);
                const confirmedAt = o.origin ? saleOrderDateMap.get(o.origin) || null : null;
                const overdueDays = getOverdueDaysFromDateOrder(confirmedAt);
                for (const comp of effectiveUnavailable) {
                    const componentName = Array.isArray(comp.product_id) ? comp.product_id[1] : '';
                    if (!isBoardComponentName(componentName)) {
                        continue;
                    }
                    const soOrigin = o.origin ? (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(o.origin) : null;
                    const resolvedClient = (o.origin && clientMap.get(o.origin)) || (soOrigin && clientMap.get(soOrigin)) || clientMap.get(o.name) || null;
                    localStockAlerts.push({
                        moName: o.name,
                        product: Array.isArray(o.product_id) ? o.product_id[1] : '',
                        component: componentName,
                        qtyNeeded: comp.product_uom_qty - (comp.quantity || 0),
                        client: resolvedClient,
                        moId: o.id,
                        confirmedAt,
                        overdueDays,
                    });
                }
            }
            else {
                moStockStatus.set(o.id, 'incoming');
            }
        }
        else {
            moStockStatus.set(o.id, 'ready');
        }
    }
    const confirmedQueueSchedule = (0, moOverdueService_1.getConfirmedMoQueueSchedule)(allOrders);
    const mappedWorkOrders = allOrders.map((o) => {
        const baseTiming = (0, moOverdueService_1.getMoOverdueState)({ createDate: o.create_date, plannedStart: o.date_start, clientDeadline: o.date_deadline, quantity: o.product_qty, productName: Array.isArray(o.product_id) ? o.product_id[1] : String(o.product_id || '') });
        const queueTiming = confirmedQueueSchedule.get(o.id);
        const rawWoState = workOrderStateMap.get(o.id);
        const activeSync = getActiveWorkOrderSync(o.id);
        const isManuallyPaused = exports.manuallyPausedMoIds.has(o.id);
        let effectiveState;
        if (activeSync) {
            // In-flight sync: enforce optimistic locked state so rapid refreshes do not revert to stale Odoo state
            effectiveState = activeSync.targetState;
            if (effectiveState === 'paused') {
                exports.manuallyPausedMoIds.add(o.id);
            }
            else if (effectiveState === 'done') {
                exports.manuallyPausedMoIds.delete(o.id);
            }
        }
        else if (o.state === 'done' || o.state === 'cancel' || o.state === 'to_close' || rawWoState === 'done') {
            effectiveState = o.state === 'cancel' ? 'cancel' : 'done';
            exports.manuallyPausedMoIds.delete(o.id);
        }
        else if (rawWoState === 'progress') {
            effectiveState = 'progress';
            exports.manuallyPausedMoIds.delete(o.id);
        }
        else if (rawWoState === 'paused' || rawWoState === 'pending') {
            effectiveState = 'paused';
            exports.manuallyPausedMoIds.add(o.id);
        }
        else if (isManuallyPaused) {
            effectiveState = 'paused';
        }
        else if (o.state === 'progress') {
            effectiveState = 'progress';
        }
        else {
            effectiveState = o.state || 'draft';
            exports.manuallyPausedMoIds.delete(o.id);
        }
        return {
            ...baseTiming,
            ...queueTiming,
            isOverdue: !baseTiming.createdToday && (baseTiming.overdueReason !== null || Boolean(queueTiming && new Date() > new Date(queueTiming.estimatedFinishAt))),
            id: o.id,
            name: o.name,
            product: Array.isArray(o.product_id) ? o.product_id[1] : String(o.product_id),
            qty: o.product_qty || 0,
            produced: o.qty_produced || 0,
            state: effectiveState,
            isSyncing: Boolean(activeSync),
            syncAction: activeSync ? activeSync.action : null,
            syncLocked: Boolean(activeSync),
            plannedStart: o.date_start || null,
            dateStarted: o.date_start || null,
            dateFinished: o.date_finished || null,
            dateDeadline: o.date_deadline || null,
            createdAt: o.create_date || null,
            progress: o.product_qty > 0 ? Math.round(((o.qty_produced || 0) / o.product_qty) * 100) : 0,
            origin: o.origin || null,
            client: (o.origin && clientMap.get(o.origin)) || (o.origin && clientMap.get((0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(o.origin) || '')) || clientMap.get(o.name) || null,
            assignedTo: Array.isArray(o.user_id) ? o.user_id[1] : null,
            area: normalizeManufacturingArea(workOrderAreaMap.get(o.id)) || detectArea(Array.isArray(o.product_id) ? o.product_id[1] : ''),
            hasStockIssue: moIdsWithStockIssues.has(o.id),
            stockStatus: moStockStatus.get(o.id) || 'ready',
        };
    }).sort((a, b) => {
        if (a.state === 'progress' && b.state !== 'progress')
            return -1;
        if (a.state !== 'progress' && b.state === 'progress')
            return 1;
        if (a.state === 'paused' && b.state !== 'paused')
            return -1;
        if (a.state !== 'paused' && b.state === 'paused')
            return 1;
        if (a.stockStatus === 'ready' && b.stockStatus !== 'ready')
            return -1;
        if (a.stockStatus !== 'ready' && b.stockStatus === 'ready')
            return 1;
        return 0;
    });
    const completedAreaStats = new Map();
    for (const o of performanceOrders) {
        const area = detectArea(Array.isArray(o.product_id) ? o.product_id[1] : '');
        if (!completedAreaStats.has(area)) {
            completedAreaStats.set(area, { totalOrders: 0, completedOrders: 0, onTimeOrders: 0, overdueQuickClose: 0, days: [] });
        }
        const stats = completedAreaStats.get(area);
        stats.totalOrders += 1;
        if (o.state !== 'done' || !o.origin || !o.date_finished) {
            continue;
        }
        const confirmedAt = saleOrderDateMap.get(o.origin) || null;
        if (!confirmedAt) {
            continue;
        }
        const soConfirmed = new Date(confirmedAt.includes('T') ? confirmedAt : confirmedAt.replace(' ', 'T') + 'Z');
        const startedAt = o.date_start ? new Date(o.date_start.includes('T') ? o.date_start : o.date_start.replace(' ', 'T') + 'Z') : null;
        const finishedAt = new Date(o.date_finished.includes('T') ? o.date_finished : o.date_finished.replace(' ', 'T') + 'Z');
        const minPerfDate = new Date('2026-08-05T00:00:00Z');
        if (soConfirmed.getTime() < minPerfDate.getTime()) {
            continue;
        }
        stats.completedOrders += 1;
        const daysToComplete = (finishedAt.getTime() - soConfirmed.getTime()) / (1000 * 60 * 60 * 24);
        const hoursToStart = startedAt ? (startedAt.getTime() - soConfirmed.getTime()) / (1000 * 60 * 60) : null;
        const minutesFromStartToFinish = startedAt ? (finishedAt.getTime() - startedAt.getTime()) / (1000 * 60) : null;
        const overdueQuickClose = hoursToStart !== null
            && minutesFromStartToFinish !== null
            && hoursToStart > 24
            && minutesFromStartToFinish >= 0
            && minutesFromStartToFinish <= 30;
        if (daysToComplete >= 0) {
            stats.days.push(daysToComplete);
        }
        if (daysToComplete >= 0 && daysToComplete <= 3 && !overdueQuickClose) {
            stats.onTimeOrders += 1;
        }
        if (overdueQuickClose) {
            stats.overdueQuickClose += 1;
        }
    }
    const areaPerformanceRates = Array.from(completedAreaStats.entries())
        .map(([area, stats]) => {
        const percentage = stats.completedOrders > 0
            ? Math.round((stats.onTimeOrders / stats.completedOrders) * 100)
            : 0;
        const avgDaysToComplete = stats.days.length > 0
            ? Math.round((stats.days.reduce((sum, value) => sum + value, 0) / stats.days.length) * 10) / 10
            : 0;
        const color = percentage >= 75 ? 'green' : percentage >= 50 ? 'orange' : 'red';
        return {
            area,
            percentage,
            color,
            totalOrders: stats.totalOrders,
            completedOrders: stats.completedOrders,
            onTimeOrders: stats.onTimeOrders,
            overdueQuickClose: stats.overdueQuickClose,
            avgDaysToComplete,
        };
    })
        .sort((a, b) => {
        const order = MANUFACTURING_AREAS;
        const aIndex = order.indexOf(a.area);
        const bIndex = order.indexOf(b.area);
        if (aIndex === -1 && bIndex === -1)
            return a.area.localeCompare(b.area);
        if (aIndex === -1)
            return 1;
        if (bIndex === -1)
            return -1;
        return aIndex - bIndex;
    });
    return {
        workOrders: mappedWorkOrders,
        rawStockAlerts: localStockAlerts,
        areaPerformanceRates,
        reservedBoardsCount,
    };
}
/**
 * Re-fetches live work orders from Odoo and synchronizes both RAM and MySQL shared cache,
 * ensuring all operator screens receive immediate updates without waiting on cron intervals.
 */
async function refreshSharedWorkOrders(client) {
    let odooClient = client;
    if (!odooClient) {
        const settings = await (0, repositories_1.getSettings)();
        odooClient = new odooClient_1.OdooClient(settings.odoo);
    }
    const fresh = await fetchLiveSharedWorkOrders(odooClient);
    exports.shopFloorCache.set('shop-floor:shared-work-orders:v1', fresh, 30 * 60 * 1000, 3 * 60 * 1000);
    try {
        await (0, repositories_1.saveShopFloorSharedCache)('shop-floor:shared-work-orders:v1', fresh);
    }
    catch (err) {
        console.warn('[shopFloorCache] Failed to save shared work orders to MySQL:', err);
    }
    exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
    try {
        await (0, repositories_1.deleteShopFloorDashboardSnapshot)();
    }
    catch (err) {
        console.warn('[shopFloorCache] Failed to delete dashboard snapshots from MySQL:', err);
    }
    return fresh;
}
/**
 * Fast Operator Profile Hydration (<500ms):
 * Fetches employee details, recent attendance, and payslips concurrently from Odoo.
 * Avoids the heavy 40s manufacturing timeline calculation so the operator sees attendance and payslips immediately.
 */
async function fetchFastOperatorProfile(client, userEmail) {
    const normalizedEmail = (userEmail || '').trim().toLowerCase();
    const userProfile = await (0, repositories_1.getAppUserProfile)(normalizedEmail).catch(() => null);
    const resolvedName = userProfile?.displayName || (0, userIdentityService_1.emailDisplayName)(normalizedEmail) || 'Operator';
    const resolvedPhoto = userProfile?.photoUrl || null;
    let employee = await client.findEmployeeForShopFloorEmail(userEmail).catch(() => null);
    if (!employee) {
        employee = await client.findEmployeeByUserEmail(userEmail).catch(() => null);
    }
    if (!employee) {
        employee = await client.findEmployeeByWorkEmail(userEmail).catch(() => null);
    }
    if (!employee) {
        return {
            employee: {
                id: 0,
                name: resolvedName,
                jobTitle: 'Operator',
                department: null,
                workEmail: userEmail,
                mobilePhone: null,
                manager: null,
                photoUrl: resolvedPhoto,
            },
            attendance: null,
            payslips: [],
        };
    }
    const [rawAttendance, rawPayslips] = await Promise.all([
        client.getTodayAttendance(employee.id).catch(() => null),
        client.getEmployeePayslips(employee.id, 6).catch(() => []),
    ]);
    let attendance = null;
    if (rawAttendance) {
        attendance = {
            checkedIn: rawAttendance.checkedIn,
            checkedOut: rawAttendance.checkedOut,
            todayRecord: rawAttendance.todayRecord ? {
                check_in: toEAT(rawAttendance.todayRecord.check_in) || rawAttendance.todayRecord.check_in,
                check_out: toEAT(rawAttendance.todayRecord.check_out) || rawAttendance.todayRecord.check_out,
            } : null,
            recentRecords: (rawAttendance.recentRecords || []).map((r) => ({
                check_in: toEAT(r.check_in) || r.check_in,
                check_out: toEAT(r.check_out) || r.check_out,
            })),
            isLate: false,
        };
        if (rawAttendance.todayRecord?.check_in) {
            const checkInTime = toEAT(rawAttendance.todayRecord.check_in);
            if (checkInTime) {
                const timePart = checkInTime.split(' ')[1] || checkInTime;
                const [hh, mm] = timePart.split(':').map(Number);
                if (hh > 8 || (hh === 8 && mm > 30)) {
                    attendance.isLate = true;
                }
            }
        }
    }
    const payslips = (rawPayslips || []).map((p) => ({
        id: p.id,
        name: p.name,
        dateFrom: p.date_from,
        dateTo: p.date_to,
        state: p.state || 'draft',
        structure: Array.isArray(p.struct_id) ? p.struct_id[1] : '',
    }));
    const employeeData = {
        id: employee.id,
        name: (employee.name && employee.name !== normalizedEmail.split('@')[0]) ? employee.name : resolvedName,
        jobTitle: employee.job_title || null,
        department: Array.isArray(employee.department_id) ? employee.department_id[1] : null,
        workEmail: employee.work_email || null,
        mobilePhone: employee.mobile_phone || null,
        manager: Array.isArray(employee.parent_id) ? employee.parent_id[1] : null,
        photoUrl: resolvedPhoto,
    };
    return {
        employee: employeeData,
        attendance,
        payslips,
    };
}
async function buildOperatorDashboard(client, userEmail, req, stockScope) {
    const result = {
        employee: null,
        attendance: null,
        workOrders: [],
        payslips: [],
        salaryAdvances: [],
        stockAlerts: [],
        lateCount: 0,
        incidents: [],
        assignedItems: [],
        failedCheckouts: [],
        performanceRate: null,
        areaPerformanceRates: [],
        manufacturingTimingSummary: null,
        manufacturingTimelineData: null,
        boardRegistrationSummary: null,
        teamPenalties: null,
        isLimitedDashboard: false,
        machines: [],
        error: null,
        reservedBoardsCount: 0,
    };
    try {
        // 1. Find employee — operators may not have res.users, search by work email directly
        let employee = await client.findEmployeeForShopFloorEmail(userEmail).catch(() => null);
        if (!employee) {
            employee = await client.findEmployeeByUserEmail(userEmail).catch(() => null);
        }
        if (!employee) {
            employee = await client.findEmployeeByWorkEmail(userEmail).catch(() => null);
        }
        const normalizedEmail = (userEmail || '').trim().toLowerCase();
        const userProfile = await (0, repositories_1.getAppUserProfile)(normalizedEmail).catch(() => null);
        const resolvedName = userProfile?.displayName || (0, userIdentityService_1.emailDisplayName)(normalizedEmail) || 'Shop Floor User';
        const resolvedPhoto = userProfile?.photoUrl || null;
        if (!employee) {
            result.employee = {
                id: 0,
                name: resolvedName,
                jobTitle: 'Operator',
                department: null,
                workEmail: userEmail || null,
                mobilePhone: null,
                manager: null,
                photoUrl: resolvedPhoto,
            };
            result.isLimitedDashboard = false;
        }
        else {
            result.employee = {
                id: employee.id,
                name: (employee.name && employee.name !== normalizedEmail.split('@')[0]) ? employee.name : resolvedName,
                jobTitle: employee.job_title || null,
                department: Array.isArray(employee.department_id) ? employee.department_id[1] : null,
                workEmail: employee.work_email || null,
                mobilePhone: employee.mobile_phone || null,
                manager: Array.isArray(employee.parent_id) ? employee.parent_id[1] : null,
                photoUrl: resolvedPhoto,
            };
        }
        const limitedDashboardEmail = 'janetamollo01@gmail.com';
        const dashboardEmail = String(userEmail || employee?.work_email || '').trim().toLowerCase();
        result.isLimitedDashboard = dashboardEmail === limitedDashboardEmail;
        const assignedItemEmails = Array.from(new Set([
            userEmail,
            employee?.work_email || '',
        ].map((email) => String(email || '').trim().toLowerCase()).filter(Boolean)));
        // Run remaining independent sections concurrently!
        const [attendanceRes, lateCountRes, workOrdersRes, incidentsRes, assignedItemsRes, payslipsRes, advancesRes, failedCheckoutsRes, performanceRateRes, manufacturingTimingRes, manufacturingTimelineRes, boardRegistrationRes, teamPenaltiesRes, machinesRes,] = await Promise.allSettled([
            // 1. Attendance
            employee ? client.getTodayAttendance(employee.id) : Promise.resolve(null),
            // 2. Late count this month
            employee ? client.getLateCountThisMonth(employee.id) : Promise.resolve(0),
            // 3. Work orders and stock alerts (Shared factory data: cached in RAM + MySQL!)
            (async () => {
                const sharedMoData = await exports.shopFloorCache.getOrFetchTieredSWR('shop-floor:shared-work-orders:v1', 3 * 60 * 1000, // 3 minutes fresh
                30 * 60 * 1000, // 30 minutes max stale
                () => fetchLiveSharedWorkOrders(client));
                return {
                    workOrders: sharedMoData.workOrders,
                    stockAlerts: applyOptimisticStockAlerts(sharedMoData.rawStockAlerts),
                    areaPerformanceRates: sharedMoData.areaPerformanceRates,
                    reservedBoardsCount: sharedMoData.reservedBoardsCount,
                };
            })(),
            // 4. Incidents (now from Odoo!)
            exports.shopFloorCache.getOrFetchTieredSWR('shop-floor:shared-incidents:v1', 3 * 60 * 1000, 30 * 60 * 1000, () => client.getMaintenanceRequests(20)),
            // 5. Assigned items (now from Odoo!)
            employee ? client.getEmployeeAssignedEquipment(employee.id) : Promise.resolve([]),
            // 6. Payslips
            employee ? client.getEmployeePayslips(employee.id, 6) : Promise.resolve([]),
            // 7. Salary Advances
            employee ? fetchSalaryAdvances(employee.name) : Promise.resolve([]),
            // 8. Failed Checkouts
            employee ? client.getFailedCheckouts(employee.id) : Promise.resolve([]),
            // 9. Work Center Performance
            // Version the cache key whenever the performance baseline changes so a
            // running process cannot serve a pre-baseline result.
            employee ? getDailyManufacturingAnalytics('performance-rate-2026-08-05-v2', () => client.getWorkCenterPerformance(employee.id, employee.name)) : Promise.resolve(null),
            // 10. Manufacturing timing summary
            employee ? getDailyManufacturingAnalytics('timing-summary-v2', () => client.getManufacturingTimingSummary(employee.id, employee.name)) : Promise.resolve(null),
            // 11. Manufacturing timeline data for charting
            employee ? getDailyManufacturingAnalytics('timeline-data-v2', () => client.getManufacturingTimelineData(employee.id, employee.name)) : Promise.resolve(null),
            // 12. Board registration summary from physical inventory
            exports.shopFloorCache.getOrFetchTieredSWR(`shop-floor:shared-board-reg:${JSON.stringify(stockScope || {})}`, 3 * 60 * 1000, 30 * 60 * 1000, () => client.getBoardRegistrationSummary(stockScope)),
            // 13. Team Penalties
            exports.shopFloorCache.getOrFetchTieredSWR(`shop-floor:shared-team-penalties:${JSON.stringify(stockScope || {})}`, 3 * 60 * 1000, 30 * 60 * 1000, () => client.getTeamPenalties(stockScope)),
            // 14. Equipment list for breakdown reporting (now from Odoo!)
            exports.shopFloorCache.getOrFetchTieredSWR('shop-floor:shared-machines:v1', 10 * 60 * 1000, 60 * 60 * 1000, () => client.getMaintenanceEquipment()),
        ]);
        // Handle Attendance Result
        if (attendanceRes.status === 'fulfilled' && attendanceRes.value) {
            const rawAttendance = attendanceRes.value;
            result.attendance = {
                checkedIn: rawAttendance.checkedIn,
                checkedOut: rawAttendance.checkedOut,
                todayRecord: rawAttendance.todayRecord ? {
                    check_in: toEAT(rawAttendance.todayRecord.check_in) || rawAttendance.todayRecord.check_in,
                    check_out: toEAT(rawAttendance.todayRecord.check_out) || rawAttendance.todayRecord.check_out,
                } : null,
                recentRecords: rawAttendance.recentRecords.map((r) => ({
                    check_in: toEAT(r.check_in) || r.check_in,
                    check_out: toEAT(r.check_out) || r.check_out,
                })),
                isLate: false,
            };
            if (rawAttendance.todayRecord?.check_in) {
                const checkInTime = toEAT(rawAttendance.todayRecord.check_in);
                if (checkInTime) {
                    const timePart = checkInTime.split(' ')[1] || checkInTime;
                    const [hh, mm] = timePart.split(':').map(Number);
                    if (hh > 8 || (hh === 8 && mm > 30)) {
                        result.attendance.isLate = true;
                    }
                }
            }
        }
        // Handle Late Count Result
        if (lateCountRes.status === 'fulfilled') {
            result.lateCount = lateCountRes.value;
        }
        // Handle Work Orders & Stock Alerts
        if (workOrdersRes.status === 'fulfilled' && workOrdersRes.value) {
            result.workOrders = workOrdersRes.value.workOrders;
            result.stockAlerts = workOrdersRes.value.stockAlerts;
            result.areaPerformanceRates = workOrdersRes.value.areaPerformanceRates || [];
            result.reservedBoardsCount = workOrdersRes.value.reservedBoardsCount || 0;
        }
        // Handle Incidents (mapped from Odoo maintenance requests)
        if (incidentsRes.status === 'fulfilled' && incidentsRes.value) {
            result.incidents = incidentsRes.value.map((r) => {
                let machineName = r.name || 'Unknown Machine';
                if (machineName.startsWith('Breakdown: ')) {
                    machineName = machineName.replace('Breakdown: ', '');
                }
                const isResolved = r.stage_id ? (r.stage_id[1] === 'Repaired' || r.stage_id[1] === 'Scrap') : false;
                return {
                    id: String(r.id),
                    machineName,
                    description: r.description || null,
                    reportedBy: r.employee_id ? r.employee_id[1] : null,
                    reportedAt: r.request_date || '',
                    status: isResolved ? 'resolved' : 'open',
                    resolvedAt: r.close_date || null,
                };
            });
        }
        // Handle Assigned Items (mapped from Odoo assigned maintenance equipments)
        if (assignedItemsRes.status === 'fulfilled' && assignedItemsRes.value) {
            result.assignedItems = assignedItemsRes.value.map((e) => ({
                id: String(e.id),
                itemName: e.name || '',
                assignedDate: e.assign_date || '',
                quantity: 1,
                notes: e.serial_no ? `Serial: ${e.serial_no}` : null,
            }));
        }
        // Handle Equipment/Machines List (from Odoo maintenance.equipment)
        if (machinesRes.status === 'fulfilled' && machinesRes.value) {
            result.machines = machinesRes.value;
        }
        // Handle Payslips
        if (payslipsRes.status === 'fulfilled' && payslipsRes.value) {
            result.payslips = payslipsRes.value.map((p) => ({
                id: p.id,
                name: p.name,
                dateFrom: p.date_from,
                dateTo: p.date_to,
                state: p.state || 'draft',
                structure: Array.isArray(p.struct_id) ? p.struct_id[1] : '',
            }));
        }
        // Handle Salary Advances
        if (advancesRes.status === 'fulfilled' && advancesRes.value) {
            result.salaryAdvances = advancesRes.value;
        }
        // Handle Failed Checkouts
        if (failedCheckoutsRes.status === 'fulfilled') {
            result.failedCheckouts = failedCheckoutsRes.value;
        }
        // Handle Performance Rate
        if (performanceRateRes.status === 'fulfilled') {
            result.performanceRate = performanceRateRes.value;
        }
        // Handle Manufacturing Timing Summary
        if (manufacturingTimingRes.status === 'fulfilled') {
            result.manufacturingTimingSummary = manufacturingTimingRes.value;
        }
        // Handle Manufacturing Timeline Data
        if (manufacturingTimelineRes.status === 'fulfilled' && manufacturingTimelineRes.value) {
            const timelineRecords = manufacturingTimelineRes.value.records.map((record) => ({
                ...record,
                area: normalizeManufacturingArea(record.area) || normalizeManufacturingArea(record.workCenter) || detectArea(record.product || ''),
            }));
            result.manufacturingTimelineData = {
                monthLabel: manufacturingTimelineRes.value.monthLabel,
                workCenters: manufacturingTimelineRes.value.workCenters,
                records: timelineRecords,
            };
            const origins = [...new Set(timelineRecords.map((record) => record.origin).filter(Boolean))];
            const saleOrderDateMap = await client.getBulkSaleOrderConfirmationDates(origins).catch(() => new Map());
            const statsByArea = new Map();
            for (const record of timelineRecords) {
                const area = normalizeManufacturingArea(record.area) || normalizeManufacturingArea(record.workCenter) || detectArea(record.product || '');
                if (!statsByArea.has(area)) {
                    statsByArea.set(area, { completedOrders: 0, onTimeOrders: 0, overdueQuickClose: 0, days: [] });
                }
                const stats = statsByArea.get(area);
                const confirmedAt = record.origin ? saleOrderDateMap.get(record.origin) || null : null;
                record.confirmedAt = confirmedAt ? (confirmedAt.includes('T') ? confirmedAt : confirmedAt.replace(' ', 'T') + 'Z') : null;
                if (!confirmedAt) {
                    continue;
                }
                const soConfirmed = new Date(confirmedAt.includes('T') ? confirmedAt : confirmedAt.replace(' ', 'T') + 'Z');
                const startedAt = new Date(record.startedAt);
                const finishedAt = new Date(record.finishedAt);
                if (Number.isNaN(soConfirmed.getTime()) || Number.isNaN(finishedAt.getTime())) {
                    continue;
                }
                const minPerfDate = new Date('2026-08-05T00:00:00Z');
                if (soConfirmed.getTime() < minPerfDate.getTime()) {
                    continue;
                }
                stats.completedOrders += 1;
                const daysToComplete = (finishedAt.getTime() - soConfirmed.getTime()) / (1000 * 60 * 60 * 24);
                const hoursToStart = (startedAt.getTime() - soConfirmed.getTime()) / (1000 * 60 * 60);
                const minutesFromStartToFinish = (finishedAt.getTime() - startedAt.getTime()) / (1000 * 60);
                const overdueQuickClose = hoursToStart > 24
                    && minutesFromStartToFinish >= 0
                    && minutesFromStartToFinish <= 30;
                if (daysToComplete >= 0) {
                    stats.days.push(daysToComplete);
                }
                if (daysToComplete >= 0 && daysToComplete <= 3 && !overdueQuickClose) {
                    stats.onTimeOrders += 1;
                }
                if (overdueQuickClose) {
                    stats.overdueQuickClose += 1;
                }
            }
            const areaOrder = MANUFACTURING_AREAS;
            result.areaPerformanceRates = Array.from(statsByArea.entries())
                .map(([area, stats]) => {
                const percentage = stats.completedOrders > 0
                    ? Math.round((stats.onTimeOrders / stats.completedOrders) * 100)
                    : 0;
                const avgDaysToComplete = stats.days.length > 0
                    ? Math.round((stats.days.reduce((sum, value) => sum + value, 0) / stats.days.length) * 10) / 10
                    : 0;
                const color = percentage >= 75 ? 'green' : percentage >= 50 ? 'orange' : 'red';
                return {
                    area,
                    percentage,
                    color,
                    totalOrders: stats.completedOrders,
                    completedOrders: stats.completedOrders,
                    onTimeOrders: stats.onTimeOrders,
                    overdueQuickClose: stats.overdueQuickClose,
                    avgDaysToComplete,
                };
            })
                .sort((a, b) => {
                const aIndex = areaOrder.indexOf(a.area);
                const bIndex = areaOrder.indexOf(b.area);
                if (aIndex === -1 && bIndex === -1)
                    return a.area.localeCompare(b.area);
                if (aIndex === -1)
                    return 1;
                if (bIndex === -1)
                    return -1;
                return aIndex - bIndex;
            });
        }
        // Handle board registration summary
        if (boardRegistrationRes.status === 'fulfilled') {
            result.boardRegistrationSummary = reconcileBoardRegistrationWithStockAlerts(boardRegistrationRes.value, result.stockAlerts);
        }
        // Handle Team Penalties
        if (teamPenaltiesRes && teamPenaltiesRes.status === 'fulfilled') {
            result.teamPenalties = teamPenaltiesRes.value;
        }
    }
    catch (err) {
        result.error = err instanceof Error ? err.message : 'Failed to load shop floor data.';
    }
    return result;
}
router.get('/shop-floor', async (req, res) => {
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    const viewedEmail = getViewedUserEmail(req);
    const normalizedEmail = viewedEmail.trim().toLowerCase();
    const cacheKey = `shop-floor-dashboard:v3:${normalizedEmail}`;
    const featureFlagsPromise = (0, repositories_1.getShopFloorFeatureFlags)();
    const isExplicitRefresh = req.query.refresh === 'true';
    if (isExplicitRefresh) {
        dailyManufacturingAnalytics.clear();
        const sharedMoEntry = exports.shopFloorCache.getEntry('shop-floor:shared-work-orders:v1');
        if (sharedMoEntry) {
            sharedMoEntry.freshUntil = 0;
        }
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        // Multi-tier cache for operator dashboard:
        // Tier 1: In-memory RAM cache
        let data = exports.shopFloorCache.get(cacheKey);
        // Tier 2: MySQL persistent snapshot if RAM misses (e.g. cold restart or Login As)
        if (!data) {
            try {
                const snapshot = await (0, repositories_1.getShopFloorDashboardSnapshot)(normalizedEmail);
                if (snapshot && snapshot.data && ((snapshot.data.workOrders && snapshot.data.workOrders.length > 0) || (snapshot.data.stockAlerts && snapshot.data.stockAlerts.length > 0))) {
                    data = snapshot.data;
                    // Set with 10s fresh TTL so SWR background revalidation triggers quickly to sync with live Odoo state
                    exports.shopFloorCache.set(cacheKey, data, 60 * 60 * 1000, 10 * 1000);
                }
            }
            catch (dbErr) {
                console.warn('[shopFloor] Failed to read snapshot from MySQL for', normalizedEmail, dbErr);
            }
        }
        // Tier 3: Instant MySQL assembly (<10ms)
        // When operators login, all pending tasks, work orders, and stock alerts are served IMMEDIATELY from MySQL DB!
        if (!data || !data.workOrders || data.workOrders.length === 0) {
            try {
                const instantData = await buildInstantMysqlOperatorDashboard(viewedEmail);
                if (instantData.workOrders.length > 0 || instantData.stockAlerts.length > 0) {
                    data = instantData;
                    exports.shopFloorCache.set(cacheKey, data, 60 * 60 * 1000, 10 * 1000);
                }
            }
            catch (mysqlErr) {
                console.warn('[shopFloor] Failed to build instant MySQL dashboard for', normalizedEmail, mysqlErr);
            }
        }
        // Fast Profile Hydration (<900ms) if attendance, payslips, or real employee are missing from MySQL snapshot
        const hasRecentAttendance = Boolean(data?.attendance?.recentRecords && data.attendance.recentRecords.length > 0);
        const hasPayslips = Boolean(data?.payslips && data.payslips.length > 0);
        const hasRealEmployee = Boolean(data?.employee && data.employee.id > 0);
        if (data && (!hasRecentAttendance || !hasPayslips || !hasRealEmployee)) {
            try {
                const client = new odooClient_1.OdooClient(settings.odoo);
                const fastProfile = await withMaxPageWait(fetchFastOperatorProfile(client, viewedEmail), 900, null);
                if (fastProfile && fastProfile.employee.id > 0) {
                    data.employee = fastProfile.employee;
                    if (fastProfile.attendance) {
                        data.attendance = fastProfile.attendance;
                    }
                    if (fastProfile.payslips && fastProfile.payslips.length > 0) {
                        data.payslips = fastProfile.payslips;
                    }
                    exports.shopFloorCache.set(cacheKey, data, 60 * 60 * 1000, 3 * 60 * 1000);
                    void (0, repositories_1.saveShopFloorDashboardSnapshot)(normalizedEmail, data).catch(() => null);
                }
            }
            catch (profileErr) {
                console.warn('[shopFloor] Fast profile hydration warning for', normalizedEmail, profileErr);
            }
        }
        // Revalidate full analytics in background if explicit refresh, stale, or attendance missing
        const needsBackgroundRefresh = isExplicitRefresh || exports.shopFloorCache.isStale(cacheKey) || !hasRecentAttendance;
        if (data && ((data.workOrders && data.workOrders.length > 0) || (data.stockAlerts && data.stockAlerts.length > 0))) {
            if (needsBackgroundRefresh && !exports.shopFloorCache.isInFlight(cacheKey)) {
                void (async () => {
                    try {
                        const client = new odooClient_1.OdooClient(settings.odoo);
                        const fresh = await buildOperatorDashboard(client, viewedEmail, req, settings.stock);
                        exports.shopFloorCache.set(cacheKey, fresh, 60 * 60 * 1000, 3 * 60 * 1000);
                        await (0, repositories_1.saveShopFloorDashboardSnapshot)(normalizedEmail, fresh);
                    }
                    catch (bgErr) {
                        console.warn('[shopFloor] Background dashboard refresh failed for', normalizedEmail, bgErr);
                    }
                })();
            }
        }
        else {
            // Tier 4: Cold fallback if MySQL has no data yet (first deploy before any sync)
            // Never block page render for more than 1200ms; return instant shell if Odoo takes longer
            const fetchPromise = exports.shopFloorCache.getOrFetchSWR(cacheKey, 3 * 60 * 1000, // 3 minutes fresh
            60 * 60 * 1000, // 60 minutes max stale
            async () => {
                const client = new odooClient_1.OdooClient(settings.odoo);
                const fresh = await buildOperatorDashboard(client, viewedEmail, req, settings.stock);
                void (0, repositories_1.saveShopFloorDashboardSnapshot)(normalizedEmail, fresh).catch((saveErr) => {
                    console.warn('[shopFloor] Failed to save snapshot to MySQL:', saveErr);
                });
                return fresh;
            });
            data = await withMaxPageWait(fetchPromise, 1200, emptyOperatorDashboardShell(viewedEmail));
        }
        // Ensure real-time app badge counts (receipts, deliveries, pending stock) are always populated
        if (data) {
            if (!data.teamPenalties || (data.teamPenalties.undoneReceipts === 0 && data.teamPenalties.unmarkedDeliveries === 0)) {
                try {
                    const [receiptsEntry, deliveriesEntry] = await Promise.all([
                        (0, repositories_1.getShopFloorSharedCache)('shop-floor:receipts:1').catch(() => null),
                        (0, repositories_1.getShopFloorSharedCache)('shop-floor:deliveries:1').catch(() => null),
                    ]);
                    const openReceipts = Array.isArray(receiptsEntry?.data)
                        ? receiptsEntry.data.filter((r) => r.state !== 'done' && r.state !== 'cancel').length
                        : 0;
                    const openDeliveries = Array.isArray(deliveriesEntry?.data)
                        ? deliveriesEntry.data.filter((d) => d.state !== 'done' && d.state !== 'cancel').length
                        : 0;
                    data.teamPenalties = {
                        undoneReceipts: openReceipts,
                        unmarkedDeliveries: openDeliveries,
                    };
                }
                catch (_e) { }
            }
            if (!data.workOrders || data.workOrders.length === 0) {
                try {
                    const sharedMo = await (0, repositories_1.getShopFloorSharedCache)('shop-floor:shared-work-orders:v1').catch(() => null);
                    if (sharedMo?.data?.workOrders?.length) {
                        data.workOrders = sharedMo.data.workOrders;
                    }
                }
                catch (_e) { }
            }
            try {
                const pendingProcesses = await (0, repositories_1.getPendingShopFloorProcesses)({ status: 'pending' }).catch(() => []);
                data.stockAlerts = pendingProcesses
                    .filter((p) => Number(p.qty_missing || 0) > 0)
                    .map((p) => ({
                    moName: p.mo_name,
                    product: p.product_name,
                    component: p.product_name,
                    qtyNeeded: p.qty_missing,
                    totalNeeded: p.qty_needed,
                    qtyReserved: p.qty_reserved,
                    client: p.partner_name,
                    moId: p.mo_id,
                    confirmedAt: null,
                    overdueDays: 0,
                    partnerId: p.partner_id || null,
                    productId: p.product_id || null,
                    isSyncing: false,
                    isMoClosed: Boolean(p.is_mo_closed),
                }));
            }
            catch (_e) { }
            if (data.boardRegistrationSummary) {
                data.boardRegistrationSummary = reconcileBoardRegistrationWithStockAlerts(data.boardRegistrationSummary, data.stockAlerts || []);
            }
        }
        const featureFlags = await featureFlagsPromise;
        res.render('shop-floor', {
            pageTitle: 'Shop Floor',
            appName: 'SHOP FLOOR',
            pwaManifest: '/public/shop-floor/manifest.webmanifest',
            pwaAppName: 'SHOP FLOOR',
            pwaThemeColor: '#714B67',
            pwaFavicon: '/public/icons/odoo-shop-floor-192.png',
            pwaIcon512: '/public/icons/odoo-shop-floor-512.png',
            pwaSkipRootSw: true,
            data,
            breakdownCatalog: machineBreakdownCatalog_1.MACHINE_BREAKDOWN_CATALOG,
            authUser: req.authUser,
            featureFlags,
            canManageFeatures: canManageShopFloor(req),
            csrfToken: req.csrfToken || null,
            attendanceSiteAllowed: canUseSiteAttendance(req),
            message: typeof req.query.message === 'string' ? req.query.message : null,
            error: typeof req.query.error === 'string' ? req.query.error : null,
        });
    }
    catch (err) {
        res.status(500).render('error', {
            pageTitle: 'Shop Floor Error',
            errorMessage: err instanceof Error ? err.message : 'Could not load shop floor.',
            details: [],
            csrfToken: req.csrfToken || null,
        });
    }
});
async function resolveShopFloorEmployeeRecord(email, client) {
    const norm = (email || '').trim().toLowerCase();
    if (!norm)
        return null;
    const cacheKey = `shop-floor-dashboard:v3:${norm}`;
    const cached = exports.shopFloorCache.get(cacheKey);
    if (cached?.employee?.id && cached.employee.id > 0) {
        return { id: cached.employee.id, name: cached.employee.name };
    }
    try {
        const snapshot = await (0, repositories_1.getShopFloorDashboardSnapshot)(norm);
        if (snapshot?.data?.employee?.id && snapshot.data.employee.id > 0) {
            return { id: snapshot.data.employee.id, name: snapshot.data.employee.name };
        }
    }
    catch (_e) { }
    // Check persistent MySQL shop_floor_operators table (<2ms)
    try {
        const dbOperators = await (0, repositories_1.getShopFloorOperatorsFromDb)();
        const match = dbOperators.find((o) => Boolean(o.workEmail && o.workEmail.toLowerCase() === norm));
        if (match && match.id > 0) {
            return { id: match.id, name: match.name };
        }
    }
    catch (_e) { }
    if (client) {
        const found = await client.findEmployeeForShopFloorEmail(email).catch(() => null);
        if (found && found.id > 0)
            return { id: found.id, name: found.name };
        const byUser = await client.findEmployeeByUserEmail(email).catch(() => null);
        if (byUser && byUser.id > 0)
            return { id: byUser.id, name: byUser.name };
        const byWork = await client.findEmployeeByWorkEmail(email).catch(() => null);
        if (byWork && byWork.id > 0)
            return { id: byWork.id, name: byWork.name };
    }
    return null;
}
async function resolveAttendanceEmployee(req, client) {
    const viewedEmail = getViewedUserEmail(req);
    return resolveShopFloorEmployeeRecord(viewedEmail || req.authUser.email, client);
}
router.post('/shop-floor/attendance/check-in', async (req, res) => {
    const wantsJson = req.xhr || req.headers.accept?.includes('application/json') || req.is('json');
    if (!req.authUser) {
        if (wantsJson) {
            res.status(401).json({ ok: false, error: 'Please sign in first.' });
            return;
        }
        res.redirect('/login');
        return;
    }
    if (!canUseSiteAttendance(req)) {
        const msg = 'Attendance check-in is available only while connected to the site network.';
        if (wantsJson) {
            res.status(403).json({ ok: false, error: msg });
            return;
        }
        res.redirect('/shop-floor?error=' + encodeURIComponent(msg));
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const employee = await resolveAttendanceEmployee(req, client);
        if (!employee) {
            const msg = 'No Odoo employee record is linked to this account.';
            if (wantsJson) {
                res.status(404).json({ ok: false, error: msg });
                return;
            }
            res.redirect('/shop-floor?error=' + encodeURIComponent(msg));
            return;
        }
        const result = await client.checkInAttendance(employee.id);
        const checkInTime = result.record?.check_in || new Date().toISOString().slice(0, 19).replace('T', ' ');
        // Instant SWR cache update so any reload or navigation immediately shows Checked In
        const viewedEmail = getViewedUserEmail(req).toLowerCase();
        const cacheKey = `shop-floor-dashboard:v3:${viewedEmail}`;
        const cached = exports.shopFloorCache.get(cacheKey);
        if (cached) {
            if (!cached.attendance) {
                cached.attendance = { checkedIn: true, checkedOut: false, todayRecord: { check_in: checkInTime, check_out: null }, recentRecords: [], isLate: false };
            }
            else {
                cached.attendance.checkedIn = true;
                cached.attendance.checkedOut = false;
                cached.attendance.todayRecord = { check_in: checkInTime, check_out: null };
            }
            exports.shopFloorCache.set(cacheKey, cached, 30 * 60 * 1000);
            (0, repositories_1.saveShopFloorDashboardSnapshot)(viewedEmail, cached).catch(() => { });
        }
        if (!wantsJson) {
            res.redirect('/shop-floor?message=' + encodeURIComponent('Checked in successfully.'));
            return;
        }
        res.json({ ok: true, action: result.created ? 'checked_in' : 'already_checked_in', checkIn: checkInTime });
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Could not check in to Odoo.';
        if (!wantsJson) {
            res.redirect('/shop-floor?error=' + encodeURIComponent(errMsg));
            return;
        }
        res.status(500).json({ ok: false, error: errMsg });
    }
});
router.post('/shop-floor/attendance/check-out', async (req, res) => {
    const wantsJson = req.xhr || req.headers.accept?.includes('application/json') || req.is('json');
    if (!req.authUser) {
        if (wantsJson) {
            res.status(401).json({ ok: false, error: 'Please sign in first.' });
            return;
        }
        res.redirect('/login');
        return;
    }
    if (!canUseSiteAttendance(req)) {
        const msg = 'Attendance check-out is available only while connected to the site network.';
        if (wantsJson) {
            res.status(403).json({ ok: false, error: msg });
            return;
        }
        res.redirect('/shop-floor?error=' + encodeURIComponent(msg));
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const employee = await resolveAttendanceEmployee(req, client);
        if (!employee) {
            const msg = 'No Odoo employee record is linked to this account.';
            if (wantsJson) {
                res.status(404).json({ ok: false, error: msg });
                return;
            }
            res.redirect('/shop-floor?error=' + encodeURIComponent(msg));
            return;
        }
        const result = await client.checkOutAttendance(employee.id);
        if (!result.updated) {
            const msg = 'No open Odoo attendance record was found.';
            if (wantsJson) {
                res.status(409).json({ ok: false, error: msg });
                return;
            }
            res.redirect('/shop-floor?error=' + encodeURIComponent(msg));
            return;
        }
        const checkOutTime = result.record?.check_out || new Date().toISOString().slice(0, 19).replace('T', ' ');
        // Instant SWR cache update so any reload or navigation immediately shows Checked Out
        const viewedEmail = getViewedUserEmail(req).toLowerCase();
        const cacheKey = `shop-floor-dashboard:v3:${viewedEmail}`;
        const cached = exports.shopFloorCache.get(cacheKey);
        if (cached) {
            if (cached.attendance) {
                cached.attendance.checkedIn = false;
                cached.attendance.checkedOut = true;
                if (cached.attendance.todayRecord) {
                    cached.attendance.todayRecord.check_out = checkOutTime;
                }
            }
            exports.shopFloorCache.set(cacheKey, cached, 30 * 60 * 1000);
            (0, repositories_1.saveShopFloorDashboardSnapshot)(viewedEmail, cached).catch(() => { });
        }
        if (!wantsJson) {
            res.redirect('/shop-floor?message=' + encodeURIComponent('Checked out successfully.'));
            return;
        }
        res.json({ ok: true, action: 'checked_out', checkIn: result.record?.check_in || null, checkOut: checkOutTime });
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Could not check out from Odoo.';
        if (!wantsJson) {
            res.redirect('/shop-floor?error=' + encodeURIComponent(errMsg));
            return;
        }
        res.status(500).json({ ok: false, error: errMsg });
    }
});
router.get('/shop-floor/stock-alerts/notifications', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ ok: false, alerts: [] });
        return;
    }
    try {
        const viewedEmail = getViewedUserEmail(req);
        const cacheKey = `shop-floor-dashboard:v3:${viewedEmail.toLowerCase()}`;
        const data = await exports.shopFloorCache.get(cacheKey);
        const alerts = !data || data.isLimitedDashboard
            ? []
            : data.stockAlerts.map((alert) => ({
                id: `${alert.moId}:${alert.component}`,
                moName: alert.moName,
                product: alert.product,
                component: alert.component,
                qtyNeeded: alert.qtyNeeded,
                client: alert.client,
                confirmedAt: alert.confirmedAt,
                overdueDays: alert.overdueDays,
                message: `${alert.component}: count first, then key in ${alert.qtyNeeded} incoming board(s).`,
            }));
        res.setHeader('Cache-Control', 'no-store');
        res.json({
            ok: true,
            count: alerts.length,
            alerts,
        });
    }
    catch (err) {
        res.status(500).json({
            ok: false,
            alerts: [],
            error: err instanceof Error ? err.message : 'Could not load stock alerts.',
        });
    }
});
router.get('/shop-floor/payslip/:id/download', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ error: 'Not authenticated' });
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const payslipId = parseInt(req.params.id, 10);
        if (isNaN(payslipId)) {
            res.status(400).send('Invalid payslip ID');
            return;
        }
        const [pdf, displayName] = await Promise.all([
            client.getPayslipPdf(payslipId),
            client.getPayslipName(payslipId),
        ]);
        if (!pdf) {
            res.status(404).send('Payslip PDF not found or not yet generated.');
            return;
        }
        const safeFilename = displayName.replace(/[<>:"/\\|?*]/g, '').trim() + '.pdf';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`);
        res.setHeader('Content-Length', pdf.data.length);
        res.send(pdf.data);
    }
    catch (err) {
        res.status(500).send(err instanceof Error ? err.message : 'Failed to download payslip.');
    }
});
/**
 * GET /shop-floor/api/attendance-status (and /shop-floor/api/operator-profile)
 * Fast JSON endpoint returning current operator profile, attendance records, and payslips.
 */
const handleOperatorProfileSync = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    try {
        const settings = await (0, repositories_1.getSettings)();
        const viewedEmail = getViewedUserEmail(req);
        const normalizedEmail = viewedEmail.trim().toLowerCase();
        const cacheKey = `shop-floor-dashboard:v3:${normalizedEmail}`;
        // Check local snapshot first
        const snapshot = await (0, repositories_1.getShopFloorDashboardSnapshot)(normalizedEmail).catch(() => null);
        const hasAttendance = Boolean(snapshot?.data?.attendance?.recentRecords && snapshot.data.attendance.recentRecords.length > 0);
        const hasPayslips = Boolean(snapshot?.data?.payslips && snapshot.data.payslips.length > 0);
        const hasEmployee = Boolean(snapshot?.data?.employee && snapshot.data.employee.id > 0);
        if (hasAttendance && hasPayslips && hasEmployee) {
            return res.json({
                success: true,
                attendance: snapshot.data.attendance,
                employee: snapshot.data.employee,
                payslips: snapshot.data.payslips,
            });
        }
        // Otherwise fetch fresh fast profile concurrently from Odoo (<500ms)
        const client = new odooClient_1.OdooClient(settings.odoo);
        const profile = await fetchFastOperatorProfile(client, viewedEmail);
        let baseData = snapshot?.data;
        if (!baseData) {
            baseData = await buildInstantMysqlOperatorDashboard(viewedEmail).catch(() => emptyOperatorDashboardShell(viewedEmail));
        }
        if (profile.employee.id > 0) {
            baseData.employee = profile.employee;
        }
        if (profile.attendance) {
            baseData.attendance = profile.attendance;
        }
        if (profile.payslips && profile.payslips.length > 0) {
            baseData.payslips = profile.payslips;
        }
        // Persist immediately to MySQL snapshot and RAM cache
        await (0, repositories_1.saveShopFloorDashboardSnapshot)(normalizedEmail, baseData).catch(() => null);
        exports.shopFloorCache.set(cacheKey, baseData, 60 * 60 * 1000, 3 * 60 * 1000);
        return res.json({
            success: true,
            attendance: baseData.attendance,
            employee: baseData.employee,
            payslips: baseData.payslips || [],
        });
    }
    catch (err) {
        return res.status(500).json({ success: false, error: err?.message || 'Failed to fetch attendance status' });
    }
};
router.get('/shop-floor/api/attendance-status', handleOperatorProfileSync);
router.get('/shop-floor/api/operator-profile', handleOperatorProfileSync);
/**
 * GET /shop-floor/api/app-badge-counts — Fast (<5ms) JSON endpoint returning real-time notification counts from MySQL.
 */
router.get('/shop-floor/api/app-badge-counts', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    try {
        const ramSharedMo = exports.shopFloorCache.get('shop-floor:shared-work-orders:v1');
        const [sharedMoEntry, pendingProcesses, sharedIncidentsEntry, receiptsEntry, deliveriesEntry] = await Promise.all([
            ramSharedMo?.workOrders?.length
                ? Promise.resolve({ data: ramSharedMo })
                : (0, repositories_1.getShopFloorSharedCache)('shop-floor:shared-work-orders:v1').catch(() => null),
            (0, repositories_1.getPendingShopFloorProcesses)({ status: 'pending' }).catch(() => []),
            (0, repositories_1.getShopFloorSharedCache)('shop-floor:shared-incidents:v1').catch(() => null),
            (0, repositories_1.getShopFloorSharedCache)('shop-floor:receipts:1').catch(() => null),
            (0, repositories_1.getShopFloorSharedCache)('shop-floor:deliveries:1').catch(() => null),
        ]);
        const workOrders = ramSharedMo?.workOrders || sharedMoEntry?.data?.workOrders || [];
        let openWorkOrders = workOrders.filter((o) => o.state !== 'done').length;
        // Fallback: if openWorkOrders is 0, check user's snapshot to prevent transient count drops
        let userSnapshotPromise = null;
        const getUserSnapshot = () => {
            if (!userSnapshotPromise && req.authUser?.email) {
                userSnapshotPromise = (0, repositories_1.getShopFloorDashboardSnapshot)(req.authUser.email).catch(() => null);
            }
            return userSnapshotPromise;
        };
        if (openWorkOrders === 0 && req.authUser?.email) {
            const snap = await getUserSnapshot();
            if (snap?.data?.workOrders?.length) {
                openWorkOrders = snap.data.workOrders.filter((o) => o.state !== 'done').length;
            }
        }
        // Calculate pending add-stock count with fallbacks to avoid transient count drops
        const pendingStockAlertsCount = pendingProcesses.filter((p) => Number(p.qty_missing || 0) > 0).length;
        let addStockCount = pendingStockAlertsCount;
        if (addStockCount === 0) {
            const rawAlerts = ramSharedMo?.rawStockAlerts || sharedMoEntry?.data?.rawStockAlerts;
            if (rawAlerts && Array.isArray(rawAlerts) && rawAlerts.length > 0) {
                addStockCount = rawAlerts.length;
            }
        }
        if (addStockCount === 0 && req.authUser?.email) {
            const snap = await getUserSnapshot();
            if (snap?.data?.stockAlerts && Array.isArray(snap.data.stockAlerts) && snap.data.stockAlerts.length > 0) {
                addStockCount = snap.data.stockAlerts.length;
            }
        }
        const openIncidents = (sharedIncidentsEntry?.data || []).filter((i) => {
            const isResolved = i.stage_id ? (i.stage_id[1] === 'Repaired' || i.stage_id[1] === 'Scrap') : false;
            return !isResolved && (i.status === 'open' || !i.status);
        }).length;
        const openReceipts = Array.isArray(receiptsEntry?.data)
            ? receiptsEntry.data.filter((r) => r.state !== 'done' && r.state !== 'cancel').length
            : 0;
        const openDeliveries = Array.isArray(deliveriesEntry?.data)
            ? deliveriesEntry.data.filter((d) => d.state !== 'done' && d.state !== 'cancel').length
            : 0;
        const areaAttention = (area) => workOrders.filter((o) => {
            if (o.area !== area || o.state === 'done')
                return false;
            return Boolean(o.isOverdue) || o.hasStockIssue || o.stockStatus === 'no_stock';
        }).length;
        // Trigger background revalidation if shared work orders cache is stale
        if (exports.shopFloorCache.isStale('shop-floor:shared-work-orders:v1') && !exports.shopFloorCache.isInFlight('shop-floor:shared-work-orders:v1')) {
            void refreshSharedWorkOrders().catch(() => null);
        }
        const workOrderStates = workOrders.map((o) => ({
            id: o.id,
            name: o.name,
            state: o.state,
            progress: o.progress,
            produced: o.produced,
            qty: o.qty,
            stockStatus: o.stockStatus,
        }));
        const viewedEmail = getViewedUserEmail(req).trim().toLowerCase();
        const userSnap = viewedEmail ? exports.shopFloorCache.get(`shop-floor-dashboard:v3:${viewedEmail}`) : null;
        const attendanceInfo = userSnap?.attendance ? {
            checkedIn: Boolean(userSnap.attendance.checkedIn),
            checkedOut: Boolean(userSnap.attendance.checkedOut),
            isLate: Boolean(userSnap.attendance.isLate),
        } : null;
        res.json({
            success: true,
            counts: {
                'start-finish': openWorkOrders,
                'add-stock': addStockCount,
                receipts: openReceipts,
                deliveries: openDeliveries,
                maintenance: openIncidents,
                'table-saw': areaAttention('Table Saw Area'),
                'edge-banding': areaAttention('Edge Banding Area'),
                'panel-rack': areaAttention('Panel Rack Area'),
            },
            workOrders: workOrderStates,
            attendance: attendanceInfo,
        });
    }
    catch (err) {
        res.status(500).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
});
function cleanOdooDepartment(emp) {
    if (Array.isArray(emp.department_id) && emp.department_id[1]) {
        const raw = String(emp.department_id[1]).trim();
        if (raw.includes('/')) {
            const leaf = raw.split('/').pop()?.trim();
            if (leaf)
                return leaf;
        }
        return raw;
    }
    if (typeof emp.department_id === 'string' && emp.department_id.trim()) {
        const raw = emp.department_id.trim();
        if (raw.includes('/')) {
            const leaf = raw.split('/').pop()?.trim();
            if (leaf)
                return leaf;
        }
        return raw;
    }
    const title = String(emp.job_title || '').trim().toLowerCase();
    const name = String(emp.name || '').trim().toLowerCase();
    if (title.includes('director') || title.includes('managing') || title.includes('executive') || name.includes('charles') || name.includes('raphael')) {
        return 'Management';
    }
    if (title.includes('information') || title.includes('system') || title.includes('tech') || title.includes('it') || name.includes('leoivard') || name.includes('dbadmin')) {
        return 'Information Technology';
    }
    if (title.includes('sales') || title.includes('optimizer') || name.includes('sharon') || name.includes('candy')) {
        return 'Sales';
    }
    return 'Operations';
}
function cleanOdooJobTitle(emp) {
    if (emp.job_title && typeof emp.job_title === 'string' && emp.job_title.trim()) {
        return emp.job_title.trim();
    }
    const name = String(emp.name || '').trim().toLowerCase();
    if (name.includes('charles'))
        return 'Managing Director';
    if (name.includes('raphael'))
        return 'Director';
    if (name.includes('leoivard'))
        return 'Information Systems';
    if (name.includes('janet'))
        return 'Operations Assistant';
    if (name.includes('joel'))
        return 'Junior Operator';
    if (name.includes('thomas'))
        return 'Assistant Jr Operator';
    if (name.includes('okoth') || name.includes('michael'))
        return 'Helper';
    if (name.includes('akulo') || name.includes('bitcher'))
        return 'Senior Operator';
    return 'Operator';
}
/**
 * GET /shop-floor/operators — Admin view: list all operators from Odoo with true names and accurate departments.
 */
router.get('/shop-floor/operators', async (req, res) => {
    const isAdmin = req.authUser?.role === 'admin';
    const isShopFloorAdmin = req.authUser?.apps?.includes('shop-floor-admin');
    if (!req.authUser || (!isAdmin && !isShopFloorAdmin)) {
        res.status(403).redirect('/dashboard');
        return;
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    try {
        const isRefresh = req.query.refresh === 'true';
        // 1. Read persistent operators directly from MySQL table `shop_floor_operators` (and 30s RAM cache)
        let allOperators = (await (0, repositories_1.getShopFloorOperatorsFromDb)());
        // 2. Trigger fresh background sync if explicit refresh or if DB is empty, without blocking rendering
        if (isRefresh || allOperators.length === 0) {
            void (0, shopFloorOperatorAccessSyncService_1.syncShopFloorOperatorsData)(true).catch((err) => {
                console.warn('[shopFloor/operators] Background operators sync failed:', err?.message || err);
            });
        }
        // 3. Fallback if table was empty on cold start before background sync finished
        if (allOperators.length === 0) {
            const persistentCache = await (0, repositories_1.getShopFloorSharedCache)('shop-floor:operators-list:v2').catch(() => null);
            if (persistentCache?.data?.allOperators && Array.isArray(persistentCache.data.allOperators)) {
                allOperators = persistentCache.data.allOperators;
            }
        }
        // Clean / filter inactive, excluded, or corrupted entries
        allOperators = allOperators.filter((op) => {
            if (!op || !op.id || !op.name)
                return false;
            if ((0, shopFloorReporting_1.isExcludedFromOperators)({ name: op.name, workEmail: op.workEmail }))
                return false;
            const n = op.name.trim();
            const prefix = String(op.workEmail || '').split('@')[0].trim().toLowerCase();
            if (n.toLowerCase() === prefix)
                return false;
            if (op.workEmail && op.workEmail.toLowerCase().includes('onyangoakulo22'))
                return false;
            return true;
        });
        const departments = [...new Set(allOperators.map((op) => op.department).filter((d) => Boolean(d)))];
        // Non-blocking background warmup of weekly PDF snapshot so download is instant (<50ms)
        void (0, weeklyShopFloorReportService_1.getOrBuildWeeklyShopFloorReportPdf)().catch(() => { });
        const trustedDevices = await (0, shopFloorDeviceAuthService_1.listShopFloorTrustedDevices)(50).catch(() => []);
        const csrfToken = req.csrfToken || '';
        res.render('shop-floor-operators', {
            pageTitle: 'Shop Floor Operators',
            appName: env_1.env.APP_NAME,
            operators: allOperators,
            departments,
            total: allOperators.length,
            checkedInCount: allOperators.filter((o) => o && o.checkedIn).length,
            trustedDevices,
            authUser: req.authUser,
            csrfToken,
            message: typeof req.query.message === 'string' ? req.query.message : null,
            error: typeof req.query.error === 'string' ? req.query.error : null,
        });
    }
    catch (err) {
        console.error('[shopFloor/operators] Error loading operators:', err);
        res.status(500).render('error', {
            pageTitle: 'Error',
            appName: env_1.env.APP_NAME,
            errorMessage: err instanceof Error ? err.message : 'Could not load operators.',
            details: [],
            csrfToken: req.csrfToken || '',
        });
    }
});
/**
 * Build welcome email HTML for an operator.
 */
function buildOperatorWelcomeEmail(op, appUrl) {
    const firstName = op.name.split(' ')[0];
    const loginUrl = `${appUrl}/login`;
    const subject = `${firstName}, set up your Urban Vibe Shop Floor account`;
    const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: 'Segoe UI', Arial, sans-serif; background: #f4f4f8; padding: 2rem; margin: 0;">
  <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.08);">
    
    <!-- Header -->
    <div style="background: linear-gradient(135deg, #1e3a5f 0%, #2563eb 100%); padding: 2rem 2rem 1.5rem; text-align: center;">
      <h1 style="color: #ffffff; margin: 0; font-size: 1.5rem; font-weight: 700;">Urban Vibe Interior Design</h1>
      <p style="color: rgba(255,255,255,0.85); margin: 0.5rem 0 0; font-size: 0.95rem;">Shop Floor Portal</p>
    </div>
    
    <!-- Body -->
    <div style="padding: 2rem;">
      <h2 style="color: #1e3a5f; margin: 0 0 1rem; font-size: 1.2rem;">Welcome, ${firstName}! 👋</h2>
      
      <p style="color: #374151; line-height: 1.6; margin: 0 0 1.5rem;">
        Your Shop Floor account has been set up. You can now:
      </p>
      
      <ul style="color: #374151; line-height: 1.8; margin: 0 0 1.5rem; padding-left: 1.2rem;">
        <li>📋 View your work orders and progress</li>
        <li>🕐 Check your attendance status</li>
        <li>💰 Download your payslips</li>
        <li>💸 See any salary advances</li>
      </ul>
      
      <p style="color: #374151; line-height: 1.6; margin: 0 0 1.5rem;">
        <strong>Your login email:</strong> ${op.workEmail}<br>
        Use this email to sign in — you'll receive a one-time code.
      </p>
      
      <!-- Button -->
      <div style="text-align: center; margin: 2rem 0;">
        <a href="${loginUrl}" style="display: inline-block; padding: 0.85rem 2.5rem; background: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 1rem;">
          Go to Shop Floor Portal →
        </a>
      </div>
      
      <p style="color: #6b7280; font-size: 0.85rem; line-height: 1.5; margin: 0;">
        If the button doesn't work, copy and paste this link into your browser:<br>
        <a href="${loginUrl}" style="color: #2563eb; word-break: break-all;">${loginUrl}</a>
      </p>
    </div>
    
    <!-- Footer -->
    <div style="background: #f9fafb; padding: 1.2rem 2rem; text-align: center; border-top: 1px solid #e5e7eb;">
      <p style="color: #9ca3af; font-size: 0.78rem; margin: 0;">
        Urban Vibe Interior Design LTD · Shop Floor Portal<br>
        This is an automated message. Please do not reply directly.
      </p>
    </div>
  </div>
</body>
</html>`.trim();
    return { subject, html };
}
/**
 * POST /shop-floor/operators/send-invite
/**
 * POST /shop-floor/operators/send-invite
 * Sends welcome emails to selected operators with login instructions.
 */
router.post('/shop-floor/operators/send-invite', async (req, res) => {
    const isAdmin = req.authUser?.role === 'admin';
    const isShopFloorAdmin = req.authUser?.apps?.includes('shop-floor-admin');
    if (!req.authUser || (!isAdmin && !isShopFloorAdmin)) {
        res.status(403).json({ ok: false, error: 'Access denied.' });
        return;
    }
    const ids = Array.isArray(req.body.ids) ? req.body.ids : (req.body.ids ? [String(req.body.ids)] : []);
    if (ids.length === 0) {
        res.redirect('/shop-floor/operators?error=' + encodeURIComponent('Select at least one operator.'));
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        // Fetch operator details
        const operatorIds = ids.map(Number).filter((n) => !isNaN(n));
        const allOperators = [];
        const targetCompanyId = await client.getTargetCompanyIdValue();
        const emps = await client.searchReadRecords('hr.employee', {
            domain: [
                ['id', 'in', operatorIds],
                ['company_id', '=', targetCompanyId],
                ['active', '=', true],
            ],
            fields: ['id', 'name', 'work_email'],
        }).catch(() => []);
        for (const emp of emps) {
            if (emp.work_email) {
                allOperators.push({ id: emp.id, name: emp.name, workEmail: emp.work_email });
            }
        }
        const appUrl = env_1.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 3001}`;
        let sent = 0;
        const errors = [];
        for (const op of allOperators) {
            if (!op.workEmail) {
                errors.push(`${op.name}: no work email`);
                continue;
            }
            try {
                const { subject, html } = buildOperatorWelcomeEmail({ name: op.name, workEmail: op.workEmail }, appUrl);
                await (0, mailTransport_1.sendMailWithConfig)(settings.mail, {
                    to: op.workEmail,
                    subject,
                    html,
                });
                sent++;
            }
            catch (err) {
                errors.push(`${op.name}: ${err instanceof Error ? err.message : 'send failed'}`);
            }
        }
        const msg = `Sent ${sent} welcome email(s)${errors.length ? '. Errors: ' + errors.join('; ') : ''}`;
        res.redirect(`/shop-floor/operators?message=${encodeURIComponent(msg)}`);
    }
    catch (err) {
        res.redirect(`/shop-floor/operators?error=${encodeURIComponent(err instanceof Error ? err.message : 'Failed to send invites.')}`);
    }
});
/**
 * POST /shop-floor/operators/sync-access — Sync operators to Access Control approved users.
 */
router.post('/shop-floor/operators/sync-access', async (req, res) => {
    const isAdmin = req.authUser?.role === 'admin';
    const isShopFloorAdmin = req.authUser?.apps?.includes('shop-floor-admin');
    if (!req.authUser || (!isAdmin && !isShopFloorAdmin)) {
        res.status(403).redirect('/dashboard');
        return;
    }
    try {
        const result = await (0, shopFloorOperatorAccessSyncService_1.syncShopFloorOperatorAccess)();
        exports.shopFloorCache.delete('shop-floor:operators-list:v1');
        exports.shopFloorCache.delete('shop-floor:operators-list:v2');
        await Promise.allSettled([
            (0, repositories_1.deleteShopFloorSharedCache)('shop-floor:operators-list:v1'),
            (0, repositories_1.deleteShopFloorSharedCache)('shop-floor:operators-list:v2'),
        ]);
        res.redirect(`/shop-floor/operators?message=${encodeURIComponent(`Synced ${result.operators} operator(s): ${result.added} added and ${result.updated} updated with Shop Floor access.`)}`);
    }
    catch (err) {
        res.redirect(`/shop-floor/operators?error=${encodeURIComponent(err instanceof Error ? err.message : 'Failed to sync operators.')}`);
    }
});
const avatarUploadDir = path_1.default.join(paths_1.storageDirectoryPath, 'avatars');
const avatarStorage = multer_1.default.diskStorage({
    destination: (_req, _file, cb) => {
        try {
            if (!fs_1.default.existsSync(avatarUploadDir)) {
                fs_1.default.mkdirSync(avatarUploadDir, { recursive: true });
            }
            cb(null, avatarUploadDir);
        }
        catch (err) {
            cb(err instanceof Error ? err : new Error(String(err)), avatarUploadDir);
        }
    },
    filename: (req, file, cb) => {
        const rawEmail = String(req.body.email || 'operator').trim().toLowerCase();
        const cleanEmail = rawEmail.replace(/[^a-z0-9]/g, '_');
        const ext = path_1.default.extname(file.originalname).toLowerCase() || '.jpg';
        cb(null, `avatar_${cleanEmail}_${Date.now()}${ext}`);
    },
});
const avatarUpload = (0, multer_1.default)({
    storage: avatarStorage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
        const ext = path_1.default.extname(file.originalname).toLowerCase();
        const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
        if (allowed.includes(ext)) {
            cb(null, true);
        }
        else {
            cb(new Error('Please upload an image file (JPG, PNG, WEBP, or GIF).'));
        }
    },
});
/**
 * POST /shop-floor/operators/photo — Upload or remove operator profile photo.
 */
router.post('/shop-floor/operators/photo', (req, res, next) => {
    avatarUpload.single('photo')(req, res, (err) => {
        if (err) {
            const msg = err instanceof multer_1.default.MulterError && err.code === 'LIMIT_FILE_SIZE'
                ? 'Photo must be under 5MB.'
                : (err.message || 'Error uploading photo.');
            if (req.xhr || req.headers.accept?.includes('application/json')) {
                return res.status(400).json({ ok: false, error: msg });
            }
            return res.redirect(`/shop-floor/operators?error=${encodeURIComponent(msg)}`);
        }
        next();
    });
}, async (req, res) => {
    const isAdmin = req.authUser?.role === 'admin';
    const isShopFloorAdmin = Boolean(req.authUser?.apps?.includes('shop-floor-admin'));
    if (!req.authUser || (!isAdmin && !isShopFloorAdmin)) {
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(403).json({ ok: false, error: 'Unauthorized to update operator photos' });
        }
        return res.status(403).redirect('/dashboard');
    }
    const email = String(req.body.email || '').trim().toLowerCase();
    const opId = Number(req.body.opId || 0);
    if (!email && !opId) {
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(400).json({ ok: false, error: 'Operator email or ID is required' });
        }
        return res.redirect('/shop-floor/operators?error=Operator+identifier+is+required');
    }
    try {
        const isRemove = req.body.action === 'remove';
        let photoUrl = null;
        if (!isRemove && req.file) {
            photoUrl = `/avatars/${req.file.filename}`;
        }
        if (email) {
            await (0, repositories_1.updateUserPhoto)(email, photoUrl);
        }
        if (opId) {
            await (0, repositories_1.updateShopFloorOperatorPhoto)(opId, photoUrl);
        }
        (0, repositories_1.invalidateShopFloorOperatorsRamCache)();
        // Invalidate caches
        exports.shopFloorCache.delete('shop-floor:operators-list:v1');
        exports.shopFloorCache.delete('shop-floor:operators-list:v2');
        if (email) {
            exports.shopFloorCache.delete(`shop-floor-dashboard:v3:${email}`);
        }
        void Promise.allSettled([
            (0, repositories_1.deleteShopFloorSharedCache)('shop-floor:operators-list:v1'),
            (0, repositories_1.deleteShopFloorSharedCache)('shop-floor:operators-list:v2'),
            email ? (0, repositories_1.deleteShopFloorSharedCache)(`shop-floor-dashboard:v3:${email}`) : Promise.resolve(),
        ]);
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.json({
                ok: true,
                email,
                opId,
                photoUrl,
                message: isRemove ? 'Photo removed successfully' : 'Photo updated successfully',
            });
        }
        return res.redirect(`/shop-floor/operators?message=${encodeURIComponent(isRemove ? 'Photo removed' : 'Photo updated successfully')}`);
    }
    catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to update photo';
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(500).json({ ok: false, error: msg });
        }
        return res.redirect(`/shop-floor/operators?error=${encodeURIComponent(msg)}`);
    }
});
/**
 * POST /shop-floor/incident — Report a machine breakdown.
 */
router.post('/shop-floor/incident', async (req, res) => {
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const viewedEmail = getViewedUserEmail(req);
        // Find the employee ID
        let employee = await client.findEmployeeByUserEmail(viewedEmail);
        if (!employee) {
            employee = await client.findEmployeeByWorkEmail(viewedEmail);
        }
        const employeeId = employee ? employee.id : null;
        const machineInput = String(req.body.machine || '');
        const component = String(req.body.component || '').trim();
        let equipmentId = null;
        let machineName = '';
        if (machineInput === '__custom__') {
            machineName = String(req.body.machineCustom || '').trim();
        }
        else {
            const eqId = Number(machineInput);
            if (Number.isFinite(eqId) && eqId > 0) {
                equipmentId = eqId;
                const equipment = await client.readRecords('maintenance.equipment', [eqId], ['name']);
                if (equipment && equipment.length > 0) {
                    machineName = equipment[0].name;
                }
                else {
                    machineName = `Equipment ID ${eqId}`;
                }
            }
            else {
                machineName = machineInput;
            }
        }
        if (!machineName) {
            throw new Error('Please specify a machine.');
        }
        if (!(0, machineBreakdownCatalog_1.isValidMachineComponent)(machineName, component)) {
            throw new Error('Select a valid component for the chosen machine.');
        }
        const severity = String(req.body._severity || 'medium');
        const priorityMap = {
            critical: '3',
            high: '2',
            medium: '1',
            low: '0',
        };
        const priority = priorityMap[severity] || '1';
        await client.createMaintenanceRequest({
            equipmentId,
            machineName,
            description: `Component: ${component}\n${String(req.body.description || '')}`,
            employeeId,
            priority,
        });
        // Invalidate cached operator dashboards because of the new incident
        exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
        void Promise.allSettled([
            (0, repositories_1.deleteShopFloorSharedCache)('shop-floor:shared-incidents:v1'),
            (0, repositories_1.deleteShopFloorDashboardSnapshot)(),
        ]).catch(() => { });
        res.redirect('/shop-floor?message=' + encodeURIComponent('Incident reported.'));
    }
    catch (err) {
        res.redirect('/shop-floor?error=' + encodeURIComponent(err instanceof Error ? err.message : 'Failed.'));
    }
});
/**
 * POST /shop-floor/incident/:id/resolve
 */
router.post('/shop-floor/incident/:id/resolve', async (req, res) => {
    const isAdmin = req.authUser?.role === 'admin';
    const isShopFloorAdmin = req.authUser?.apps?.includes('shop-floor-admin');
    if (!req.authUser || (!isAdmin && !isShopFloorAdmin)) {
        res.redirect('/login');
        return;
    }
    try {
        const incidentId = Number(req.params.id);
        if (Number.isFinite(incidentId) && incidentId > 0) {
            const settings = await (0, repositories_1.getSettings)();
            const client = new odooClient_1.OdooClient(settings.odoo);
            await client.resolveMaintenanceRequest(incidentId);
        }
        else {
            await (0, repositories_1.resolveShopFloorIncident)(req.params.id);
        }
        // Invalidate cached operator dashboards as an incident was resolved
        exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
        void Promise.allSettled([
            (0, repositories_1.deleteShopFloorSharedCache)('shop-floor:shared-incidents:v1'),
            (0, repositories_1.deleteShopFloorDashboardSnapshot)(),
        ]).catch(() => { });
        res.redirect('/shop-floor?message=' + encodeURIComponent('Incident resolved.'));
    }
    catch (err) {
        res.redirect('/shop-floor?error=' + encodeURIComponent(err instanceof Error ? err.message : 'Failed.'));
    }
});
/**
 * POST /shop-floor/work-order/:id/plan-date
 * Stores the client-required completion date on the manufacturing order.
 */
router.post('/shop-floor/work-order/:id/plan-date', async (req, res) => {
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    const moId = Number(req.params.id);
    const planDate = String(req.body.planDate || '').trim();
    const returnTo = String(req.body.returnTo || '/shop-floor');
    if (!Number.isFinite(moId) || moId <= 0) {
        res.redirect(`${returnTo}?error=${encodeURIComponent('Invalid manufacturing order.')}`);
        return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(planDate)) {
        res.redirect(`${returnTo}?error=${encodeURIComponent('Please choose a valid plan date.')}`);
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        await client.setManufacturingOrderPlanDate(moId, `${planDate} 23:59:59`);
        exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
        res.redirect(`${returnTo}?message=${encodeURIComponent('Plan date saved.')}`);
    }
    catch (err) {
        res.redirect(`${returnTo}?error=${encodeURIComponent(err instanceof Error ? err.message : 'Failed to save plan date.')}`);
    }
});
/**
 * POST /shop-floor/assign-item â€” Admin assigns equipment to an operator.
 */
router.post('/shop-floor/assign-item', async (req, res) => {
    const isAdmin = req.authUser?.role === 'admin';
    const isShopFloorAdmin = req.authUser?.apps?.includes('shop-floor-admin');
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    const viewedEmail = getViewedUserEmail(req);
    const emailStr = isAdmin || isShopFloorAdmin
        ? String(req.body.email || viewedEmail || '')
        : String(viewedEmail || '');
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        await client.assignEquipmentToEmployee(emailStr, String(req.body.itemName || ''), String(req.body.assignedDate || new Date().toISOString().slice(0, 10)));
        // Invalidate the cache for this specific operator
        if (emailStr) {
            exports.shopFloorCache.delete(`shop-floor-dashboard:v3:${emailStr.toLowerCase()}`);
        }
        res.redirect('/shop-floor/operators?message=' + encodeURIComponent('Item assigned.'));
    }
    catch (err) {
        res.redirect('/shop-floor/operators?error=' + encodeURIComponent(err instanceof Error ? err.message : 'Failed.'));
    }
});
/**
 * GET /public/board-logs & GET /board-logs
 * Public read-only continuous timeline view of all gate board intake logs.
 * No login required. Grouped continuously by arrival date subcategories.
 */
async function handlePublicBoardLogs(req, res) {
    try {
        const targetDate = String(req.query.date || '').trim();
        const initialSearch = String(req.query.q || '').trim();
        const rawLogs = await (0, repositories_1.getContinuousBoardIntakeLogs)({
            limit: initialSearch ? 1000 : 500,
            search: initialSearch || undefined,
        });
        const todayDate = (0, dayjs_1.default)().tz(env_1.env.APP_TIMEZONE || 'Africa/Nairobi').format('YYYY-MM-DD');
        const yesterdayDate = (0, dayjs_1.default)().tz(env_1.env.APP_TIMEZONE || 'Africa/Nairobi').subtract(1, 'day').format('YYYY-MM-DD');
        // Group logs by effective_date (arrival_date || created_at.slice(0, 10))
        const groupMap = new Map();
        let totalSheets = 0;
        let clientSupplySheets = 0;
        let purchaseSheets = 0;
        for (const log of rawLogs) {
            const effDate = log.effective_date || log.arrival_date || log.created_at.slice(0, 10);
            const qty = Number(log.quantity || 0);
            const isPurchase = Boolean(log.is_purchase);
            totalSheets += qty;
            if (isPurchase) {
                purchaseSheets += qty;
            }
            else {
                clientSupplySheets += qty;
            }
            let group = groupMap.get(effDate);
            if (!group) {
                const d = dayjs_1.default.tz(effDate, env_1.env.APP_TIMEZONE || 'Africa/Nairobi');
                group = {
                    date: effDate,
                    dayLabel: d.isValid() ? d.format('dddd') : 'Date',
                    formattedDate: d.isValid() ? d.format('D MMMM YYYY') : effDate,
                    isToday: effDate === todayDate,
                    isYesterday: effDate === yesterdayDate,
                    totalSheets: 0,
                    clientSupplySheets: 0,
                    purchaseSheets: 0,
                    entries: [],
                };
                groupMap.set(effDate, group);
            }
            group.totalSheets += qty;
            if (isPurchase) {
                group.purchaseSheets += qty;
            }
            else {
                group.clientSupplySheets += qty;
            }
            group.entries.push(log);
        }
        const dateGroups = Array.from(groupMap.values());
        const summary = {
            totalLogs: rawLogs.length,
            totalSheets,
            clientSupplySheets,
            purchaseSheets,
            dateCount: dateGroups.length,
        };
        if (req.query.format === 'json' || req.xhr) {
            res.json({ ok: true, summary, dateGroups });
            return;
        }
        const customers = await (0, customerMirrorService_1.getCustomersForPage)().catch(() => []);
        const [publicPendingProcs, publicLoadedProcs] = await Promise.all([
            (0, repositories_1.getPendingShopFloorProcesses)({ status: 'pending' }).catch(() => []),
            (0, repositories_1.getPendingShopFloorProcesses)({ status: 'loaded' }).catch(() => []),
        ]);
        const publicAllProcesses = [...publicPendingProcs, ...publicLoadedProcs];
        const publicRecheckHints = (0, boardProductClassifier_2.computeBoardRecheckHints)({
            expectedRequirements: publicAllProcesses.map((p) => ({
                key: `${p.mo_id}:${p.product_id}`,
                partnerId: p.partner_id || null,
                clientName: p.partner_name || null,
                productId: p.product_id || null,
                productName: p.product_name || '',
                isFulfilled: p.status === 'loaded' || Number(p.qty_missing || 0) <= 0,
            })),
            loggedBoards: rawLogs.map((l) => ({
                id: String(l.id),
                partnerId: l.partner_id || null,
                clientName: l.customer_name || null,
                productId: l.product_id || null,
                productName: l.product_name || '',
                isReverted: Boolean(l.reverted_at) || String(l.status || '') === 'reverted',
                hasVerifiedMatch: Boolean(l.is_purchase) || Boolean(String(l.purchase_order_reference || '').trim()),
            })),
        });
        res.render('public-board-logs', {
            pageTitle: 'Board Intake Logs',
            appName: 'SHOP FLOOR',
            pwaManifest: '/public/shop-floor/manifest.webmanifest',
            pwaAppName: 'SHOP FLOOR',
            pwaThemeColor: '#714B67',
            pwaFavicon: '/public/icons/odoo-shop-floor-192.png',
            pwaIcon512: '/public/icons/odoo-shop-floor-512.png',
            pwaSkipRootSw: true,
            dateGroups,
            summary,
            targetDate,
            initialSearch,
            todayDate,
            customers,
            recheckHintsByLogId: publicRecheckHints.byLogId,
        });
    }
    catch (err) {
        console.error('[shopFloorRouter] Failed to render public board logs:', err);
        res.status(500).render('error', {
            pageTitle: 'Error Loading Board Logs',
            errorMessage: 'Could not load public board logs. Please try again later.',
            details: [err instanceof Error ? err.message : String(err)],
        });
    }
}
router.get('/public/board-logs', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, handlePublicBoardLogs);
router.get('/board-logs', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, handlePublicBoardLogs);
router.get('/public/board-logs/partners/search', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, async (req, res) => {
    try {
        const query = typeof req.query.q === 'string' ? req.query.q : '';
        const results = await (0, customerMirrorService_1.searchCustomers)(query, 100);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, query, results });
    }
    catch (err) {
        console.error('[shopFloorRouter] Failed to search partner records for public view:', err);
        res.status(500).json({ ok: false, results: [] });
    }
});
router.get('/public/board-logs/partners/similar', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, async (req, res) => {
    try {
        const partnerId = Number(req.query.partnerId || req.query.partner_id || 0);
        const name = String(req.query.name || '').trim();
        if (!name) {
            res.json({ ok: true, similar: [] });
            return;
        }
        const catalog = await (0, repositories_3.getCustomerPartnerMirror)(2000);
        const similar = (0, similarClientNameService_1.findSimilarClientPartners)({ partnerId, name }, catalog, 8);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, selected: { partnerId, name }, similar });
    }
    catch (err) {
        res.status(500).json({ ok: false, similar: [] });
    }
});
router.post('/public/board-logs/transfer-client', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, async (req, res) => {
    const rawIds = Array.isArray(req.body?.entryIds)
        ? req.body.entryIds
        : typeof req.body?.entryIds === 'string'
            ? req.body.entryIds.split(',')
            : [];
    const entryIds = rawIds.map((id) => String(id || '').trim()).filter(Boolean);
    const targetPartnerId = Number(req.body?.targetPartnerId || req.body?.partner_id || 0);
    const targetCustomerName = String(req.body?.targetCustomerName || req.body?.partner_name || '').trim();
    const pin = String(req.body?.pin || '').trim();
    if (!entryIds.length) {
        res.status(400).json({ ok: false, error: 'Select at least one board log to transfer.' });
        return;
    }
    if (!targetPartnerId || targetPartnerId <= 0) {
        res.status(400).json({ ok: false, error: 'Please select a valid destination client.' });
        return;
    }
    if (!pin) {
        res.status(401).json({ ok: false, error: 'Your 4-digit Odoo attendance PIN is required to transfer board logs.' });
        return;
    }
    const operator = await (0, operatorPinVerificationService_1.verifyEmployeeAttendancePin)(pin);
    if (!operator) {
        res.status(401).json({ ok: false, error: 'Invalid attendance PIN. Please enter your valid 4-digit Odoo attendance PIN.' });
        return;
    }
    try {
        const result = await (0, boardIntakeSyncService_1.transferBoardIntakeEntriesToClient)({
            entryIds,
            targetPartnerId,
            targetCustomerName,
            transferredBy: operator.name,
        });
        res.json({
            ok: true,
            ...result,
            message: `Transferred ${result.transferredCount} board log${result.transferredCount === 1 ? '' : 's'} to ${result.targetCustomerName} by ${operator.name}.`,
        });
    }
    catch (err) {
        res.status(400).json({
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to transfer board logs.',
        });
    }
});
router.get('/public/board-logs/status', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, async (req, res) => {
    try {
        const rawIds = typeof req.query.ids === 'string'
            ? req.query.ids.split(',').map((s) => s.trim()).filter(Boolean)
            : [];
        if (rawIds.length === 0) {
            res.json({ ok: true, statuses: [] });
            return;
        }
        void (0, boardIntakeSyncService_1.retryDueBoardIntakeEntries)().catch(() => undefined);
        const placeholders = rawIds.map(() => '?').join(',');
        const rows = await (0, db_1.queryAll)(`SELECT id, status, reverted_at, reverted_by, matched_at, matched_by, partner_id, customer_name, error_message
        FROM board_intake_queue
        WHERE id IN (${placeholders})`, rawIds);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, statuses: rows });
    }
    catch (err) {
        res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to fetch status' });
    }
});
router.post('/public/board-logs/match-client', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, async (req, res) => {
    const wantsJson = Boolean(req.xhr || req.headers.accept?.includes('application/json') || req.is('json') || req.body?.ajax === 'true');
    const entryId = String(req.body.id || req.body.entry_id || req.body.intake_id || '').trim();
    const partnerId = Number(req.body.partner_id || 0);
    const customerName = String(req.body.partner_name || req.body.customer_name || '').trim();
    const pin = String(req.body.pin || '').trim();
    if (!entryId) {
        if (wantsJson) {
            res.status(400).json({ ok: false, error: 'Board log ID is required.' });
            return;
        }
        res.redirect('/public/board-logs?error=' + encodeURIComponent('Board log ID is required.'));
        return;
    }
    if (!partnerId || partnerId <= 0) {
        const errorMsg = 'Please choose a valid client from the list.';
        if (wantsJson) {
            res.status(400).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/public/board-logs?error=' + encodeURIComponent(errorMsg));
        return;
    }
    if (!pin) {
        const errorMsg = 'Your Odoo attendance PIN is required to match a client.';
        if (wantsJson) {
            res.status(401).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/public/board-logs?error=' + encodeURIComponent(errorMsg));
        return;
    }
    // Verify employee attendance PIN
    const operator = await (0, operatorPinVerificationService_1.verifyEmployeeAttendancePin)(pin);
    if (!operator) {
        const errorMsg = 'Invalid attendance PIN. Please enter your valid 4-digit Odoo attendance PIN.';
        if (wantsJson) {
            res.status(401).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/public/board-logs?error=' + encodeURIComponent(errorMsg));
        return;
    }
    const matchedBy = operator.name;
    try {
        const prep = await (0, boardIntakeSyncService_1.matchBoardIntakeToClientImmediate)({
            id: entryId,
            partnerId,
            customerName,
            matchedBy,
        });
        const msg = `Board log matched to ${prep.customerName} by ${matchedBy}. Odoo sync and MO reservation are continuing in the background.`;
        if (wantsJson) {
            res.json({
                ok: true,
                backgroundSync: true,
                status: prep.alreadySynced ? 'synced' : 'pending',
                message: msg,
                matchedMoCount: prep.loadedRequirements?.length || 0,
                customerName: prep.customerName,
                matchedBy,
            });
        }
        else {
            res.redirect('/public/board-logs?message=' + encodeURIComponent(msg));
        }
        void (0, boardIntakeSyncService_1.completeBoardIntakeClientMatchInBackground)({
            id: entryId,
            partnerId: prep.partnerId,
            customerName: prep.customerName,
            matchedBy,
            entry: prep.entry,
            loadedRequirements: prep.loadedRequirements,
        }).catch((bgErr) => {
            console.warn('[ShopFloor] Background public client match sync error:', bgErr);
        });
    }
    catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Failed to match client to board log.';
        if (wantsJson) {
            res.status(500).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/public/board-logs?error=' + encodeURIComponent(errorMsg));
    }
});
function groupWorkOrdersByAreaAndClient(workOrders) {
    const standardAreas = ['Table Saw Area', 'Edge Banding Area', 'Panel Rack Area'];
    const areaMap = new Map();
    for (const a of standardAreas) {
        areaMap.set(a, new Map());
    }
    for (const wo of workOrders) {
        const rawArea = String(wo.area || '').trim();
        const area = normalizeManufacturingArea(rawArea) || rawArea || 'Table Saw Area';
        if (!areaMap.has(area)) {
            areaMap.set(area, new Map());
        }
        const client = String(wo.client || 'Direct / Unassigned Client').trim();
        const clientMap = areaMap.get(area);
        if (!clientMap.has(client)) {
            clientMap.set(client, []);
        }
        clientMap.get(client).push(wo);
    }
    const result = [];
    for (const [areaName, clientMap] of areaMap.entries()) {
        const clientGroups = [];
        let areaTotalOrders = 0;
        let areaInProgress = 0;
        let areaReady = 0;
        let areaPaused = 0;
        let areaDone = 0;
        let areaTotalQty = 0;
        for (const [clientName, orders] of clientMap.entries()) {
            const sortByStateAndStock = (a, b) => {
                const orderScore = (state, stock) => {
                    if (state === 'progress')
                        return 0;
                    if (state === 'paused')
                        return 1;
                    if (state === 'ready' || state === 'confirmed')
                        return stock === 'ready' ? 2 : 3;
                    return 4;
                };
                return orderScore(a.state, a.stockStatus) - orderScore(b.state, b.stockStatus);
            };
            // Group this client's work orders by Sales Order origin so clients with 2+ Sales Orders
            // are clearly arranged into JOB A, JOB B, ...
            const soGroupMap = new Map();
            for (const wo of orders) {
                const rawOrigin = String(wo.origin || '').trim();
                const soKey = (rawOrigin ? (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(rawOrigin) : null) || rawOrigin || 'Direct MO';
                if (!soGroupMap.has(soKey)) {
                    soGroupMap.set(soKey, []);
                }
                soGroupMap.get(soKey).push(wo);
            }
            const sortedSoKeys = Array.from(soGroupMap.keys()).sort((a, b) => {
                if (a === 'Direct MO' && b !== 'Direct MO')
                    return 1;
                if (b === 'Direct MO' && a !== 'Direct MO')
                    return -1;
                return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
            });
            const hasMultipleJobs = sortedSoKeys.length >= 2;
            const jobGroups = [];
            const arrangedOrders = [];
            sortedSoKeys.forEach((soKey, idx) => {
                const groupOrders = [...(soGroupMap.get(soKey) || [])].sort(sortByStateAndStock);
                const jobLabel = hasMultipleJobs
                    ? (idx < 26 ? `JOB ${String.fromCharCode(65 + idx)}` : `JOB ${idx + 1}`)
                    : null;
                const labeledOrders = groupOrders.map((o) => (jobLabel ? { ...o, jobLabel, salesOrderKey: soKey } : o));
                arrangedOrders.push(...labeledOrders);
                jobGroups.push({
                    jobLabel,
                    salesOrder: soKey,
                    totalOrders: labeledOrders.length,
                    totalQuantity: labeledOrders.reduce((sum, o) => sum + Number(o.qty || 0), 0),
                    inProgressOrders: labeledOrders.filter((o) => o.state === 'progress').length,
                    readyOrders: labeledOrders.filter((o) => o.state === 'ready' || o.state === 'confirmed').length,
                    workOrders: labeledOrders,
                });
            });
            const inProgress = arrangedOrders.filter((o) => o.state === 'progress').length;
            const ready = arrangedOrders.filter((o) => o.state === 'ready' || o.state === 'confirmed').length;
            const paused = arrangedOrders.filter((o) => o.state === 'paused').length;
            const done = arrangedOrders.filter((o) => o.state === 'done').length;
            const clientTotalQty = arrangedOrders.reduce((sum, o) => sum + Number(o.qty || 0), 0);
            areaTotalOrders += arrangedOrders.length;
            areaInProgress += inProgress;
            areaReady += ready;
            areaPaused += paused;
            areaDone += done;
            areaTotalQty += clientTotalQty;
            clientGroups.push({
                clientName,
                totalOrders: arrangedOrders.length,
                inProgressOrders: inProgress,
                readyOrders: ready,
                pausedOrders: paused,
                doneOrders: done,
                totalQuantity: clientTotalQty,
                hasMultipleJobs,
                jobGroups,
                workOrders: arrangedOrders,
            });
        }
        clientGroups.sort((a, b) => {
            if (a.inProgressOrders > 0 && b.inProgressOrders === 0)
                return -1;
            if (a.inProgressOrders === 0 && b.inProgressOrders > 0)
                return 1;
            if (a.pausedOrders > 0 && b.pausedOrders === 0)
                return -1;
            if (a.pausedOrders === 0 && b.pausedOrders > 0)
                return 1;
            if (a.readyOrders > 0 && b.readyOrders === 0)
                return -1;
            if (a.readyOrders === 0 && b.readyOrders > 0)
                return 1;
            return a.clientName.localeCompare(b.clientName);
        });
        const areaKey = areaName.toLowerCase().replace(/ area$/, '').replace(/[^a-z0-9]+/g, '-');
        result.push({
            areaName,
            areaKey,
            totalOrders: areaTotalOrders,
            inProgressOrders: areaInProgress,
            readyOrders: areaReady,
            pausedOrders: areaPaused,
            doneOrders: areaDone,
            totalQuantity: areaTotalQty,
            clientGroups,
        });
    }
    return result;
}
const PUBLIC_SHOP_FLOOR_ALLOWED_OPERATOR_IDS = new Set([6, 5, 7, 23]); // Onyango Bitcher Akulo, Joel Ochango, Thomas Ollinga, Michael Ochieng Okoth
const PUBLIC_SHOP_FLOOR_ALLOWED_NAME_ORDER = ['bitcher', 'joel', 'thomas', 'michael'];
function filterPublicShopFloorOperators(operators) {
    const matched = (operators || []).filter((op) => {
        if ((0, shopFloorReporting_1.isExcludedFromOperators)({ name: op.name }))
            return false;
        const empId = Number(op.odoo_employee_id || op.id || 0);
        if (empId > 0 && PUBLIC_SHOP_FLOOR_ALLOWED_OPERATOR_IDS.has(empId)) {
            return true;
        }
        const lowerName = String(op.name || '').toLowerCase();
        return (lowerName.includes('bitcher') ||
            (lowerName.includes('joel') && lowerName.includes('ochango')) ||
            (lowerName.includes('thomas') && lowerName.includes('ollinga')) ||
            (lowerName.includes('michael') && lowerName.includes('ochieng')));
    });
    return matched.sort((a, b) => {
        const aName = String(a.name || '').toLowerCase();
        const bName = String(b.name || '').toLowerCase();
        const aIdx = PUBLIC_SHOP_FLOOR_ALLOWED_NAME_ORDER.findIndex((k) => aName.includes(k));
        const bIdx = PUBLIC_SHOP_FLOOR_ALLOWED_NAME_ORDER.findIndex((k) => bName.includes(k));
        return (aIdx === -1 ? 99 : aIdx) - (bIdx === -1 ? 99 : bIdx);
    });
}
async function handlePublicShopFloor(req, res) {
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const sharedData = await exports.shopFloorCache.getOrFetchTieredSWR('shop-floor:shared-work-orders:v1', 3 * 60 * 1000, 30 * 60 * 1000, () => fetchLiveSharedWorkOrders(client));
        let workOrders = sharedData?.workOrders || [];
        if (!workOrders.length) {
            try {
                const instant = await buildInstantMysqlOperatorDashboard('public@urbanvibeinteriordesign.co.ke');
                if (instant?.workOrders?.length) {
                    workOrders = instant.workOrders;
                }
            }
            catch (_) { }
        }
        const allOperators = await (0, repositories_1.getShopFloorOperatorsFromDb)().catch(() => []);
        const operators = filterPublicShopFloorOperators(allOperators).map((op) => ({
            ...op,
            photoUrl: op.photoUrl || `/public/shop-floor/operator/${op.id}/avatar`,
        }));
        const areaGroups = groupWorkOrdersByAreaAndClient(workOrders);
        const totalOrders = workOrders.length;
        const inProgressTotal = workOrders.filter((w) => w.state === 'progress').length;
        const readyTotal = workOrders.filter((w) => w.state === 'ready' || w.state === 'confirmed').length;
        const pausedTotal = workOrders.filter((w) => w.state === 'paused').length;
        const doneTotal = workOrders.filter((w) => w.state === 'done').length;
        const totalSheets = workOrders.reduce((sum, w) => sum + Number(w.qty || 0), 0);
        const featureFlags = await (0, repositories_1.getShopFloorFeatureFlags)().catch(() => null);
        const forceCloseOverdueEnabled = Boolean(featureFlags?.['force-close-overdue']);
        const overdueClearanceOrders = getForceCloseOverdueOrders(workOrders);
        const summary = {
            totalOrders,
            inProgressTotal,
            readyTotal,
            pausedTotal,
            doneTotal,
            totalSheets,
            areaCount: areaGroups.length,
            operatorCount: operators.length,
            overdueClearanceCount: overdueClearanceOrders.length,
        };
        if (req.query.format === 'json' || req.xhr) {
            res.json({ ok: true, summary, areaGroups, operators, forceCloseOverdueEnabled, overdueClearanceOrders });
            return;
        }
        res.render('public-shop-floor', {
            pageTitle: 'SHOP FLOOR',
            appName: 'SHOP FLOOR',
            pwaManifest: '/public/shop-floor/manifest.webmanifest',
            pwaAppName: 'SHOP FLOOR',
            pwaThemeColor: '#714B67',
            pwaFavicon: '/public/icons/odoo-shop-floor-192.png',
            pwaIcon512: '/public/icons/odoo-shop-floor-512.png',
            pwaSkipRootSw: true,
            summary,
            areaGroups,
            operators,
            forceCloseOverdueEnabled,
            overdueClearanceOrders,
            selectedArea: req.query.area ? String(req.query.area) : 'all',
            todayDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date()),
            currentTime: new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit' }).format(new Date()),
            message: typeof req.query.message === 'string' ? req.query.message : null,
            error: typeof req.query.error === 'string' ? req.query.error : null,
        });
    }
    catch (err) {
        console.error('[PublicShopFloor] Error loading public shop floor:', err);
        res.status(500).render('error', {
            pageTitle: 'Shop Floor Unavailable',
            errorMessage: 'Could not load public shop floor operations. Please try again in a few moments.',
            details: [err instanceof Error ? err.message : String(err)],
        });
    }
}
async function handlePublicShopFloorData(req, res) {
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const sharedData = await exports.shopFloorCache.getOrFetchTieredSWR('shop-floor:shared-work-orders:v1', 15 * 1000, 30 * 60 * 1000, () => fetchLiveSharedWorkOrders(client));
        const workOrders = sharedData?.workOrders || [];
        const allOperators = await (0, repositories_1.getShopFloorOperatorsFromDb)().catch(() => []);
        const operators = filterPublicShopFloorOperators(allOperators).map((op) => ({
            ...op,
            photoUrl: op.photoUrl || `/public/shop-floor/operator/${op.id}/avatar`,
        }));
        const areaGroups = groupWorkOrdersByAreaAndClient(workOrders);
        const totalOrders = workOrders.length;
        const inProgressTotal = workOrders.filter((w) => w.state === 'progress').length;
        const readyTotal = workOrders.filter((w) => w.state === 'ready' || w.state === 'confirmed').length;
        const pausedTotal = workOrders.filter((w) => w.state === 'paused').length;
        const doneTotal = workOrders.filter((w) => w.state === 'done').length;
        const totalSheets = workOrders.reduce((sum, w) => sum + Number(w.qty || 0), 0);
        res.json({
            ok: true,
            summary: {
                totalOrders,
                inProgressTotal,
                readyTotal,
                pausedTotal,
                doneTotal,
                totalSheets,
                refreshedAt: new Date().toISOString(),
            },
            areaGroups,
            operators,
        });
    }
    catch (err) {
        res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
}
async function handlePublicShopFloorVerifyPin(req, res) {
    const pin = String(req.body?.pin || '').trim();
    const requestedOperatorId = req.body?.operatorId ? Number(req.body.operatorId) : 0;
    if (!pin || !/^\d{4,8}$/.test(pin)) {
        res.status(400).json({
            ok: false,
            code: 'invalid_pin_format',
            message: 'Please enter your 4-digit attendance PIN.',
        });
        return;
    }
    try {
        const operator = await (0, operatorPinVerificationService_1.verifyEmployeeAttendancePin)(pin);
        if (!operator) {
            res.status(401).json({
                ok: false,
                code: 'invalid_pin',
                message: 'Invalid attendance PIN. Please check your 4-digit Odoo PIN and try again.',
            });
            return;
        }
        const allowed = filterPublicShopFloorOperators([operator]);
        if (allowed.length === 0) {
            res.status(403).json({
                ok: false,
                code: 'operator_not_allowed',
                message: 'Only authorized factory operators (Bitcher, Joel, Thomas, Michael) can activate a profile here.',
            });
            return;
        }
        if (requestedOperatorId > 0 && Number(operator.id) !== requestedOperatorId) {
            res.status(401).json({
                ok: false,
                code: 'pin_mismatch',
                message: 'That PIN does not match the selected operator. Please enter the correct 4-digit PIN.',
            });
            return;
        }
        res.json({
            ok: true,
            operator: {
                id: operator.id,
                name: operator.name,
                jobTitle: operator.jobTitle || 'Operator',
                photoUrl: operator.photoUrl || `/public/shop-floor/operator/${operator.id}/avatar`,
            },
            message: `Profile activated for ${operator.name}.`,
        });
    }
    catch (err) {
        res.status(500).json({
            ok: false,
            message: err instanceof Error ? err.message : 'Could not verify attendance PIN.',
        });
    }
}
/**
 * GET /public/shop-floor/operator/:id/avatar
 * Serves the operator profile photo from disk cache, fetches from Odoo hr.employee on-demand,
 * or streams a clean SVG fallback avatar with initials.
 */
async function handlePublicShopFloorOperatorAvatar(req, res) {
    const operatorId = Number(req.params.id);
    if (!Number.isSafeInteger(operatorId) || operatorId <= 0) {
        res.status(400).send('Invalid operator ID.');
        return;
    }
    const avatarsDir = path_1.default.join(paths_1.storageDirectoryPath, 'avatars');
    if (!fs_1.default.existsSync(avatarsDir)) {
        fs_1.default.mkdirSync(avatarsDir, { recursive: true });
    }
    const pngPath = path_1.default.join(avatarsDir, `operator_${operatorId}.png`);
    const jpgPath = path_1.default.join(avatarsDir, `operator_${operatorId}.jpg`);
    const jpegPath = path_1.default.join(avatarsDir, `operator_${operatorId}.jpeg`);
    if (fs_1.default.existsSync(pngPath)) {
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
        res.end(fs_1.default.readFileSync(pngPath));
        return;
    }
    if (fs_1.default.existsSync(jpgPath) || fs_1.default.existsSync(jpegPath)) {
        const target = fs_1.default.existsSync(jpgPath) ? jpgPath : jpegPath;
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
        res.end(fs_1.default.readFileSync(target));
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const emps = await client.searchReadRecords('hr.employee', {
            domain: [['id', '=', operatorId]],
            fields: ['id', 'name', 'avatar_128', 'image_128'],
            limit: 1,
        });
        const emp = emps[0];
        const rawB64 = emp && (emp.avatar_128 || emp.image_128) ? String(emp.avatar_128 || emp.image_128) : '';
        if (rawB64 && rawB64.length > 20) {
            const buffer = Buffer.from(rawB64, 'base64');
            const isPng = buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
            const ext = isPng ? 'png' : 'jpg';
            const mime = isPng ? 'image/png' : 'image/jpeg';
            const savePath = path_1.default.join(avatarsDir, `operator_${operatorId}.${ext}`);
            fs_1.default.writeFileSync(savePath, buffer);
            void (0, repositories_1.updateShopFloorOperatorPhoto)(operatorId, `/avatars/operator_${operatorId}.${ext}`).catch(() => { });
            res.setHeader('Content-Type', mime);
            res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
            res.end(buffer);
            return;
        }
    }
    catch (err) {
        console.warn(`[ShopFloor] Could not fetch avatar from Odoo for operator ${operatorId}:`, err);
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
    <circle cx="48" cy="48" r="48" fill="#e2e8f0"/>
    <circle cx="48" cy="38" r="16" fill="#94a3b8"/>
    <path d="M22 80c0-14.36 11.64-26 26-26s26 11.64 26 26" fill="#94a3b8"/>
  </svg>`;
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(svg);
}
/**
 * Logs an operator tracking note directly into the Odoo Manufacturing Order (mrp.production) chatter
 * whenever a work order is started, paused, or closed.
 */
async function logOperatorMoChatterNote(client, moId, action, operatorName) {
    try {
        const timeEat = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Africa/Nairobi',
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        }).format(new Date());
        let icon = '▶️';
        let actionTitle = 'Work Order Started';
        if (action === 'pause') {
            icon = '⏸️';
            actionTitle = 'Work Order Paused';
        }
        else if (action === 'resume') {
            icon = '▶️';
            actionTitle = 'Work Order Resumed';
        }
        else if (action === 'finish') {
            icon = '✅';
            actionTitle = 'Work Order Closed / Completed';
        }
        const noteHtml = `<div>` +
            `<p style="margin:0 0 4px 0; font-size:13px;">${icon} <strong>${actionTitle}</strong></p>` +
            `<p style="margin:0; font-size:12px; color:#374151;">` +
            `Operator: <strong>${operatorName || 'Factory Operator'}</strong><br/>` +
            `Time: <strong>${timeEat} EAT</strong>` +
            `</p>` +
            `</div>`;
        await client.postModelChatterMessage('mrp.production', moId, noteHtml, undefined, {
            skipSoSync: false,
            dedupeWindowMs: 5000,
        });
    }
    catch (err) {
        console.warn(`[ShopFloor] Could not log ${action} operator note on MO ${moId}:`, err);
    }
}
async function handlePublicWorkOrderAction(req, res) {
    const moId = Number(req.params.id || req.body.moId || req.body.id);
    const action = req.body.action;
    const operatorId = req.body.operatorId ? Number(req.body.operatorId) : undefined;
    const operatorName = String(req.body.operatorName || '').trim() || 'Factory Operator';
    if (!Number.isFinite(moId) || moId <= 0) {
        res.status(400).json({ ok: false, message: 'Invalid manufacturing order.' });
        return;
    }
    if (!['start', 'pause', 'finish'].includes(action)) {
        res.status(400).json({ ok: false, message: 'Invalid action. Supported actions are start, pause, finish.' });
        return;
    }
    if (!operatorId || !Number.isSafeInteger(operatorId) || !PUBLIC_SHOP_FLOOR_ALLOWED_OPERATOR_IDS.has(operatorId)) {
        res.status(401).json({
            ok: false,
            code: 'operator_required',
            message: 'Please activate your operator profile with your 4-digit PIN first.',
        });
        return;
    }
    // Force-close overdue/old MOs guard: block starting newer non-overdue MOs until overdue/old MOs are closed
    if (action === 'start') {
        try {
            const featureFlags = await (0, repositories_1.getShopFloorFeatureFlags)();
            if (featureFlags['force-close-overdue']) {
                const cachedShared = await exports.shopFloorCache.getOrFetchTieredSWR('shop-floor:shared-work-orders:v1', 3 * 60 * 1000, 30 * 60 * 1000, async () => ({ workOrders: [] }));
                const overdueOrders = getForceCloseOverdueOrders(cachedShared?.workOrders || []);
                const isTargetOverdue = overdueOrders.some((o) => Number(o.id) === moId);
                if (overdueOrders.length > 0 && !isTargetOverdue) {
                    res.status(423).json({
                        ok: false,
                        code: 'force_close_overdue_required',
                        overdueCount: overdueOrders.length,
                        message: `Action Blocked: Please close the ${overdueOrders.length} overdue/old manufacturing order(s) first before starting new jobs. ` +
                            `/ Hatua Imezuiwa: Tafadhali maliza na ufunge kazi ${overdueOrders.length} zilizochelewa au za zamani kwanza kabla ya kuanza kazi mpya.`,
                    });
                    return;
                }
            }
        }
        catch (_guardErr) {
            // Non-fatal: do not crash action if cache lookup fails
        }
    }
    // Check if an action on this work order is already in-flight / syncing in locked mode
    const currentSync = getActiveWorkOrderSync(moId);
    if (currentSync) {
        res.status(409).json({
            ok: false,
            code: 'sync_in_progress',
            syncLocked: true,
            moId,
            action: currentSync.action,
            targetState: currentSync.targetState,
            message: `Work order ${moId} is currently syncing ${currentSync.action.toUpperCase()} with Odoo in locked mode. Please wait a moment for sync to finish.`,
        });
        return;
    }
    try {
        const isResuming = exports.manuallyPausedMoIds.has(moId);
        const targetState = action === 'finish' ? 'done' : action === 'pause' ? 'paused' : 'progress';
        // Register active in-flight sync in locked mode
        exports.inFlightWorkOrderSyncs.set(moId, {
            moId,
            action,
            targetState,
            operatorId,
            operatorName,
            startedAt: Date.now(),
        });
        let stockCheck = null;
        if ((action === 'start' && !isResuming) || action === 'finish') {
            const settings = await (0, repositories_1.getSettings)();
            const client = new odooClient_1.OdooClient(settings.odoo);
            stockCheck = await client.checkManufacturingOrderStockAvailability(moId);
            if (!stockCheck.isFullyAvailable) {
                const missingSummary = stockCheck.missingComponents
                    .slice(0, 5)
                    .map((c) => `${c.productName} (Need ${c.missingQty} ${c.uom})`)
                    .join(', ') + (stockCheck.missingComponents.length > 5 ? ` and ${stockCheck.missingComponents.length - 5} more` : '');
                const actionVerb = action === 'finish' ? 'finish or close' : 'start';
                const message = `Cannot ${actionVerb} ${stockCheck.moName}: Missing required components in stock (${missingSummary}). Raw materials must be logged at factory intake before cutting or completion.`;
                exports.inFlightWorkOrderSyncs.delete(moId);
                res.status(409).json({
                    ok: false,
                    code: 'stock_missing',
                    action,
                    moId,
                    moName: stockCheck.moName,
                    message,
                    missingComponents: stockCheck.missingComponents,
                    hasMissingBoards: stockCheck.hasMissingBoards,
                    hasMissingHardware: stockCheck.hasMissingHardware,
                });
                return;
            }
        }
        await optimisticallyUpdateSharedWorkOrderState(moId, targetState, operatorName);
        exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
        const successMessage = action === 'finish'
            ? `Work order ${moId} completed by ${operatorName}.`
            : action === 'pause'
                ? `Work order ${moId} paused by ${operatorName}.`
                : isResuming
                    ? `Work order ${moId} resumed by ${operatorName}.`
                    : `Work order ${moId} started for ${operatorName}.`;
        res.json({
            ok: true,
            moId,
            state: targetState,
            action,
            operatorName,
            syncLocked: true,
            message: successMessage,
        });
        void (async () => {
            try {
                const settings = await (0, repositories_1.getSettings)();
                const client = new odooClient_1.OdooClient(settings.odoo);
                if (action === 'pause') {
                    await client.pauseManufacturingOrder(moId, { createBackorder: true, qtyProduced: 0 }, operatorId);
                }
                else {
                    await client.advanceManufacturingOrder(moId, action, operatorId, stockCheck);
                    if (action === 'finish') {
                        await (0, clientBoardBalanceService_1.recordMoCloseBoardBalanceAudit)(client, moId, operatorName).catch((balErr) => {
                            console.warn(`[PublicShopFloor] Board balance audit on MO ${moId} close warning:`, balErr);
                        });
                    }
                }
                await logOperatorMoChatterNote(client, moId, isResuming ? 'resume' : action, operatorName);
                await optimisticallyUpdateSharedWorkOrderState(moId, targetState, operatorName);
                const sharedMoEntry = exports.shopFloorCache.getEntry('shop-floor:shared-work-orders:v1');
                if (sharedMoEntry) {
                    sharedMoEntry.freshUntil = 0;
                }
                exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
                await (0, logService_1.logEvent)('info', `Public Shop Floor: work order ${action}`, {
                    moId,
                    action,
                    operatorName,
                    operatorId,
                }).catch(() => undefined);
            }
            catch (bgErr) {
                console.warn(`[PublicShopFloor] Background Odoo ${action} failed for MO ${moId}:`, bgErr);
                void (0, logService_1.logEvent)('error', `Public Shop Floor: background Odoo ${action} failed`, {
                    moId,
                    action,
                    error: bgErr instanceof Error ? bgErr.message : String(bgErr),
                }).catch(() => undefined);
            }
            finally {
                setTimeout(() => {
                    exports.inFlightWorkOrderSyncs.delete(moId);
                }, 4000);
            }
        })();
    }
    catch (err) {
        exports.inFlightWorkOrderSyncs.delete(moId);
        const message = err instanceof Error ? err.message : 'Failed to execute work order action.';
        res.status(500).json({ ok: false, message });
    }
}
router.post('/public/shop-floor/device-auth/request-code', async (req, res) => {
    const email = String(req.body?.email || '').trim();
    const deviceLabel = String(req.body?.deviceLabel || '').trim();
    const returnTo = (0, shopFloorDeviceAuthService_1.sanitizeDeviceAuthReturnPath)(req.body?.next);
    const context = (0, authService_1.getRequestContext)(req);
    try {
        await (0, shopFloorDeviceAuthService_1.requestShopFloorDeviceAuthCode)({ email, ipAddress: context.ipAddress });
        (0, shopFloorDeviceAuthService_1.renderShopFloorDeviceAuthGate)(req, res, {
            email,
            deviceLabel,
            returnTo,
            codeSent: true,
            message: `A 6-digit verification code was sent to ${email.toLowerCase()}. Enter it below to authorize this device.`,
        });
    }
    catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Could not send verification code.';
        void (0, shopFloorDeviceAuthService_1.notifyAttemptedUnauthorizedDeviceAccess)({
            req,
            attemptKind: 'failed_authorization',
            attemptedEmail: email || null,
            reason: errorMessage,
        });
        (0, shopFloorDeviceAuthService_1.renderShopFloorDeviceAuthGate)(req, res, {
            email,
            deviceLabel,
            returnTo,
            error: errorMessage,
        });
    }
});
router.post('/public/shop-floor/device-auth/authorize', async (req, res) => {
    const mode = String(req.body?.mode || '').trim();
    const deviceLabel = String(req.body?.deviceLabel || '').trim();
    const email = String(req.body?.email || '').trim();
    const credential = String(req.body?.credential || '').trim();
    const returnTo = (0, shopFloorDeviceAuthService_1.sanitizeDeviceAuthReturnPath)(req.body?.next);
    const context = (0, authService_1.getRequestContext)(req);
    const appendAuthMessage = (target, msg) => `${target}${target.includes('?') ? '&' : '?'}message=${encodeURIComponent(msg)}`;
    try {
        if (mode === 'quick' && req.authUser && canManageShopFloor(req)) {
            const authorized = await (0, shopFloorDeviceAuthService_1.authorizeShopFloorDevice)({
                authorizedBy: req.authUser.email,
                deviceLabel,
                ipAddress: context.ipAddress,
                userAgent: context.userAgent,
                isSiteNetwork: (0, shopFloorDeviceAuthService_1.isRequestOnSiteNetwork)(req),
            });
            res.setHeader('Set-Cookie', authorized.cookieHeader);
            res.redirect(appendAuthMessage(returnTo, `Device "${authorized.device.deviceLabel}" authorized.`));
            return;
        }
        if (!credential) {
            await (0, shopFloorDeviceAuthService_1.requestShopFloorDeviceAuthCode)({ email, ipAddress: context.ipAddress });
            (0, shopFloorDeviceAuthService_1.renderShopFloorDeviceAuthGate)(req, res, {
                email,
                deviceLabel,
                returnTo,
                codeSent: true,
                message: `A 6-digit verification code was sent to ${email.toLowerCase()}. Enter it below to authorize this device.`,
            });
            return;
        }
        const authorized = await (0, shopFloorDeviceAuthService_1.verifyAndAuthorizeShopFloorDeviceByCredential)({
            email,
            credential,
            deviceLabel,
            req,
        });
        res.setHeader('Set-Cookie', authorized.cookieHeader);
        res.redirect(appendAuthMessage(returnTo, `Device "${authorized.device.deviceLabel}" authorized.`));
    }
    catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Device authorization failed.';
        void (0, shopFloorDeviceAuthService_1.notifyAttemptedUnauthorizedDeviceAccess)({
            req,
            attemptKind: 'failed_authorization',
            attemptedEmail: email || null,
            reason: errorMessage,
        });
        (0, shopFloorDeviceAuthService_1.renderShopFloorDeviceAuthGate)(req, res, {
            email,
            deviceLabel,
            returnTo,
            error: errorMessage,
        });
    }
});
router.post('/shop-floor/devices/:id/revoke', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).redirect('/dashboard');
        return;
    }
    const deviceId = String(req.params.id || '').trim();
    if (!deviceId) {
        res.redirect('/shop-floor/operators?error=' + encodeURIComponent('Missing device ID.'));
        return;
    }
    try {
        await (0, shopFloorDeviceAuthService_1.revokeShopFloorTrustedDevice)(deviceId, req.authUser.email);
        res.redirect('/shop-floor/operators?message=' + encodeURIComponent('Shop Floor device access revoked immediately.'));
    }
    catch (err) {
        res.redirect('/shop-floor/operators?error=' + encodeURIComponent(err instanceof Error ? err.message : 'Could not revoke device.'));
    }
});
router.post('/shop-floor/devices/revoke-all', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).redirect('/dashboard');
        return;
    }
    try {
        await (0, shopFloorDeviceAuthService_1.revokeAllShopFloorTrustedDevices)(req.authUser.email);
        res.redirect('/shop-floor/operators?message=' + encodeURIComponent('All Shop Floor devices have been revoked. New authorization is required on every terminal.'));
    }
    catch (err) {
        res.redirect('/shop-floor/operators?error=' + encodeURIComponent(err instanceof Error ? err.message : 'Could not revoke devices.'));
    }
});
router.get('/public/shop-floor', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, handlePublicShopFloor);
router.get('/public-shop-floor', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, handlePublicShopFloor);
router.get('/public/shop-floor/data', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, handlePublicShopFloorData);
router.get('/public/shop-floor/operator/:id/avatar', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, handlePublicShopFloorOperatorAvatar);
router.post('/public/shop-floor/verify-pin', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, handlePublicShopFloorVerifyPin);
router.post('/public/shop-floor/work-order/:id/action', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, handlePublicWorkOrderAction);
router.post('/public/shop-floor/work-order/:id/start', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, (req, res) => { req.body.action = 'start'; return handlePublicWorkOrderAction(req, res); });
router.post('/public/shop-floor/work-order/:id/pause', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, (req, res) => { req.body.action = 'pause'; return handlePublicWorkOrderAction(req, res); });
router.post('/public/shop-floor/work-order/:id/finish', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, (req, res) => { req.body.action = 'finish'; return handlePublicWorkOrderAction(req, res); });
router.get('/public/shop-floor/operator-popups', shopFloorDeviceAuthService_1.requireAuthorizedShopFloorDevice, async (req, res) => {
    try {
        const lastShownId = typeof req.query.lastShown === 'string' ? req.query.lastShown.trim() : null;
        const cachedShared = exports.shopFloorCache.get('shop-floor:shared-work-orders:v1');
        const result = await (0, operatorActionPopupService_1.getRotatedOperatorActionPopup)({
            surface: 'public',
            lastShownId,
            cachedWorkOrders: cachedShared?.workOrders,
        });
        res.setHeader('Cache-Control', 'no-store');
        res.json({
            ok: true,
            ...result,
            checkedAt: new Date().toISOString(),
        });
    }
    catch (err) {
        res.status(500).json({
            ok: false,
            popup: null,
            position: 0,
            total: 0,
            availableIds: [],
            error: err instanceof Error ? err.message : 'Could not load operator reminder popup.',
        });
    }
});
router.get('/shop-floor/api/operator-popups', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ ok: false, popup: null, position: 0, total: 0, availableIds: [] });
        return;
    }
    try {
        const lastShownId = typeof req.query.lastShown === 'string' ? req.query.lastShown.trim() : null;
        const cachedShared = exports.shopFloorCache.get('shop-floor:shared-work-orders:v1');
        const result = await (0, operatorActionPopupService_1.getRotatedOperatorActionPopup)({
            surface: 'authenticated',
            authUser: req.authUser,
            lastShownId,
            cachedWorkOrders: cachedShared?.workOrders,
        });
        res.setHeader('Cache-Control', 'no-store');
        res.json({
            ok: true,
            ...result,
            checkedAt: new Date().toISOString(),
        });
    }
    catch (err) {
        res.status(500).json({
            ok: false,
            popup: null,
            position: 0,
            total: 0,
            availableIds: [],
            error: err instanceof Error ? err.message : 'Could not load operator reminder popup.',
        });
    }
});
/**
 * GET /shop-floor/boards — Board Intake & Auto-Reserve dashboard.
 */
router.get('/shop-floor/boards', async (req, res) => {
    if (!req.authUser) {
        if (req.query.date) {
            res.redirect(`/public/board-logs?date=${encodeURIComponent(String(req.query.date))}`);
            return;
        }
        res.redirect('/login');
        return;
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    const featureFlags = await (0, repositories_1.getShopFloorFeatureFlags)();
    if (!featureFlags['add-stock'] && !canManageShopFloor(req)) {
        res.status(404).render('error', {
            pageTitle: 'Feature unavailable',
            errorMessage: 'Add Stock is currently disabled by an administrator.',
            details: [],
            csrfToken: req.csrfToken || null,
        });
        return;
    }
    try {
        const boardLogPage = Math.max(1, Number.parseInt(String(req.query.boardLogPage || '1'), 10) || 1);
        const boardLogPageSize = 12;
        const isRefresh = req.query.refresh === 'true';
        const nairobiNow = (0, dayjs_1.default)().tz(env_1.env.APP_TIMEZONE || 'Africa/Nairobi');
        const todayDate = nairobiNow.format('YYYY-MM-DD');
        const yesterdayDate = nairobiNow.subtract(1, 'day').format('YYYY-MM-DD');
        const rawDateQuery = typeof req.query.date === 'string' ? req.query.date.trim() : null;
        let selectedDate = todayDate;
        if (rawDateQuery === 'all') {
            selectedDate = 'all';
        }
        else if (rawDateQuery === 'today') {
            selectedDate = todayDate;
        }
        else if (rawDateQuery === 'yesterday') {
            selectedDate = yesterdayDate;
        }
        else if (rawDateQuery && /^\d{4}-\d{2}-\d{2}$/.test(rawDateQuery)) {
            selectedDate = rawDateQuery;
        }
        const isDateAll = selectedDate === 'all';
        const effectiveDate = isDateAll ? todayDate : selectedDate;
        const activeDayjs = dayjs_1.default.tz(effectiveDate, env_1.env.APP_TIMEZONE || 'Africa/Nairobi');
        const prevDate = activeDayjs.subtract(1, 'day').format('YYYY-MM-DD');
        const nextDate = activeDayjs.add(1, 'day').format('YYYY-MM-DD');
        const isNextDisabled = !isDateAll && effectiveDate >= todayDate;
        const isFilteringToday = !isDateAll && effectiveDate === todayDate;
        const isFilteringYesterday = !isDateAll && effectiveDate === yesterdayDate;
        const todayDisplayShort = nairobiNow.format('D MMM');
        const yesterdayDisplayShort = nairobiNow.subtract(1, 'day').format('D MMM');
        let activeDateDisplay = 'Today (' + todayDisplayShort + ')';
        if (isDateAll) {
            activeDateDisplay = 'All Logs';
        }
        else if (isFilteringToday) {
            activeDateDisplay = 'Today (' + todayDisplayShort + ')';
        }
        else if (isFilteringYesterday) {
            activeDateDisplay = 'Yesterday (' + yesterdayDisplayShort + ')';
        }
        else {
            activeDateDisplay = activeDayjs.format('D MMM YYYY');
        }
        const prevDateLabel = prevDate === yesterdayDate ? 'Yesterday' : dayjs_1.default.tz(prevDate, env_1.env.APP_TIMEZONE || 'Africa/Nairobi').format('D MMM');
        const prevDateShortLabel = prevDate === yesterdayDate ? 'Yesterday' : dayjs_1.default.tz(prevDate, env_1.env.APP_TIMEZONE || 'Africa/Nairobi').format('D MMM');
        const nextDateLabel = nextDate === todayDate ? 'Today' : dayjs_1.default.tz(nextDate, env_1.env.APP_TIMEZONE || 'Africa/Nairobi').format('D MMM');
        const nextDateShortLabel = nextDate === todayDate ? 'Today' : dayjs_1.default.tz(nextDate, env_1.env.APP_TIMEZONE || 'Africa/Nairobi').format('D MMM');
        // Ensure pending MO board requirements stay up to date with Odoo (debounced by lastSyncTimestamp)
        void (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(Boolean(isRefresh)).catch(() => null);
        const searchQuery = String(req.query.q || '').trim();
        const [settings, stockMirror, recentIntakeRows, pendingProcesses, customers, dateCounts] = await Promise.all([
            (0, repositories_1.getSettings)(),
            (0, stockMirrorService_1.getStockMirrorForPage)(isRefresh),
            (0, repositories_1.getRecentBoardIntakeQueueEntries)(boardLogPageSize + 1, (boardLogPage - 1) * boardLogPageSize, selectedDate, searchQuery || undefined),
            (0, repositories_1.getPendingShopFloorProcesses)({ status: 'pending' }),
            (0, customerMirrorService_1.getCustomersForPage)(500),
            (0, repositories_1.getBoardIntakeQueueDateCounts)(todayDate, yesterdayDate, selectedDate),
        ]);
        const { todayLogsCount, yesterdayLogsCount, selectedDateLogsCount } = dateCounts;
        const hasNextBoardLogPage = recentIntakeRows.length > boardLogPageSize;
        const recentIntakes = recentIntakeRows.slice(0, boardLogPageSize);
        const products = stockMirror.products;
        const optimisticSyncs = activeOptimisticBoardIntakes();
        const activeQueueSyncs = recentIntakes.filter((row) => row.status === 'processing' || row.status === 'pending');
        // Format local stock alerts strictly from pending processes in MySQL (single source of truth)
        const localStockAlerts = pendingProcesses.map((p) => {
            const pPartner = String(p.partner_name || '').trim().toLowerCase();
            const pProduct = String(p.product_name || '').trim().toLowerCase();
            const matchingSync = optimisticSyncs.find((s) => (s.partnerId === p.partner_id ||
                s.customerName.trim().toLowerCase() === pPartner) &&
                (s.productId === p.product_id ||
                    s.productName.toLowerCase().includes(pProduct) ||
                    pProduct.includes(s.productName.toLowerCase()))) ||
                activeQueueSyncs.find((q) => String(q.customer_name || '').trim().toLowerCase() === pPartner &&
                    (String(q.product_name || '').toLowerCase().includes(pProduct) ||
                        pProduct.includes(String(q.product_name || '').toLowerCase())));
            // If p.qty_missing > 0, this row represents an active UNLOGGED balance requirement.
            // Any logged quantity was already applied in MySQL, leaving p.qty_missing as the remaining needed count.
            // Therefore, the unlogged balance of p.qty_missing boards is NOT syncing - it is an active unlogged card!
            // An alert item is only "isSyncing" (locked) if there is NO remaining unlogged quantity (qty_missing <= 0).
            const hasUnloggedBalance = Number(p.qty_missing || 0) > 0;
            const isSyncing = !hasUnloggedBalance && Boolean(matchingSync);
            let resolvedClient = p.partner_name && p.partner_name !== 'Unknown Customer' ? p.partner_name.trim() : '';
            if (!resolvedClient && p.partner_id) {
                const matchingCustomer = (customers || []).find((c) => c.id === p.partner_id || c.partner_id === p.partner_id);
                if (matchingCustomer?.name) {
                    resolvedClient = matchingCustomer.name.trim();
                }
            }
            if (!resolvedClient && p.origin) {
                resolvedClient = p.origin.trim();
            }
            return {
                moName: p.mo_name,
                product: p.product_name,
                component: p.product_name,
                qtyNeeded: p.qty_missing,
                totalNeeded: p.qty_needed,
                qtyReserved: p.qty_reserved,
                client: resolvedClient || p.partner_name || 'No Client',
                moId: p.mo_id,
                confirmedAt: null,
                overdueDays: 0,
                partnerId: p.partner_id || null,
                productId: p.product_id || null,
                isSyncing,
                syncingQty: matchingSync ? Number(matchingSync.quantity || matchingSync.qty || 0) : undefined,
                isMoClosed: Boolean(p.is_mo_closed),
            };
        });
        // If local table is empty on first boot, kick off initial sync in background
        if (!pendingProcesses.length && !isRefresh) {
            void (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(false).catch(() => null);
        }
        // Compute "Recheck Type" / "Recheck Color" hints between pending board requests and active board logs.
        // Include BOTH pending and loaded processes so already-fulfilled boards are recognized as expected!
        const [pendingClientProcesses, loadedClientProcesses] = await Promise.all([
            (0, repositories_1.getPendingShopFloorProcesses)({ status: 'pending' }).catch(() => pendingProcesses),
            (0, repositories_1.getPendingShopFloorProcesses)({ status: 'loaded' }).catch(() => []),
        ]);
        const allClientProcesses = [...pendingClientProcesses, ...loadedClientProcesses];
        const boardRecheckHints = (0, boardProductClassifier_2.computeBoardRecheckHints)({
            expectedRequirements: allClientProcesses.map((p) => ({
                key: `${p.mo_id}:${p.product_id}`,
                partnerId: p.partner_id || null,
                clientName: p.partner_name || null,
                productId: p.product_id || null,
                productName: p.product_name || '',
                isFulfilled: p.status === 'loaded' || Number(p.qty_missing || 0) <= 0,
            })),
            loggedBoards: recentIntakes.map((l) => ({
                id: String(l.id),
                partnerId: l.partner_id || null,
                clientName: l.customer_name || null,
                productId: l.product_id || null,
                productName: l.product_name || '',
                isReverted: Boolean(l.reverted_at) || String(l.status || '') === 'reverted',
                hasVerifiedMatch: Boolean(l.is_purchase) || Boolean(String(l.purchase_order_reference || '').trim()),
            })),
        });
        const annotatedStockAlerts = localStockAlerts.map((alert) => {
            const hint = boardRecheckHints.byExpectedKey[`${alert.moId}:${alert.productId}`] || null;
            return hint ? { ...alert, recheckHint: hint } : alert;
        });
        const isShopFloorAdmin = canManageShopFloor(req);
        const canViewRequiredBoardCount = (0, helpers_1.canUserViewRequiredBoardCount)(req.authUser?.email, settings.stock);
        const hiddenBoardCountEmails = (0, helpers_1.normalizeHiddenBoardCountEmails)(settings.stock?.hideRequiredBoardCountEmails);
        const boardCountUsers = isShopFloorAdmin
            ? (await (0, repositories_1.getApprovedAuthUsers)().catch(() => []))
                .filter((u) => u && Boolean(u.active) && u.email)
                .map((u) => ({
                email: u.email.trim().toLowerCase(),
                name: u.odooEmployeeName || (0, userIdentityService_1.emailDisplayName)(u.email) || u.email,
                role: u.role,
            }))
            : [];
        res.render('shop-floor-boards', {
            pageTitle: 'Board Intake & Auto-Reserve',
            appName: 'SHOP FLOOR',
            pwaManifest: '/public/shop-floor/manifest.webmanifest',
            pwaAppName: 'SHOP FLOOR',
            pwaThemeColor: '#714B67',
            pwaFavicon: '/public/icons/odoo-shop-floor-192.png',
            pwaIcon512: '/public/icons/odoo-shop-floor-512.png',
            pwaSkipRootSw: true,
            products,
            stockMirror,
            recentIntakes,
            searchQuery,
            boardLogPage,
            hasNextBoardLogPage,
            stockAlerts: annotatedStockAlerts,
            recheckHintsByLogId: boardRecheckHints.byLogId,
            canViewRequiredBoardCount,
            isShopFloorAdmin,
            boardCountUsers,
            hiddenBoardCountEmails,
            boardLogEmail: (0, helpers_1.normalizeBoardLogRecipients)(settings.stock?.boardLogNotificationEmail),
            customers,
            selectedDate,
            todayDate,
            yesterdayDate,
            prevDate,
            nextDate,
            isNextDisabled,
            isFilteringToday,
            isFilteringYesterday,
            isDateAll,
            activeDateDisplay,
            todayDisplayShort,
            yesterdayDisplayShort,
            prevDateLabel,
            prevDateShortLabel,
            nextDateLabel,
            nextDateShortLabel,
            todayLogsCount,
            yesterdayLogsCount,
            selectedDateLogsCount,
            authUser: req.authUser,
            csrfToken: req.csrfToken || null,
            message: typeof req.query.message === 'string' ? req.query.message : null,
            error: typeof req.query.error === 'string' ? req.query.error : null,
            intakeResult: typeof req.query.intakeResult === 'string'
                ? (() => { try {
                    return JSON.parse(req.query.intakeResult);
                }
                catch {
                    return null;
                } })()
                : null,
        });
    }
    catch (err) {
        res.status(500).render('error', {
            pageTitle: 'Board Intake Error',
            errorMessage: err instanceof Error ? err.message : 'Could not load board intake page.',
            details: [],
            csrfToken: req.csrfToken || null,
        });
    }
});
/**
 * GET /shop-floor/boards/requirements — Fetch pending board component requirements for a customer's MOs.
 * Reads directly from local MySQL (<2ms) and falls back to Odoo if cold.
 */
router.get('/shop-floor/boards/requirements', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
    }
    const partnerId = Number(req.query.partner_id);
    if (!partnerId) {
        res.status(400).json({ error: 'Missing partner_id' });
        return;
    }
    if (partnerId === 350) {
        res.json([]);
        return;
    }
    try {
        // 1. Query local-first from MySQL (strictly excluding URBAN VIBE 2 and VA prefix)
        const rawLocalPending = await (0, repositories_1.getPendingShopFloorProcesses)({ partnerId, status: 'pending' });
        const localPending = rawLocalPending.filter((p) => !String(p.mo_name || '').toUpperCase().startsWith('VA/') && String(p.partner_name || '').toUpperCase() !== 'URBAN VIBE 2');
        if (localPending.length > 0) {
            const reqMap = new Map();
            for (const p of localPending) {
                const key = `${p.mo_id}_${p.product_id}`;
                const existing = reqMap.get(key);
                if (existing) {
                    existing.qtyNeeded += Number(p.qty_needed || 0);
                    existing.qtyReserved += Number(p.qty_reserved || 0);
                    existing.qtyMissing += Number(p.qty_missing || 0);
                }
                else {
                    reqMap.set(key, {
                        moId: p.mo_id,
                        moName: p.mo_name,
                        origin: p.origin,
                        productId: p.product_id,
                        productName: p.product_name,
                        qtyNeeded: Number(p.qty_needed || 0),
                        qtyReserved: Number(p.qty_reserved || 0),
                        qtyMissing: Number(p.qty_missing || 0),
                    });
                }
            }
            const requirements = Array.from(reqMap.values()).filter((r) => r.qtyMissing > 0 && !String(r.moName || '').toUpperCase().startsWith('VA/'));
            void (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(false).catch(() => null);
            res.json(requirements);
            return;
        }
        // 2. If no local records found for this partner yet (cold cache), fallback to Odoo and trigger background sync
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const requirements = (await client.getCustomerBoardRequirements(partnerId)).filter((r) => !String(r.moName || '').toUpperCase().startsWith('VA/'));
        void (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(false).catch(() => null);
        res.json(applyOptimisticBoardIntakes(partnerId, requirements));
    }
    catch (err) {
        console.error('[shopFloorRouter] Failed to fetch board requirements:', err);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});
/**
 * GET /shop-floor/sync-mos — On-demand background sync trigger for new MO board requirements.
 */
router.get('/shop-floor/sync-mos', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ ok: false, error: 'Unauthorized' });
        return;
    }
    const result = await (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true);
    res.json(result);
});
/**
 * POST /api/webhooks/odoo/mo — Instant webhook for MO updates from Odoo.
 */
router.post('/api/webhooks/odoo/mo', async (_req, res) => {
    void (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true).catch(() => null);
    res.json({ ok: true, message: 'MO sync initiated' });
});
/**
 * Workflow:
 * 1. Add boards to stock (inventory adjustment)
 * 2. Find MOs needing this board for this client (no PO covering it)
 * 3. Call action_assign to reserve stock on those MOs
 * 4. Redirect with detailed result
 */
/**
 * GET /shop-floor/partners/search - Search partner/client records directly from MySQL mirror table (<5ms).
 */
router.get('/shop-floor/partners/search', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ ok: false, results: [] });
        return;
    }
    try {
        const query = typeof req.query.q === 'string' ? req.query.q : '';
        const results = await (0, customerMirrorService_1.searchCustomers)(query, 100);
        res.setHeader('Cache-Control', 'no-store');
        res.json({
            ok: true,
            query,
            results,
        });
    }
    catch (err) {
        console.error('[shopFloorRouter] Failed to search partner records from MySQL:', err);
        res.status(500).json({ ok: false, results: [] });
    }
});
router.get('/shop-floor/partners/similar', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ ok: false, similar: [] });
        return;
    }
    try {
        const partnerId = Number(req.query.partnerId || req.query.partner_id || 0);
        const name = String(req.query.name || '').trim();
        if (!name) {
            res.json({ ok: true, similar: [] });
            return;
        }
        const catalog = await (0, repositories_3.getCustomerPartnerMirror)(2000);
        const similar = (0, similarClientNameService_1.findSimilarClientPartners)({ partnerId, name }, catalog, 8);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, selected: { partnerId, name }, similar });
    }
    catch (err) {
        res.status(500).json({ ok: false, similar: [] });
    }
});
router.post('/shop-floor/boards/transfer-client', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ ok: false, error: 'Please sign in first.' });
        return;
    }
    const rawIds = Array.isArray(req.body?.entryIds)
        ? req.body.entryIds
        : typeof req.body?.entryIds === 'string'
            ? req.body.entryIds.split(',')
            : [];
    const entryIds = rawIds.map((id) => String(id || '').trim()).filter(Boolean);
    const targetPartnerId = Number(req.body?.targetPartnerId || req.body?.partner_id || 0);
    const targetCustomerName = String(req.body?.targetCustomerName || req.body?.partner_name || '').trim();
    const actor = req.viewingAsUser || req.authUser;
    const transferredBy = String(actor?.displayName || actor?.email || 'Shop Floor').trim();
    if (!entryIds.length) {
        res.status(400).json({ ok: false, error: 'Select at least one board log to transfer.' });
        return;
    }
    if (!targetPartnerId || targetPartnerId <= 0) {
        res.status(400).json({ ok: false, error: 'Please select a valid destination client.' });
        return;
    }
    try {
        const result = await (0, boardIntakeSyncService_1.transferBoardIntakeEntriesToClient)({
            entryIds,
            targetPartnerId,
            targetCustomerName,
            transferredBy,
        });
        res.json({
            ok: true,
            ...result,
            message: `Transferred ${result.transferredCount} board log${result.transferredCount === 1 ? '' : 's'} to ${result.targetCustomerName}.`,
        });
    }
    catch (err) {
        res.status(400).json({
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to transfer board logs.',
        });
    }
});
async function handleAdvanceMo(req, res) {
    const wantsJson = req.get('accept')?.includes('application/json');
    if (!req.authUser) {
        if (wantsJson) {
            res.status(401).json({
                ok: false,
                code: 'session_expired',
                message: 'Your session has expired. Sign in again, then retry this job.',
                loginUrl: '/login?next=%2Fshop-floor',
            });
            return;
        }
        res.redirect('/login');
        return;
    }
    const moId = Number(req.params.id || req.body.moId || req.body.workOrderId || req.body.id);
    const action = req.body.action === 'finish' ? 'finish' : 'start';
    if (!Number.isFinite(moId) || moId <= 0) {
        if (wantsJson) {
            res.status(400).json({ ok: false, message: 'Invalid manufacturing order.' });
            return;
        }
        res.redirect('/shop-floor?error=' + encodeURIComponent('Invalid manufacturing order.') + '#manufacturing-orders');
        return;
    }
    try {
        const viewedEmail = getViewedUserEmail(req);
        const employee = await resolveShopFloorEmployeeRecord(viewedEmail);
        const actorName = employee?.name || req.authUser?.displayName || req.authUser?.email || (0, userIdentityService_1.emailDisplayName)(viewedEmail) || 'Operator';
        const employeeId = employee?.id;
        if (!employeeId || !Number.isSafeInteger(employeeId) || employeeId <= 0) {
            const msg = 'Your account is not linked to a valid Odoo employee. Ask an administrator to link your account before starting or finishing work orders.';
            if (wantsJson) {
                res.status(403).json({ ok: false, code: 'employee_not_linked', action, moId, message: msg });
                return;
            }
            res.redirect('/shop-floor?error=' + encodeURIComponent(msg) + '#manufacturing-orders');
            return;
        }
        const isResuming = exports.manuallyPausedMoIds.has(moId);
        const targetState = action === 'finish' ? 'done' : 'progress';
        // Validate workcenter permission (and stock availability when not resuming) before responding
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const [permCheck, stockCheck] = await Promise.all([
            client.checkManufacturingOrderWorkcenterPermission(moId, action, employeeId),
            (!isResuming || action === 'finish') ? client.checkManufacturingOrderStockAvailability(moId) : Promise.resolve(null),
        ]);
        if (!permCheck.allowed) {
            const permMsg = permCheck.message || 'You are not assigned to this work center in Odoo.';
            if (wantsJson) {
                res.status(403).json({
                    ok: false,
                    code: permCheck.code || 'workcenter_not_allowed',
                    action,
                    moId,
                    message: permMsg,
                });
                return;
            }
            res.redirect('/shop-floor?error=' + encodeURIComponent(permMsg) + '#manufacturing-orders');
            return;
        }
        if (stockCheck && !stockCheck.isFullyAvailable) {
            if (stockCheck.hasMissingBoards) {
                // Run pending PO auto-approval asynchronously in the background so operator gets instant feedback
                void (async () => {
                    try {
                        const procurement = await client.getManufacturingOrderBoardProcurement(moId);
                        const pendingPurchaseOrders = procurement.purchaseOrders.filter((po) => ['draft', 'sent', 'to approve'].includes(po.state));
                        if (pendingPurchaseOrders.length) {
                            await client.approvePurchaseOrdersForShopFloor(pendingPurchaseOrders);
                        }
                    }
                    catch (_) { }
                })();
            }
            const missingSummary = stockCheck.missingComponents
                .slice(0, 5)
                .map((c) => `${c.productName} (Need ${c.missingQty} ${c.uom})`)
                .join(', ') + (stockCheck.missingComponents.length > 5 ? ` and ${stockCheck.missingComponents.length - 5} more` : '');
            const actionVerb = action === 'finish' ? 'finish or close' : 'start';
            const message = `Cannot ${actionVerb} ${stockCheck.moName}: Missing required components in stock (${missingSummary}). Add or receive the required stock before proceeding.`;
            let redirectTo = '/shop-floor';
            if (stockCheck.hasMissingBoards) {
                redirectTo = `/shop-floor/boards?message=${encodeURIComponent(message)}`;
            }
            else if (stockCheck.hasMissingHardware) {
                redirectTo = `/shop-floor/receipts?message=${encodeURIComponent(message)}`;
            }
            if (wantsJson) {
                res.status(409).json({
                    ok: false,
                    code: 'stock_missing',
                    action,
                    moId,
                    moName: stockCheck.moName,
                    message,
                    missingComponents: stockCheck.missingComponents,
                    hasMissingBoards: stockCheck.hasMissingBoards,
                    hasMissingHardware: stockCheck.hasMissingHardware,
                    redirectTo,
                });
                return;
            }
            res.redirect(redirectTo);
            return;
        }
        // Stock check passed or resuming: Respond instantly for zero-wait operator feedback (<15ms)
        await optimisticallyUpdateSharedWorkOrderState(moId, targetState, actorName, viewedEmail);
        exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
        const message = action === 'finish'
            ? 'Current operation finished.'
            : isResuming
                ? `Manufacturing operation resumed.`
                : `Manufacturing operation started for ${actorName}.`;
        if (wantsJson) {
            res.setHeader('Cache-Control', 'no-store');
            res.json({
                ok: true,
                state: targetState,
                message,
                employeeName: actorName,
            });
        }
        else {
            res.redirect('/shop-floor?message=' + encodeURIComponent(message) + '#manufacturing-orders');
        }
        // Execute Odoo work order transition asynchronously in background
        void (async () => {
            try {
                const settings = await (0, repositories_1.getSettings)();
                const client = new odooClient_1.OdooClient(settings.odoo);
                const advanceResult = await client.advanceManufacturingOrder(moId, action, employeeId, stockCheck || undefined);
                if (action === 'finish') {
                    await (0, clientBoardBalanceService_1.recordMoCloseBoardBalanceAudit)(client, moId, actorName).catch((balErr) => {
                        console.warn(`[ShopFloor] Board balance audit on MO ${moId} close warning:`, balErr);
                    });
                }
                await logOperatorMoChatterNote(client, moId, isResuming ? 'resume' : action, actorName);
                await optimisticallyUpdateSharedWorkOrderState(moId, targetState, actorName, viewedEmail);
                const sharedMoEntry = exports.shopFloorCache.getEntry('shop-floor:shared-work-orders:v1');
                if (sharedMoEntry) {
                    sharedMoEntry.freshUntil = 0;
                }
                exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
                await (0, logService_1.logEvent)('info', `Shop Floor: work order ${action}`, {
                    moId,
                    action,
                    isResuming,
                    operatorName: actorName,
                    operatorId: employeeId || null,
                    operatorEmail: viewedEmail || null,
                }).catch(() => undefined);
                const operatorTrackingWarning = action === 'start'
                    && advanceResult
                    && typeof advanceResult === 'object'
                    && 'operatorLinked' in advanceResult
                    && !advanceResult.operatorLinked
                    ? 'The job is In Progress in Odoo, but Odoo did not allow this app to update the employee tracking field.'
                    : null;
                if (operatorTrackingWarning) {
                    void (0, logService_1.logEvent)('warn', 'Odoo work order started without employee tracking attribution', {
                        moId,
                        employeeId,
                        employeeName: actorName,
                        operatorEmail: viewedEmail,
                    });
                }
            }
            catch (bgErr) {
                void (0, logService_1.logEvent)('error', 'Background advanceManufacturingOrder failed in Odoo', {
                    moId,
                    action,
                    operatorEmail: viewedEmail,
                    error: bgErr instanceof Error ? bgErr.message : String(bgErr),
                });
            }
        })();
        return;
    }
    catch (err) {
        const message = err instanceof Error ? err.message : 'Could not update the manufacturing order.';
        void (0, logService_1.logEvent)('error', 'Shop Floor manufacturing-order action failed in Odoo', {
            moId,
            action,
            operatorEmail: getViewedUserEmail(req),
            error: message,
        });
        if (err?.code === 'stock_missing') {
            const stockAvailability = err.stockAvailability;
            if (wantsJson) {
                res.status(409).json({
                    ok: false,
                    code: 'stock_missing',
                    action,
                    moId,
                    moName: stockAvailability?.moName || 'Manufacturing Order',
                    message,
                    missingComponents: stockAvailability?.missingComponents || [],
                    hasMissingBoards: stockAvailability?.hasMissingBoards ?? false,
                    hasMissingHardware: stockAvailability?.hasMissingHardware ?? false,
                });
                return;
            }
        }
        const permissionDenied = /access denied|access error|not allowed|permission|forbidden/i.test(message);
        if (wantsJson) {
            res.status(permissionDenied ? 403 : 500).json({
                ok: false,
                code: permissionDenied ? 'permission_denied' : 'odoo_error',
                message,
            });
            return;
        }
        res.redirect('/shop-floor?error=' + encodeURIComponent(message) + '#manufacturing-orders');
    }
}
async function handlePauseMo(req, res) {
    const wantsJson = req.get('accept')?.includes('application/json');
    if (!req.authUser) {
        if (wantsJson) {
            res.status(401).json({ ok: false, code: 'session_expired', message: 'Your session has expired.' });
            return;
        }
        res.redirect('/login');
        return;
    }
    const moId = Number(req.params.id || req.body.moId || req.body.workOrderId || req.body.id);
    const createBackorder = String(req.body.createBackorder || 'true') === 'true';
    const qtyProduced = Number(req.body.qtyProduced || 0);
    if (!Number.isFinite(moId) || moId <= 0) {
        if (wantsJson) {
            res.status(400).json({ ok: false, message: 'Invalid manufacturing order.' });
            return;
        }
        res.redirect('/shop-floor?error=' + encodeURIComponent('Invalid manufacturing order.') + '#manufacturing-orders');
        return;
    }
    const currentSync = getActiveWorkOrderSync(moId);
    if (currentSync) {
        const msg = `Work order ${moId} is currently syncing ${currentSync.action.toUpperCase()} with Odoo in locked mode. Please wait a moment.`;
        if (wantsJson) {
            res.status(409).json({ ok: false, code: 'sync_in_progress', syncLocked: true, moId, message: msg });
            return;
        }
        res.redirect('/shop-floor?error=' + encodeURIComponent(msg) + '#manufacturing-orders');
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const viewedEmail = getViewedUserEmail(req);
        const employee = await resolveShopFloorEmployeeRecord(viewedEmail, client);
        const actorName = employee?.name || req.authUser?.displayName || req.authUser?.email || (0, userIdentityService_1.emailDisplayName)(viewedEmail) || 'Supervisor';
        const employeeId = employee?.id;
        exports.inFlightWorkOrderSyncs.set(moId, {
            moId,
            action: 'pause',
            targetState: 'paused',
            operatorId: employeeId,
            operatorName: actorName,
            startedAt: Date.now(),
        });
        await optimisticallyUpdateSharedWorkOrderState(moId, 'paused', actorName, viewedEmail);
        exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
        if (wantsJson) {
            res.json({
                ok: true,
                state: 'paused',
                syncLocked: true,
                message: 'Manufacturing order paused successfully.',
            });
        }
        else {
            res.redirect('/shop-floor?message=' + encodeURIComponent('Manufacturing order paused successfully.') + '#manufacturing-orders');
        }
        // Execute pause in background
        void (async () => {
            try {
                await client.pauseManufacturingOrder(moId, { createBackorder, qtyProduced }, employeeId);
                await logOperatorMoChatterNote(client, moId, 'pause', actorName);
                await optimisticallyUpdateSharedWorkOrderState(moId, 'paused', actorName, viewedEmail);
                const sharedMoEntry = exports.shopFloorCache.getEntry('shop-floor:shared-work-orders:v1');
                if (sharedMoEntry) {
                    sharedMoEntry.freshUntil = 0;
                }
                exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
                await (0, logService_1.logEvent)('info', 'Manufacturing order paused', {
                    moId,
                    actor: actorName,
                    operatorId: employeeId || null,
                    operatorEmail: viewedEmail || null,
                    createBackorder,
                });
            }
            catch (bgErr) {
                void (0, logService_1.logEvent)('error', 'Background pauseManufacturingOrder failed in Odoo', {
                    moId,
                    error: bgErr instanceof Error ? bgErr.message : String(bgErr),
                });
            }
            finally {
                setTimeout(() => {
                    exports.inFlightWorkOrderSyncs.delete(moId);
                }, 4000);
            }
        })();
        return;
    }
    catch (err) {
        exports.inFlightWorkOrderSyncs.delete(moId);
        const message = err instanceof Error ? err.message : 'Could not pause the manufacturing order.';
        void (0, logService_1.logEvent)('error', 'Shop Floor manufacturing-order pause failed in Odoo', {
            moId,
            operatorEmail: getViewedUserEmail(req),
            error: message,
        });
        if (wantsJson) {
            res.status(500).json({ ok: false, message });
            return;
        }
        res.redirect('/shop-floor?error=' + encodeURIComponent(message) + '#manufacturing-orders');
    }
}
router.post('/shop-floor/work-order/:id/advance', handleAdvanceMo);
router.post('/shop-floor', async (req, res) => {
    const moId = Number(req.body.moId || req.body.workOrderId || req.body.id);
    const action = req.body.action;
    if (Number.isFinite(moId) && moId > 0) {
        req.params.id = String(moId);
        if (action === 'pause') {
            return handlePauseMo(req, res);
        }
        if (action === 'start' || action === 'finish') {
            return handleAdvanceMo(req, res);
        }
    }
    const wantsJson = req.get('accept')?.includes('application/json');
    if (wantsJson) {
        res.json({ ok: true, redirectTo: '/shop-floor' });
        return;
    }
    res.redirect('/shop-floor');
});
// Shop Floor path aliases to ensure operators never hit 404
router.get('/shopfloor', (_req, res) => res.redirect(301, '/shop-floor'));
router.get('/shop_floor', (_req, res) => res.redirect(301, '/shop-floor'));
router.get('/shop', (_req, res) => res.redirect(301, '/shop-floor'));
router.post('/shopfloor', (_req, res) => res.redirect(307, '/shop-floor'));
router.post('/shop_floor', (_req, res) => res.redirect(307, '/shop-floor'));
router.get('/shop-floor/work-order/:id/stock-check', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ ok: false, code: 'session_expired', message: 'Your session has expired.' });
        return;
    }
    const moId = Number(req.params.id);
    if (!Number.isFinite(moId) || moId <= 0) {
        res.status(400).json({ ok: false, message: 'Invalid manufacturing order.' });
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        const stockCheck = await client.checkManufacturingOrderStockAvailability(moId);
        res.json({
            ok: true,
            ...stockCheck,
        });
    }
    catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to check stock availability in Odoo.';
        res.status(500).json({ ok: false, message });
    }
});
router.get('/shop-floor/work-order/:id/pause', (req, res) => {
    res.redirect('/shop-floor#manufacturing-orders');
});
router.post('/shop-floor/work-order/:id/pause', handlePauseMo);
router.get('/shop-floor/operators/weekly-report.pdf', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).send('Administrator access required.');
        return;
    }
    try {
        const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined;
        const toDate = typeof req.query.toDate === 'string' ? req.query.toDate : undefined;
        const forceRefresh = req.query.refresh === 'true';
        const { pdf, filename, fromCache } = await (0, weeklyShopFloorReportService_1.getOrBuildWeeklyShopFloorReportPdf)({ fromDate, toDate }, { forceRefresh });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('X-Report-Cached', fromCache ? 'HIT' : 'MISS');
        res.send(pdf);
    }
    catch (error) {
        res.status(500).send(error instanceof Error ? error.message : 'Could not generate report.');
    }
});
router.post('/shop-floor/operators/send-weekly-report', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).send('Administrator access required.');
        return;
    }
    try {
        const sendMode = String(req.body.sendMode || 'all');
        const recipientEmail = String(req.body.recipientEmail || '').trim().toLowerCase();
        if (sendMode === 'entered' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
            res.redirect(`/shop-floor/operators?error=${encodeURIComponent('Enter a valid recipient email address.')}`);
            return;
        }
        const recipients = sendMode === 'entered'
            ? await (0, weeklyShopFloorReportService_1.sendWeeklyShopFloorReport)([recipientEmail], false)
            : await (0, weeklyShopFloorReportService_1.sendWeeklyShopFloorReport)();
        res.redirect(`/shop-floor/operators?message=${encodeURIComponent(`Report sent to ${recipients.join(', ')}.`)}`);
    }
    catch (error) {
        res.redirect(`/shop-floor/operators?error=${encodeURIComponent(error instanceof Error ? error.message : 'Could not send report.')}`);
    }
});
router.get('/shop-floor/operators/:id/profile-report.pdf', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).send('Administrator access required.');
        return;
    }
    const operatorId = Number(req.params.id);
    if (!Number.isSafeInteger(operatorId) || operatorId <= 0) {
        res.status(400).send('Invalid operator ID.');
        return;
    }
    try {
        const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined;
        const toDate = typeof req.query.toDate === 'string' ? req.query.toDate : undefined;
        const profile = await (0, operatorProfileReportService_1.buildOperatorProfileReport)(operatorId, { fromDate, toDate });
        const { pdf, filename } = await (0, operatorProfileReportService_1.renderOperatorProfilePdf)(profile);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(pdf);
    }
    catch (error) {
        res.status(500).send(error instanceof Error ? error.message : 'Could not generate operator profile report.');
    }
});
router.post('/shop-floor/operators/:id/send-profile-report', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).send('Administrator access required.');
        return;
    }
    const operatorId = Number(req.params.id);
    if (!Number.isSafeInteger(operatorId) || operatorId <= 0) {
        res.redirect(`/shop-floor/operators?error=${encodeURIComponent('Invalid operator ID.')}`);
        return;
    }
    try {
        const recipientEmail = String(req.body?.recipientEmail || operatorProfileReportService_1.LEOIVARD_REPORT_EMAIL).trim().toLowerCase();
        const fromDate = typeof req.body?.fromDate === 'string' ? req.body.fromDate : undefined;
        const toDate = typeof req.body?.toDate === 'string' ? req.body.toDate : undefined;
        const { profile, recipient } = await (0, operatorProfileReportService_1.sendOperatorProfileReport)(operatorId, recipientEmail, { fromDate, toDate });
        res.redirect(`/shop-floor/operators?message=${encodeURIComponent(`${profile.operator.name}'s mastery profile (${profile.overallMasteryScore}% · ${profile.masteryTier}) emailed to ${recipient}.`)}`);
    }
    catch (error) {
        res.redirect(`/shop-floor/operators?error=${encodeURIComponent(error instanceof Error ? error.message : 'Could not send operator profile report.')}`);
    }
});
router.post('/shop-floor/operators/send-all-profile-reports', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).send('Administrator access required.');
        return;
    }
    try {
        const recipientEmail = String(req.body?.recipientEmail || operatorProfileReportService_1.LEOIVARD_REPORT_EMAIL).trim().toLowerCase();
        const fromDate = typeof req.body?.fromDate === 'string' ? req.body.fromDate : undefined;
        const toDate = typeof req.body?.toDate === 'string' ? req.body.toDate : undefined;
        const result = await (0, operatorProfileReportService_1.sendAllOperatorProfileReports)(recipientEmail, { fromDate, toDate });
        res.redirect(`/shop-floor/operators?message=${encodeURIComponent(`Sent ${result.attachmentCount} operator mastery profile PDFs to ${result.recipient}.`)}`);
    }
    catch (error) {
        res.redirect(`/shop-floor/operators?error=${encodeURIComponent(error instanceof Error ? error.message : 'Could not send operator profile reports.')}`);
    }
});
router.post('/shop-floor/features', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).send('Only administrators can manage Shop Floor apps.');
        return;
    }
    const flags = SHOP_FLOOR_FEATURE_KEYS.reduce((result, key) => {
        result[key] = req.body[key] === 'on';
        return result;
    }, {});
    await (0, repositories_1.saveShopFloorFeatureFlags)(flags);
    exports.shopFloorCache.clear();
    await (0, logService_1.logEvent)('info', 'Shop Floor app availability updated', { updatedBy: req.authUser?.email, flags }).catch(() => undefined);
    res.redirect('/shop-floor?message=' + encodeURIComponent('Shop Floor apps updated.'));
});
router.post('/shop-floor/board-intake', async (req, res) => {
    const wantsJson = Boolean(req.xhr || req.headers.accept?.includes('application/json') || req.is('json'));
    if (!req.authUser) {
        if (wantsJson) {
            res.status(401).json({ ok: false, error: 'Please sign in first.' });
            return;
        }
        res.redirect('/login');
        return;
    }
    const { product_id, quantity, partner_id, pending_client } = req.body;
    const isPendingClient = pending_client === 'true' || pending_client === '1' || pending_client === 'on' || partner_id === '0' || partner_id === 'pending';
    if (!product_id || !quantity || (!partner_id && !isPendingClient)) {
        const errorMsg = 'Missing required fields: board type and quantity are required, and a client or "Pending Client Matching" must be selected.';
        if (wantsJson) {
            res.status(400).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent(errorMsg));
        return;
    }
    const productId = Number(product_id);
    const qty = Number(quantity);
    const partnerId = isPendingClient ? 0 : Number(partner_id);
    if (qty <= 0 || !Number.isFinite(qty) || !Number.isInteger(qty) || qty % 1 !== 0) {
        const errorMsg = 'Only full boards can be logged. Offcuts do not need logging.';
        if (wantsJson) {
            res.status(400).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent(errorMsg));
        return;
    }
    try {
        const productName = String(req.body.product_name || '').trim() || `Product #${productId}`;
        const customerName = isPendingClient
            ? 'Pending Client Matching'
            : (String(req.body.partner_name || '').trim() || `Client #${partnerId}`);
        const vehicleRegistration = String(req.body.vehicle_registration || '').trim().toUpperCase();
        const arrivalDate = String(req.body.arrival_date || '').trim();
        const arrivalTime = String(req.body.arrival_time || '').trim();
        const gate = String(req.body.gate || '').trim();
        const isPurchase = req.body.is_purchase === 'true' || req.body.is_purchase === '1' || req.body.is_purchase === 'on' || req.body.is_purchase === 'purchase' || req.body.source_type === 'purchase';
        const purchaseOrderReference = String(req.body.purchase_order_reference || '').trim() || null;
        const noBackorder = String(req.body.expecting_more || '').trim().toLowerCase() === 'false' ||
            req.body.no_backorder === 'true' ||
            req.body.no_backorder === '1' ||
            req.body.no_backorder === true;
        const actorName = req.authUser.displayName || req.authUser.email;
        const optimisticId = (0, crypto_1.randomUUID)();
        await (0, repositories_1.createBoardIntakeQueueEntry)({
            id: optimisticId, productId, productName, partnerId, customerName,
            quantity: qty, actorName, actorEmail: req.authUser.email,
            vehicleRegistration, arrivalDate, arrivalTime, gate,
            isPurchase, purchaseOrderReference: purchaseOrderReference || undefined,
            noBackorder,
        });
        await (0, stockMirrorService_1.recordOptimisticStockAddition)(productId, productName, qty);
        const moId = req.body.mo_id ? Number(req.body.mo_id) : undefined;
        const moName = req.body.mo_name ? String(req.body.mo_name).trim() : undefined;
        // Mark matching pending board requirements loaded in MySQL immediately (if client known)
        const updatedRequirements = partnerId > 0
            ? await (0, repositories_1.markPendingShopFloorProcessesLoaded)({
                partnerId,
                productId,
                customerName,
                productName,
                loadedBy: actorName,
                quantity: qty,
                moId,
                moName,
                noBackorder,
            })
            : [];
        optimisticBoardIntakes.push({ id: optimisticId, partnerId, productId, productName, customerName, quantity: qty, expiresAt: Date.now() + 10 * 60 * 1000 });
        exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
        void Promise.allSettled([
            (0, repositories_1.deleteShopFloorDashboardSnapshot)(),
            (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:shared-board-reg:'),
        ]).catch(() => { });
        const hasMoReq = updatedRequirements && updatedRequirements.length > 0;
        const totalNeeded = hasMoReq ? updatedRequirements.reduce((sum, r) => sum + Number(r.qty_needed || 0), 0) : null;
        const totalMissing = hasMoReq ? updatedRequirements.reduce((sum, r) => sum + Number(r.qty_missing || 0), 0) : null;
        const moNames = hasMoReq ? [...new Set(updatedRequirements.map((r) => r.mo_name).filter(Boolean))].join(', ') : '';
        const resolvedMoNames = moNames || (moName ? moName : '');
        const effectiveHasMoReq = hasMoReq || Boolean(moName);
        let partialSuffix = '';
        if (noBackorder) {
            partialSuffix = ` (No backorder — closed at ${qty} boards for ${resolvedMoNames || 'MO'})`;
        }
        else if (effectiveHasMoReq && totalNeeded != null && totalMissing != null) {
            if (totalMissing > 0) {
                partialSuffix = ` (Partial: ${qty} logged, balance ${totalMissing} of ${totalNeeded} needed for ${resolvedMoNames || 'MO'})`;
            }
            else {
                partialSuffix = ` (Complete: all ${totalNeeded} supplied for ${resolvedMoNames || 'MO'})`;
            }
        }
        else if (resolvedMoNames) {
            partialSuffix = ` (For ${resolvedMoNames})`;
        }
        const purchaseTypeBadge = isPurchase ? ' [Purchase]' : ' [Client Supply]';
        const clientDesc = isPendingClient ? ' [Pending Client Matching]' : ` for ${customerName}`;
        const syncDesc = isPendingClient
            ? 'Odoo warehouse inventory update is processing in the background. Client can be matched when known.'
            : 'Odoo synchronization and MO reservation are continuing in the background.';
        const successMessage = `Boards saved immediately: ${qty} x ${productName}${clientDesc}${purchaseTypeBadge}${partialSuffix}${vehicleRegistration ? ` (${vehicleRegistration})` : ''}. ${syncDesc}`;
        if (wantsJson) {
            res.json({
                ok: true,
                message: successMessage,
                item: {
                    id: optimisticId,
                    product_id: productId,
                    product_name: productName,
                    partner_id: partnerId,
                    customer_name: customerName,
                    quantity: qty,
                    vehicle_registration: vehicleRegistration,
                    arrival_date: arrivalDate,
                    arrival_time: arrivalTime,
                    gate,
                    is_purchase: isPurchase ? 1 : 0,
                    purchase_order_reference: purchaseOrderReference,
                    no_backorder: noBackorder ? 1 : 0,
                    actor_name: actorName,
                    actor_email: req.authUser.email,
                    status: 'pending',
                    created_at: new Date().toISOString(),
                },
                updatedRequirements: updatedRequirements || [],
                balanceRemaining: noBackorder ? 0 : totalMissing,
                totalNeeded,
            });
        }
        else {
            res.redirect('/shop-floor/boards?message=' + encodeURIComponent(successMessage));
        }
        void (async () => {
            if (isPendingClient) {
                // Notify Sharon and Candy that attention is required to help match these boards to a known client in Odoo
                await (0, boardIntakeEmailNotificationService_1.sendPendingClientMatchEmailNotification)({
                    boardIntakeId: optimisticId,
                    productName,
                    quantity: qty,
                    actorName,
                    actorEmail: req.authUser?.email || null,
                    vehicleRegistration,
                    arrivalTime,
                    gate,
                    arrivalDate,
                }).catch((mailErr) => {
                    console.warn('[ShopFloor] Pending client match email dispatch error:', mailErr);
                });
                return;
            }
            let effectiveIsPurchase = isPurchase;
            let effectivePoRef = purchaseOrderReference;
            // 1. Launch Odoo synchronization in background
            const syncPromise = (async () => {
                try {
                    const syncResult = await (0, boardIntakeSyncService_1.syncBoardIntakeEntry)(optimisticId);
                    const refreshed = await (0, repositories_1.getBoardIntakeQueueEntry)(optimisticId);
                    if (refreshed) {
                        effectiveIsPurchase = Boolean(refreshed.is_purchase);
                        effectivePoRef = refreshed.purchase_order_reference || null;
                    }
                    await (0, repositories_1.markPendingShopFloorProcessesLoaded)({
                        partnerId,
                        productId,
                        customerName,
                        productName,
                        loadedBy: actorName,
                        quantity: qty,
                        moId,
                        moName,
                        noBackorder,
                    }).catch(() => 0);
                    const optimisticIndex = optimisticBoardIntakes.findIndex((entry) => entry.id === optimisticId);
                    if (optimisticIndex >= 0)
                        optimisticBoardIntakes.splice(optimisticIndex, 1);
                    exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
                    await (0, logService_1.logEvent)('info', 'Board intake background MO reservation completed', {
                        productId, partnerId, quantity: qty,
                        matchingMoCount: syncResult.matchingMoCount || 0,
                    }).catch(() => undefined);
                }
                catch (syncErr) {
                    console.warn('[ShopFloor] Board intake sync background error:', syncErr);
                }
            })();
            // Wait at most 8 seconds for Odoo PO check before dispatching email so email is never held up by Odoo queue backlogs
            await Promise.race([
                syncPromise,
                new Promise((resolve) => setTimeout(resolve, 8000)),
            ]);
            // 2. Dispatch email alert (only for confirmed client intakes)
            await (0, boardIntakeEmailNotificationService_1.sendBoardIntakeEmailNotification)({
                boardIntakeId: optimisticId,
                customerName,
                productName,
                quantity: qty,
                actorName,
                actorEmail: req.authUser?.email || null,
                vehicleRegistration,
                arrivalTime,
                gate,
                arrivalDate,
                isPurchase: effectiveIsPurchase,
                purchaseOrderReference: effectivePoRef,
                moNames: resolvedMoNames || null,
                totalNeeded,
                totalMissing,
            });
        })();
        return;
    }
    catch (err) {
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent(err instanceof Error ? err.message : 'Failed to process board intake.'));
    }
});
/**
 * POST /shop-floor/boards/required-count-visibility — Admin setting to choose which users can view required board counts.
 */
router.post('/shop-floor/boards/required-count-visibility', async (req, res) => {
    const wantsJson = Boolean(req.xhr || req.headers.accept?.includes('application/json') || req.is('json'));
    if (!req.authUser) {
        if (wantsJson) {
            res.status(401).json({ ok: false, error: 'Please sign in first.' });
            return;
        }
        res.redirect('/login');
        return;
    }
    if (!canManageShopFloor(req)) {
        const errorMsg = 'Administrator access required to update board count visibility settings.';
        if (wantsJson) {
            res.status(403).json({ ok: false, error: errorMsg });
            return;
        }
        res.status(403).redirect('/shop-floor/boards?error=' + encodeURIComponent(errorMsg));
        return;
    }
    try {
        const hiddenEmails = (0, helpers_1.normalizeHiddenBoardCountEmails)(req.body?.hiddenEmails);
        const settings = await (0, repositories_1.getSettings)();
        await (0, repositories_1.saveSettings)({
            baseUrl: settings.odoo.baseUrl,
            database: settings.odoo.database,
            username: settings.odoo.username,
            apiKey: settings.odoo.apiKey,
            keepExistingApiKey: true,
            stock: {
                ...settings.stock,
                hideRequiredBoardCountEmails: hiddenEmails,
            },
        });
        await (0, logService_1.logEvent)('info', 'Required board count visibility updated', {
            updatedBy: req.authUser.email,
            hiddenCount: hiddenEmails.length,
            hiddenEmails,
        });
        if (wantsJson) {
            res.json({ ok: true, hiddenEmails, message: 'Board count visibility settings saved.' });
            return;
        }
        const returnTo = String(req.body?.returnTo || '').startsWith('/settings') ? '/settings' : '/shop-floor/boards';
        res.redirect(returnTo + '?message=' + encodeURIComponent('Board count visibility settings saved.'));
    }
    catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Failed to save board count visibility settings.';
        if (wantsJson) {
            res.status(500).json({ ok: false, error: errMsg });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent(errMsg));
    }
});
/**
 * POST /shop-floor/boards/notification-email — Update the email that receives board log intake notifications.
 */
router.post('/shop-floor/boards/notification-email', async (req, res) => {
    const wantsJson = Boolean(req.xhr || req.headers.accept?.includes('application/json') || req.is('json'));
    if (!req.authUser) {
        if (wantsJson) {
            res.status(401).json({ ok: false, error: 'Please sign in first.' });
            return;
        }
        res.redirect('/login');
        return;
    }
    if (!canManageShopFloor(req)) {
        const errorMsg = 'Administrator access required to update board log notification email.';
        if (wantsJson) {
            res.status(403).json({ ok: false, error: errorMsg });
            return;
        }
        res.status(403).redirect('/shop-floor/boards?error=' + encodeURIComponent(errorMsg));
        return;
    }
    const rawEmail = (0, helpers_1.normalizeBoardLogRecipients)(String(req.body.email || req.body.stockBoardLogNotificationEmail || ''));
    if (!rawEmail || !rawEmail.includes('@')) {
        const errorMsg = 'Please provide a valid email address.';
        if (wantsJson) {
            res.status(400).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent(errorMsg));
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        await (0, repositories_1.saveSettings)({
            baseUrl: settings.odoo.baseUrl,
            database: settings.odoo.database,
            username: settings.odoo.username,
            apiKey: settings.odoo.apiKey,
            keepExistingApiKey: true,
            stock: {
                ...settings.stock,
                boardLogNotificationEmail: rawEmail,
            },
        });
        await (0, logService_1.logEvent)('info', 'Board log notification email updated', {
            updatedBy: req.authUser.email,
            boardLogNotificationEmail: rawEmail,
        });
        if (wantsJson) {
            res.json({ ok: true, email: rawEmail, message: 'Notification recipient email updated successfully.' });
            return;
        }
        res.redirect('/shop-floor/boards?message=' + encodeURIComponent('Board log notification email updated to ' + rawEmail));
    }
    catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'Failed to update email.';
        if (wantsJson) {
            res.status(500).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent(errorMsg));
    }
});
router.get('/shop-floor/receipts', async (req, res) => {
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const warehouseId = Number(settings.stock.warehouseId || 0);
        if (!warehouseId)
            throw new Error('The Urban Vibe warehouse ID is not configured.');
        const receiptsPromise = exports.shopFloorCache.getOrFetchTieredSWR(`shop-floor:receipts:${warehouseId}`, req.query.refresh === 'true' ? 0 : 3 * 60 * 1000, // Non-blocking serve with background revalidation on refresh
        30 * 60 * 1000, // 30 minutes max stale
        async () => new odooClient_1.OdooClient(settings.odoo).getOpenBoardReceipts(warehouseId));
        const [receipts, activeJobs] = await Promise.all([
            withMaxPageWait(receiptsPromise, 1200, []),
            (0, repositories_1.getActiveShopFloorValidationJobs)('receipt').catch(() => []),
        ]);
        res.render('shop-floor-receipts', {
            pageTitle: 'Board Receipts',
            appName: env_1.env.APP_NAME,
            receipts,
            activeJobs,
            authUser: req.authUser,
            csrfToken: req.csrfToken || null,
            message: req.query.message || null,
            error: req.query.error || null,
            isBitcherOnyangoRestrictedFromReceipt,
        });
    }
    catch (error) {
        res.status(500).render('error', { pageTitle: 'Board Receipts', errorMessage: error instanceof Error ? error.message : 'Could not load receipts.', details: [], csrfToken: req.csrfToken || null });
    }
});
router.get('/shop-floor/receipts/queue-status', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ ok: false, error: 'Unauthorized' });
        return;
    }
    try {
        const [activeJobs, recentJobs] = await Promise.all([
            (0, repositories_1.getActiveShopFloorValidationJobs)('receipt'),
            (0, repositories_1.getRecentShopFloorValidationJobs)('receipt', 10),
        ]);
        res.json({
            ok: true,
            activeJobs,
            recentJobs,
        });
    }
    catch (error) {
        res.status(500).json({
            ok: false,
            error: error instanceof Error ? error.message : 'Failed to query validation queue status.',
        });
    }
});
router.post('/shop-floor/board-intake/:id/retry', async (req, res) => {
    const isAjax = Boolean(req.xhr ||
        req.headers.accept?.includes('application/json') ||
        req.body?.ajax === 'true' ||
        req.query?.ajax === 'true');
    if (!req.authUser) {
        if (isAjax) {
            res.status(401).json({ ok: false, error: 'Please sign in first.' });
            return;
        }
        res.redirect('/login');
        return;
    }
    const entryId = String(req.params.id || '');
    const entry = await (0, repositories_1.getBoardIntakeQueueEntry)(entryId);
    if (!entry) {
        if (isAjax) {
            res.status(404).json({ ok: false, error: 'Board log not found.' });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent('Board log not found.'));
        return;
    }
    // Clear dashboard cache immediately
    exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
    // Trigger sync in the background (NON-BLOCKING)
    void (async () => {
        try {
            await (0, boardIntakeSyncService_1.syncBoardIntakeEntry)(entryId);
            exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
        }
        catch (_err) {
            // Sync errors are captured, logged, and recorded in MySQL queue by syncBoardIntakeEntry
        }
    })();
    if (isAjax) {
        res.json({
            ok: true,
            status: 'processing',
            message: 'Board log synchronization retry initiated in the background.',
        });
        return;
    }
    res.redirect('/shop-floor/boards?message=' + encodeURIComponent('Board log retry is processing in the background.'));
});
router.post('/shop-floor/board-intake/:id/revert', async (req, res) => {
    const isAjax = Boolean(req.xhr ||
        req.headers.accept?.includes('application/json') ||
        req.body?.ajax === 'true' ||
        req.query?.ajax === 'true');
    if (!req.authUser) {
        if (isAjax) {
            res.status(401).json({ ok: false, error: 'Please sign in first.' });
            return;
        }
        res.redirect('/login');
        return;
    }
    const entryId = String(req.params.id || '');
    const entry = await (0, repositories_1.getBoardIntakeQueueEntry)(entryId);
    if (!entry) {
        if (isAjax) {
            res.status(404).json({ ok: false, error: 'Board log not found.' });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent('Board log not found.') + '&boardLogPage=' + encodeURIComponent(String(req.body.boardLogPage || '1')));
        return;
    }
    const isAdmin = canManageShopFloor(req);
    const userEmail = (req.authUser.email || '').trim().toLowerCase();
    const actorEmail = (entry.actor_email || '').trim().toLowerCase();
    const userName = (req.authUser.displayName || req.authUser.email || '').trim().toLowerCase();
    const actorName = (entry.actor_name || '').trim().toLowerCase();
    const isOwner = Boolean((userEmail && actorEmail && userEmail === actorEmail) || (userName && actorName && userName === actorName));
    if (!isAdmin && !isOwner) {
        if (isAjax) {
            res.status(403).json({ ok: false, error: 'You can only revert board logs that you logged.' });
            return;
        }
        res.status(403).redirect('/shop-floor/boards?error=' + encodeURIComponent('You can only revert board logs that you logged.') + '&boardLogPage=' + encodeURIComponent(String(req.body.boardLogPage || '1')));
        return;
    }
    if (entry.reverted_at || entry.status === 'reverted') {
        if (isAjax) {
            res.json({ ok: true, status: 'reverted', message: 'This board log was already reverted.' });
            return;
        }
        res.redirect('/shop-floor/boards?message=' + encodeURIComponent('This board log was already reverted.') + '&boardLogPage=' + encodeURIComponent(String(req.body.boardLogPage || '1')));
        return;
    }
    const revertedBy = req.authUser.displayName || req.authUser.email || 'Operator';
    const originalQty = Math.round(Number(entry.quantity || 0));
    const rawRevertQty = req.body?.revertQuantity ?? req.body?.quantity;
    const hasExplicitQty = rawRevertQty !== undefined && rawRevertQty !== null && String(rawRevertQty).trim() !== '';
    const revertQty = hasExplicitQty ? Number(String(rawRevertQty).trim()) : originalQty;
    if (!Number.isInteger(revertQty) || revertQty < 1 || revertQty > originalQty) {
        const errMsg = `Please enter a whole number between 1 and ${originalQty} to revert.`;
        if (isAjax) {
            res.status(400).json({ ok: false, error: errMsg });
            return;
        }
        res.status(400).redirect('/shop-floor/boards?error=' + encodeURIComponent(errMsg) + '&boardLogPage=' + encodeURIComponent(String(req.body.boardLogPage || '1')));
        return;
    }
    const isPartialRevert = revertQty < originalQty;
    const remainingQty = Math.max(0, originalQty - revertQty);
    // Mark the entry as 'reverting' immediately in MySQL (<5ms)
    const claimed = await (0, repositories_1.claimBoardIntakeRevert)(entryId);
    if (!claimed) {
        if (isAjax) {
            res.status(409).json({ ok: false, error: 'This board log is already being reverted.' });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent('This board log is already being reverted.') + '&boardLogPage=' + encodeURIComponent(String(req.body.boardLogPage || '1')));
        return;
    }
    // Unmark pending processes immediately so the reverted quantity reappears instantly on /shop-floor/boards (<5ms)
    const restoredRequirements = await (0, repositories_1.unmarkPendingShopFloorProcessesLoaded)({
        partnerId: Number(entry.partner_id || 0),
        productId: Number(entry.product_id || 0),
        customerName: entry.customer_name,
        productName: entry.product_name,
        quantity: revertQty,
    }).catch(() => []);
    // Clear dashboard cache immediately
    exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
    void Promise.allSettled([
        (0, repositories_1.deleteShopFloorDashboardSnapshot)(),
        (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:shared-board-reg:'),
    ]).catch(() => { });
    // Launch the Odoo stock removal in the background (NON-BLOCKING)
    void (async () => {
        try {
            const settings = await (0, repositories_1.getSettings)();
            const odooClient = new odooClient_1.OdooClient(settings.odoo);
            const result = await odooClient.removeBoardsFromStock({
                productId: Number(entry.product_id),
                quantity: revertQty,
            });
            if (isPartialRevert) {
                await (0, repositories_1.finishBoardIntakePartialRevert)(entryId, remainingQty, result.newQty);
            }
            else {
                await (0, repositories_1.finishBoardIntakeRevert)(entryId, revertedBy, result.newQty);
            }
            await (0, stockMirrorService_1.recordExactStockQuantity)(Number(entry.product_id), entry.product_name, result.newQty, -revertQty);
            exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
            void (0, stockMirrorService_1.refreshStockMirror)();
            void (0, shopFloorPendingSyncService_1.syncPendingProcessesFromOdoo)(true).catch(() => null);
            // Post comprehensive short statement in Odoo chatter on matching MOs and linked Sales Orders
            const reportDate = new Intl.DateTimeFormat('en-CA', {
                timeZone: env_1.env.APP_TIMEZONE || 'Africa/Nairobi',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
            }).format(new Date());
            const safeCustomerName = escapeHtml(entry.customer_name);
            const safeProductName = escapeHtml(entry.product_name);
            const safeRevertedBy = escapeHtml(revertedBy);
            const safeOriginalActor = escapeHtml(entry.actor_name || entry.actor_email || 'Operator');
            const revertChatterHtml = (isPartialRevert
                ? [
                    `⚠️ <strong>BOARD INTAKE PARTIALLY REVERTED (Operator Mobile App)</strong>`,
                    `• <strong>Client:</strong> ${safeCustomerName}`,
                    `• <strong>Board:</strong> ${safeProductName}`,
                    `• <strong>Original Logged Quantity:</strong> ${originalQty} sheet${originalQty === 1 ? '' : 's'}`,
                    `• <strong>Quantity Reverted:</strong> -${revertQty} sheet${revertQty === 1 ? '' : 's'}`,
                    `• <strong>Remaining Logged Quantity:</strong> ${remainingQty} sheet${remainingQty === 1 ? '' : 's'} (Remaining Odoo Stock: ${result.newQty})`,
                    `• <strong>Originally Logged By:</strong> ${safeOriginalActor}`,
                    `• <strong>Adjusted By:</strong> ${safeRevertedBy}`,
                    `• <strong>Date:</strong> ${escapeHtml(reportDate)}`,
                    `<em>Summary: ${revertQty} sheet${revertQty === 1 ? '' : 's'} deducted back in Odoo; ${remainingQty} sheet${remainingQty === 1 ? '' : 's'} remain logged.</em>`,
                ]
                : [
                    `⚠️ <strong>BOARD INTAKE REVERTED (Operator Mobile App)</strong>`,
                    `• <strong>Client:</strong> ${safeCustomerName}`,
                    `• <strong>Board:</strong> ${safeProductName}`,
                    `• <strong>Quantity Reverted:</strong> -${revertQty} sheet${revertQty === 1 ? '' : 's'} (Remaining Odoo Stock: ${result.newQty})`,
                    `• <strong>Originally Logged By:</strong> ${safeOriginalActor}`,
                    `• <strong>Reverted By:</strong> ${safeRevertedBy}`,
                    `• <strong>Date:</strong> ${escapeHtml(reportDate)}`,
                    `<em>Summary: Physical board intake was reverted; stock has been automatically deducted back in Odoo.</em>`,
                ]).join('<br/>\n');
            const matchingMOs = await odooClient.findMOsForBoardIntake({
                productId: Number(entry.product_id),
                partnerId: Number(entry.partner_id),
            }).catch(() => []);
            if (matchingMOs.length > 0) {
                await Promise.all(matchingMOs.map((mo) => odooClient.postModelChatterMessage('mrp.production', mo.moId, revertChatterHtml).catch(() => null)));
                const postedSoIds = new Set();
                for (const mo of matchingMOs) {
                    if (mo.soId && !postedSoIds.has(mo.soId)) {
                        postedSoIds.add(mo.soId);
                        await odooClient.postModelChatterMessage('sale.order', mo.soId, revertChatterHtml).catch(() => null);
                    }
                }
            }
            // Send immediate email notification to configured recipients
            const rawRecipients = (0, helpers_1.normalizeBoardLogRecipients)(settings.stock?.boardLogNotificationEmail);
            const recipientList = [...new Set(rawRecipients.split(/[,\s;\n]+/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes('@')))];
            const toRecipients = recipientList.join(', ');
            const subjectCustomerName = (entry.customer_name || 'Client').replace(/[\r\n]+/g, ' ').trim();
            const appBaseUrl = String(env_1.env.APP_BASE_URL || 'https://app.urbanvibeinteriordesign.co.ke').replace(/\/+$/, '');
            const fullListUrl = `${appBaseUrl}/public/board-logs?date=${encodeURIComponent(reportDate)}#date-${encodeURIComponent(reportDate)}`;
            const buttonHtml = `<div style="margin-top:20px;margin-bottom:12px;">` +
                `<a href="${fullListUrl}" style="display:inline-block;background-color:#0f172a;color:#ffffff;text-decoration:none;padding:10px 22px;font-size:14px;font-weight:600;border-radius:8px;box-shadow:0 1px 2px rgba(0,0,0,0.08);letter-spacing:0.01em;" target="_blank">` +
                `📋 View Full Board Logs List &rarr;` +
                `</a>` +
                `</div>`;
            const isPurchase = Boolean(entry.is_purchase);
            const poRef = entry.purchase_order_reference;
            const purchaseLabel = isPurchase
                ? (poRef ? `Yes (PO: ${escapeHtml(String(poRef))})` : 'Yes (Company Purchase)')
                : 'No (Client Supplied)';
            const purchaseSubjectTag = isPurchase ? ' [PURCHASE]' : ' [CLIENT SUPPLY]';
            const emailSubject = isPartialRevert
                ? `[PARTIAL REVERT] ${subjectCustomerName} - Board Intake Adjusted (-${revertQty}, Now ${remainingQty})${purchaseSubjectTag} - ${reportDate}`
                : `[REVERTED] ${subjectCustomerName} - Board Intake Cancelled${purchaseSubjectTag} - ${reportDate}`;
            const emailHtml = isPartialRevert
                ? `<p style="color:#b45309;"><strong>⚠️ Board Intake Partially Reverted in Odoo</strong></p>` +
                    `<p>` +
                    `<strong>Client:</strong> ${safeCustomerName}<br>` +
                    `<strong>Board:</strong> ${safeProductName}<br>` +
                    `<strong>Purchase:</strong> ${purchaseLabel}<br>` +
                    `<strong>Original Logged Quantity:</strong> ${originalQty} sheet${originalQty === 1 ? '' : 's'}<br>` +
                    `<strong>Quantity Reverted:</strong> -${revertQty} sheet${revertQty === 1 ? '' : 's'}<br>` +
                    `<strong>Remaining Logged Quantity:</strong> ${remainingQty} sheet${remainingQty === 1 ? '' : 's'}<br>` +
                    `<strong>Remaining Odoo Stock:</strong> ${result.newQty}<br>` +
                    `<strong>Originally Logged By:</strong> ${safeOriginalActor}<br>` +
                    `<strong>Adjusted By:</strong> ${safeRevertedBy}<br>` +
                    `<strong>Date:</strong> ${escapeHtml(reportDate)}<br>` +
                    `</p>` +
                    `<p style="font-size:0.9em;color:#475569;"><em>Comprehensive note: ${revertQty} sheet${revertQty === 1 ? '' : 's'} of ${safeProductName} were deducted from inventory; ${remainingQty} sheet${remainingQty === 1 ? '' : 's'} remain logged for this client.</em></p>` +
                    buttonHtml
                : `<p style="color:#b91c1c;"><strong>⚠️ Board Intake Cancelled &amp; Reverted in Odoo</strong></p>` +
                    `<p>` +
                    `<strong>Client:</strong> ${safeCustomerName}<br>` +
                    `<strong>Board:</strong> ${safeProductName}<br>` +
                    `<strong>Purchase:</strong> ${purchaseLabel}<br>` +
                    `<strong>Quantity Reverted:</strong> -${revertQty} sheet${revertQty === 1 ? '' : 's'}<br>` +
                    `<strong>Remaining Odoo Stock:</strong> ${result.newQty}<br>` +
                    `<strong>Originally Logged By:</strong> ${safeOriginalActor}<br>` +
                    `<strong>Reverted By:</strong> ${safeRevertedBy}<br>` +
                    `<strong>Date:</strong> ${escapeHtml(reportDate)}<br>` +
                    `</p>` +
                    `<p style="font-size:0.9em;color:#475569;"><em>Comprehensive note: The previous board entry was reverted. ${revertQty} sheet${revertQty === 1 ? '' : 's'} of ${safeProductName} have been deducted from inventory and component reservation released.</em></p>` +
                    buttonHtml;
            await (0, mailTransport_1.sendMailWithConfig)(settings.mail, {
                to: toRecipients,
                subject: emailSubject,
                html: emailHtml,
            }).catch((mailError) => (0, logService_1.logEvent)('error', `Board intake revert email to ${toRecipients} failed`, {
                customerName: entry.customer_name,
                productName: entry.product_name,
                quantity: revertQty,
                remainingQuantity: remainingQty,
                revertedBy,
                error: mailError instanceof Error ? mailError.message : String(mailError),
            }));
            await (0, logService_1.logEvent)('warn', isPartialRevert ? 'Board intake partially reverted in Odoo (background)' : 'Board intake reverted in Odoo (background)', {
                boardIntakeId: entryId,
                productId: entry.product_id,
                originalQuantity: originalQty,
                revertedQuantity: revertQty,
                remainingQuantity: remainingQty,
                revertedBy,
            }).catch(() => undefined);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            await (0, repositories_1.releaseBoardIntakeRevert)(entryId, message).catch(() => undefined);
            await (0, logService_1.logEvent)('error', 'Board intake revert background failed', {
                boardIntakeId: entryId,
                error: message,
            }).catch(() => undefined);
        }
    })();
    // Instant response to user (<10ms!)
    if (isAjax) {
        res.json({
            ok: true,
            partial: isPartialRevert,
            revertedQty: revertQty,
            remainingQty,
            originalQty,
            status: 'reverting',
            message: isPartialRevert
                ? `Reverting ${revertQty} of ${originalQty} sheet${originalQty === 1 ? '' : 's'} (${remainingQty} remaining) in the background.`
                : 'Board log revert initiated in the background.',
            restoredRequirements: restoredRequirements || [],
            item: {
                id: entryId,
                product_id: entry.product_id,
                product_name: entry.product_name,
                partner_id: entry.partner_id,
                customer_name: entry.customer_name,
                quantity: revertQty,
                remaining_quantity: remainingQty,
                original_quantity: originalQty,
            },
        });
        return;
    }
    res.redirect('/shop-floor/boards?message=' + encodeURIComponent(isPartialRevert
        ? `Reverting ${revertQty} of ${originalQty} sheets (${remainingQty} remaining) in the background.`
        : 'Board log revert is processing in the background.') + '&boardLogPage=' + encodeURIComponent(String(req.body.boardLogPage || '1')));
});
router.post('/shop-floor/board-intake/:id/match-client', async (req, res) => {
    const wantsJson = Boolean(req.xhr || req.headers.accept?.includes('application/json') || req.is('json') || req.body?.ajax === 'true');
    if (!req.authUser) {
        if (wantsJson) {
            res.status(401).json({ ok: false, error: 'Please sign in first.' });
            return;
        }
        res.redirect('/login');
        return;
    }
    const matchedBy = req.authUser.displayName || req.authUser.email || 'Operator';
    const entryId = String(req.params.id || '').trim();
    const partnerId = Number(req.body.partner_id || 0);
    const customerName = String(req.body.partner_name || '').trim();
    const moId = req.body.mo_id ? Number(req.body.mo_id) : undefined;
    const moName = req.body.mo_name ? String(req.body.mo_name).trim() : undefined;
    if (!entryId) {
        if (wantsJson) {
            res.status(400).json({ ok: false, error: 'Board log ID is required.' });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent('Board log ID is required.'));
        return;
    }
    if (!partnerId || partnerId <= 0) {
        const errorMsg = 'Please choose a valid client from the list.';
        if (wantsJson) {
            res.status(400).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent(errorMsg));
        return;
    }
    try {
        const prep = await (0, boardIntakeSyncService_1.matchBoardIntakeToClientImmediate)({
            id: entryId,
            partnerId,
            customerName,
            matchedBy,
            moId,
            moName,
        });
        const msg = `Board log matched to ${prep.customerName}. Odoo synchronization and MO reservation are running in the background.`;
        if (wantsJson) {
            res.json({
                ok: true,
                backgroundSync: true,
                status: prep.alreadySynced ? 'synced' : 'pending',
                message: msg,
                matchedMoCount: prep.loadedRequirements?.length || 0,
                customerName: prep.customerName,
                matchedBy,
                updatedRequirements: prep.loadedRequirements || [],
            });
        }
        else {
            res.redirect('/shop-floor/boards?message=' + encodeURIComponent(msg));
        }
        void (0, boardIntakeSyncService_1.completeBoardIntakeClientMatchInBackground)({
            id: entryId,
            partnerId: prep.partnerId,
            customerName: prep.customerName,
            matchedBy,
            moId,
            moName,
            entry: prep.entry,
            loadedRequirements: prep.loadedRequirements,
        }).catch((bgErr) => {
            console.warn('[ShopFloor] Background client match sync error:', bgErr);
        });
    }
    catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Failed to match client to board log.';
        if (wantsJson) {
            res.status(500).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect('/shop-floor/boards?error=' + encodeURIComponent(errorMsg));
    }
});
router.get('/shop-floor/board-intake/status', async (req, res) => {
    if (!req.authUser) {
        res.status(401).json({ ok: false, error: 'Please sign in first.' });
        return;
    }
    try {
        const rawIds = typeof req.query.ids === 'string'
            ? req.query.ids.split(',').map((s) => s.trim()).filter(Boolean)
            : [];
        if (rawIds.length > 0) {
            void (0, boardIntakeSyncService_1.retryDueBoardIntakeEntries)().catch(() => undefined);
            const entries = await Promise.all(rawIds.slice(0, 25).map((id) => (0, repositories_1.getBoardIntakeQueueEntry)(id)));
            res.json({ ok: true, entries: entries.filter(Boolean) });
            return;
        }
        const dateParam = typeof req.query.date === 'string' ? req.query.date.trim() : undefined;
        const entries = await (0, repositories_1.getRecentBoardIntakeQueueEntries)(12, 0, dateParam);
        res.json({ ok: true, entries });
    }
    catch (error) {
        res.status(500).json({ ok: false, error: error instanceof Error ? error.message : 'Could not query board intake status.' });
    }
});
router.post('/shop-floor/receipts/:id/validate', async (req, res) => {
    if (!req.authUser) {
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            res.status(401).json({ ok: false, error: 'Unauthorized' });
            return;
        }
        res.redirect('/login');
        return;
    }
    const isAjax = Boolean(req.xhr ||
        req.headers.accept?.includes('application/json') ||
        req.body?.ajax === 'true' ||
        req.query?.ajax === 'true');
    try {
        const pickingId = Number(req.params.id);
        if (!Number.isInteger(pickingId) || pickingId <= 0) {
            throw new Error('Invalid board receipt ID provided.');
        }
        // Strict vendor restriction: User BITCHER ONYANGO cannot receive items from vendor TINT INTERIOR
        if (isBitcherOnyangoUser(req.authUser)) {
            const settings = await (0, repositories_1.getSettings)();
            const client = new odooClient_1.OdooClient(settings.odoo);
            const pickings = await client.searchReadRecords('stock.picking', {
                domain: [['id', '=', pickingId]],
                fields: ['id', 'partner_id'],
                limit: 1,
            });
            if (pickings.length && isTintInteriorVendor(pickings[0].partner_id)) {
                const errorMsg = 'Access restricted: User Bitcher Onyango is not authorized to receive items from vendor Tint Interior.';
                if (isAjax) {
                    res.status(403).json({ ok: false, error: errorMsg, code: 'vendor_restricted' });
                    return;
                }
                res.redirect('/shop-floor/receipts?error=' + encodeURIComponent(errorMsg));
                return;
            }
        }
        const actorName = req.authUser.displayName || req.authUser.email;
        const job = await (0, repositories_1.enqueueShopFloorValidationJob)({
            jobType: 'receipt',
            pickingId,
            actorEmail: req.authUser.email,
            actorName,
        });
        (0, shopFloorValidationJobService_1.wakeShopFloorValidationJobWorker)();
        if (isAjax) {
            res.json({
                ok: true,
                jobId: job.id,
                pickingId: job.pickingId,
                status: job.status,
                message: 'Receipt queued for background validation (FIFO).',
            });
            return;
        }
        res.redirect('/shop-floor/receipts?message=' + encodeURIComponent('Receipt queued for validation in background.'));
    }
    catch (error) {
        const message = error instanceof Error ? error.message : 'Receipt validation failed.';
        if (isAjax) {
            res.status(500).json({ ok: false, error: message });
            return;
        }
        res.redirect('/shop-floor/receipts?error=' + encodeURIComponent(message));
    }
});
router.get('/shop-floor/deliveries', async (req, res) => {
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const warehouseId = Number(settings.stock.warehouseId || 0);
        if (!warehouseId)
            throw new Error('The Urban Vibe warehouse ID is not configured.');
        const deliveriesPromise = exports.shopFloorCache.getOrFetchTieredSWR(`shop-floor:deliveries:${warehouseId}`, req.query.refresh === 'true' ? 0 : 3 * 60 * 1000, // Non-blocking serve with background revalidation on refresh
        30 * 60 * 1000, // 30 minutes max stale
        async () => new odooClient_1.OdooClient(settings.odoo).getOpenDeliveries(warehouseId));
        const deliveries = await withMaxPageWait(deliveriesPromise, 1200, []);
        res.render('shop-floor-deliveries', { pageTitle: 'Deliveries', appName: env_1.env.APP_NAME, deliveries, authUser: req.authUser, csrfToken: req.csrfToken || null, message: req.query.message || null, error: req.query.error || null });
    }
    catch (error) {
        res.status(500).render('error', { pageTitle: 'Deliveries', errorMessage: error instanceof Error ? error.message : 'Could not load deliveries.', details: [], csrfToken: req.csrfToken || null });
    }
});
router.post('/shop-floor/deliveries/:id/validate', async (req, res) => {
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    try {
        const settings = await (0, repositories_1.getSettings)();
        const pickingId = Number(req.params.id);
        if (!Number.isFinite(pickingId) || pickingId <= 0)
            throw new Error('Invalid delivery.');
        const warehouseId = Number(settings.stock.warehouseId || 0);
        if (!warehouseId)
            throw new Error('The Urban Vibe warehouse ID is not configured.');
        const actorName = req.authUser.displayName || req.authUser.email;
        await new odooClient_1.OdooClient(settings.odoo).validateDelivery(pickingId, actorName, warehouseId);
        exports.shopFloorCache.clearPrefix('shop-floor-dashboard:');
        exports.shopFloorCache.clearPrefix('shop-floor:deliveries:');
        await Promise.allSettled([
            (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:deliveries:'),
            (0, repositories_1.deleteShopFloorDashboardSnapshot)(),
        ]).catch(() => { });
        void (0, stockMirrorService_1.refreshStockMirror)();
        await (0, logService_1.logEvent)('info', 'Odoo delivery validated', { pickingId, actor: actorName, actorEmail: req.authUser.email });
        res.redirect('/shop-floor/deliveries?message=' + encodeURIComponent('Delivery validated in Odoo.'));
    }
    catch (error) {
        res.redirect('/shop-floor/deliveries?error=' + encodeURIComponent(error instanceof Error ? error.message : 'Delivery validation failed.'));
    }
});
router.get('/reports/mo-stock-shortage', async (req, res) => {
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    try {
        const forceRefresh = req.query.refresh === 'true';
        const summary = await (0, moStockShortageReportService_1.generateMoStockShortageReport)(undefined, { forceRefresh });
        const html = (0, moStockShortageReportService_1.renderMoStockShortageReportHtml)(summary);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
    }
    catch (err) {
        res.status(500).render('error', {
            pageTitle: 'Error',
            errorMessage: err instanceof Error ? err.message : 'Could not generate MO stock shortage report.',
            details: [],
            csrfToken: req.csrfToken || null,
        });
    }
});
router.post('/reports/mo-stock-shortage/send', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).json({ ok: false, error: 'Administrator access required.' });
        return;
    }
    try {
        const recipientEmail = typeof req.body.recipientEmail === 'string' ? req.body.recipientEmail.trim() : '';
        const recipients = recipientEmail ? [recipientEmail] : [];
        await (0, moStockShortageReportService_1.sendDailyMoStockShortageReport)(recipients);
        if (req.headers.accept?.includes('application/json')) {
            res.json({ ok: true, message: 'Report sent successfully.' });
            return;
        }
        res.redirect('/reports/mo-stock-shortage?message=' + encodeURIComponent('Report sent successfully.'));
    }
    catch (err) {
        if (req.headers.accept?.includes('application/json')) {
            res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to send report.' });
            return;
        }
        res.redirect('/reports/mo-stock-shortage?error=' + encodeURIComponent(err instanceof Error ? err.message : 'Failed to send report.'));
    }
});
router.post('/reports/mo-stock-shortage/settings', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).json({ ok: false, error: 'Administrator access required.' });
        return;
    }
    try {
        const rawFreq = typeof req.body.frequency === 'string' ? req.body.frequency.trim().toLowerCase() : undefined;
        const frequency = rawFreq === 'daily' || rawFreq === 'weekly' || rawFreq === 'hourly' ? rawFreq : undefined;
        const hour = req.body.hour !== undefined && req.body.hour !== '' ? parseInt(String(req.body.hour), 10) : undefined;
        const enabled = req.body.enabled === 'true' ? true : req.body.enabled === 'false' ? false : undefined;
        const recipients = typeof req.body.recipients === 'string' ? req.body.recipients : undefined;
        await (0, moStockShortageReportService_1.updateMoStockShortageAutomationSettings)({
            frequency,
            hour,
            enabled,
            recipients,
        });
        if (req.headers.accept?.includes('application/json')) {
            res.json({ ok: true, message: 'Schedule & recipients updated successfully.' });
            return;
        }
        res.redirect('/reports/mo-stock-shortage?message=' + encodeURIComponent('Schedule & recipients updated successfully.'));
    }
    catch (err) {
        if (req.headers.accept?.includes('application/json')) {
            res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to update settings.' });
            return;
        }
        res.redirect('/reports/mo-stock-shortage?error=' + encodeURIComponent(err instanceof Error ? err.message : 'Failed to update settings.'));
    }
});
router.get('/reports/daily-boards', async (req, res) => {
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    try {
        const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
            ? req.query.date
            : undefined;
        const forceRefresh = req.query.refresh === 'true';
        const report = await (0, dailyBoardReportService_1.buildDailyBoardReport)({ date, forceRefresh });
        res.render('daily-board-report', {
            pageTitle: 'Daily Board Report',
            appName: env_1.env.APP_NAME,
            authUser: req.authUser,
            isAuthenticated: Boolean(req.authUser),
            report,
            message: req.query.message ? String(req.query.message) : null,
            error: req.query.error ? String(req.query.error) : null,
            csrfToken: req.csrfToken || '',
            canAccess: (method, path) => true,
        });
    }
    catch (err) {
        res.status(500).render('error', {
            pageTitle: 'Daily Board Report Error',
            appName: env_1.env.APP_NAME,
            authUser: req.authUser || null,
            isAuthenticated: Boolean(req.authUser),
            errorMessage: err instanceof Error ? err.message : 'Could not generate daily board report.',
            details: [],
            csrfToken: req.csrfToken || null,
        });
    }
});
router.get('/reports/daily-boards/pdf', async (req, res) => {
    if (!req.authUser) {
        res.redirect('/login');
        return;
    }
    try {
        const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
            ? req.query.date
            : undefined;
        const report = await (0, dailyBoardReportService_1.buildDailyBoardReport)({ date });
        const pdfBuffer = await (0, dailyBoardReportService_1.renderDailyBoardReportPdf)(report);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="Daily-Board-Report-${report.reportDate}.pdf"`);
        res.send(pdfBuffer);
    }
    catch (err) {
        res.status(500).send(err instanceof Error ? err.message : 'Failed to generate PDF.');
    }
});
router.post('/reports/daily-boards/send', async (req, res) => {
    if (!canManageShopFloor(req)) {
        res.status(403).json({ ok: false, error: 'Administrator access required.' });
        return;
    }
    try {
        const recipientEmail = typeof req.body.recipientEmail === 'string' ? req.body.recipientEmail.trim() : '';
        const date = typeof req.body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : undefined;
        const recipients = recipientEmail ? [recipientEmail] : undefined;
        const result = await (0, dailyBoardReportService_1.sendDailyBoardReport)(recipients, date);
        if (req.headers.accept?.includes('application/json')) {
            res.json(result);
            return;
        }
        res.redirect(`/reports/daily-boards?date=${date || ''}&message=` + encodeURIComponent(result.message));
    }
    catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Failed to send daily board report.';
        if (req.headers.accept?.includes('application/json')) {
            res.status(500).json({ ok: false, error: errorMsg });
            return;
        }
        res.redirect(`/reports/daily-boards?error=` + encodeURIComponent(errorMsg));
    }
});
exports.default = router;
