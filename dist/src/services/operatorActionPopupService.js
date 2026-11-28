"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OPERATOR_POPUP_ROTATION_ORDER = void 0;
exports.isEligibleForOperatorPopups = isEligibleForOperatorPopups;
exports.normalizePopupCategoryId = normalizePopupCategoryId;
exports.selectNextOperatorActionPopup = selectNextOperatorActionPopup;
exports.buildOperatorActionPopupsFromData = buildOperatorActionPopupsFromData;
exports.getRotatedOperatorActionPopup = getRotatedOperatorActionPopup;
const db_1 = require("../models/db");
const repositories_1 = require("../models/repositories");
const shopFloorReporting_1 = require("../utils/shopFloorReporting");
exports.OPERATOR_POPUP_ROTATION_ORDER = [
    'match_unmatched_boards',
    'log_overdue_boards',
    'undone_manufacturings',
];
const EXCLUDED_POPUP_RECIPIENT_LOCALS = ['raphael', 'charles'];
function isEligibleForOperatorPopups(user) {
    if (!user)
        return false;
    if (String(user.role || '').toLowerCase() === 'finance')
        return false;
    const localPart = String(user.email || '').trim().toLowerCase().split('@')[0] || '';
    if (EXCLUDED_POPUP_RECIPIENT_LOCALS.some((blocked) => localPart.includes(blocked))) {
        return false;
    }
    return Boolean((user.apps || []).some((app) => app === 'shop-floor' || app === 'shop-floor-admin') || user.role === 'admin');
}
function normalizePopupCategoryId(value) {
    const raw = String(value || '').trim();
    if (raw === 'match_unmatched_boards'
        || raw === 'log_overdue_boards'
        || raw === 'undone_manufacturings') {
        return raw;
    }
    return null;
}
/**
 * Picks strictly ONE popup to show on the current app access, rotating in canonical
 * round-robin order after `lastShownId` and automatically skipping empty categories.
 */
function selectNextOperatorActionPopup(availablePopups, lastShownId) {
    const byId = new Map();
    for (const item of availablePopups) {
        if (item && item.count > 0) {
            byId.set(item.id, item);
        }
    }
    const ordered = exports.OPERATOR_POPUP_ROTATION_ORDER
        .map((id) => byId.get(id))
        .filter((item) => Boolean(item));
    if (ordered.length === 0) {
        return { popup: null, position: 0, total: 0 };
    }
    if (ordered.length === 1) {
        return { popup: ordered[0], position: 1, total: 1 };
    }
    const normalizedLast = normalizePopupCategoryId(lastShownId);
    if (!normalizedLast) {
        return { popup: ordered[0], position: 1, total: ordered.length };
    }
    const lastCanonicalIdx = exports.OPERATOR_POPUP_ROTATION_ORDER.indexOf(normalizedLast);
    for (let offset = 1; offset <= exports.OPERATOR_POPUP_ROTATION_ORDER.length; offset += 1) {
        const candidateId = exports.OPERATOR_POPUP_ROTATION_ORDER[(lastCanonicalIdx + offset) % exports.OPERATOR_POPUP_ROTATION_ORDER.length];
        const matchIdx = ordered.findIndex((item) => item.id === candidateId);
        if (matchIdx >= 0) {
            return { popup: ordered[matchIdx], position: matchIdx + 1, total: ordered.length };
        }
    }
    return { popup: ordered[0], position: 1, total: ordered.length };
}
function formatQty(value) {
    const num = Number(value || 0);
    return Number.isInteger(num) ? String(num) : num.toFixed(1);
}
function formatDateTag(value) {
    const raw = String(value || '').trim();
    if (!raw)
        return '';
    return raw.slice(0, 10);
}
function buildOperatorActionPopupsFromData(params) {
    const popups = [];
    const nowMs = typeof params.nowMs === 'number' ? params.nowMs : Date.now();
    const isPublic = params.surface === 'public';
    // 1. MATCH UNMATCHED BOARD LOGS
    if (!params.excludeBoardLogs && params.unmatchedLogs.length > 0) {
        const totalSheets = params.unmatchedLogs.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
        popups.push({
            id: 'match_unmatched_boards',
            eyebrow: 'ACTION NEEDED · BOARD LOGS',
            title: 'Match Unmatched Board Logs',
            summary: `${params.unmatchedLogs.length} board log(s) (${formatQty(totalSheets)} sheet(s)) have no matched client yet. Match them to their client so stock reserves and Manufacturing Orders link automatically.`,
            count: params.unmatchedLogs.length,
            urgentCount: params.unmatchedLogs.length,
            tone: 'warning',
            actionLabel: 'Match Board Logs Now',
            actionUrl: isPublic
                ? '/public/board-logs?supply=pending'
                : '/shop-floor/boards?date=all&q=Pending%20Client%20Matching',
            items: params.unmatchedLogs.slice(0, 4).map((row) => {
                const metaParts = [
                    formatDateTag(row.arrival_date || row.created_at) ? `Logged ${formatDateTag(row.arrival_date || row.created_at)}` : '',
                    row.gate ? `Gate: ${row.gate}` : '',
                    row.vehicle_registration ? `Vehicle: ${row.vehicle_registration}` : '',
                ].filter(Boolean);
                return {
                    primary: `${formatQty(row.quantity)} × ${row.product_name}`,
                    secondary: metaParts.join(' · ') || 'Pending client matching',
                    badge: 'Unmatched',
                    badgeTone: 'warning',
                };
            }),
        });
    }
    // 2. LOG OVERDUE UNLOGGED BOARDS
    if (!params.excludeBoardLogs) {
        const activePendingBoards = params.pendingBoards
            .filter((row) => Number(row.qty_missing || 0) > 0)
            .sort((a, b) => {
            const aClosed = a.is_mo_closed ? 1 : 0;
            const bClosed = b.is_mo_closed ? 1 : 0;
            if (bClosed !== aClosed)
                return bClosed - aClosed;
            const aTime = a.last_synced_at ? Date.parse(a.last_synced_at) || 0 : 0;
            const bTime = b.last_synced_at ? Date.parse(b.last_synced_at) || 0 : 0;
            return aTime - bTime;
        });
        if (activePendingBoards.length > 0) {
            const totalMissingSheets = activePendingBoards.reduce((sum, row) => sum + Number(row.qty_missing || 0), 0);
            const urgentCount = activePendingBoards.filter((row) => {
                if (row.is_mo_closed)
                    return true;
                if (!row.last_synced_at)
                    return false;
                const syncedMs = Date.parse(row.last_synced_at);
                return Number.isFinite(syncedMs) && (nowMs - syncedMs) >= 12 * 60 * 60 * 1000;
            }).length;
            popups.push({
                id: 'log_overdue_boards',
                eyebrow: 'ACTION NEEDED · BOARD INTAKE',
                title: 'Log Overdue Unlogged Boards',
                summary: `${activePendingBoards.length} cutting MO board requirement(s) (${formatQty(totalMissingSheets)} sheet(s)) are still unlogged${urgentCount > 0 ? ` (${urgentCount} overdue/closed MO)` : ''}. Logging board intake auto-validates pending receipts and clears MO stock blocks.`,
                count: activePendingBoards.length,
                urgentCount,
                tone: 'danger',
                actionLabel: 'Log Boards Now',
                actionUrl: '/shop-floor/boards',
                items: activePendingBoards.slice(0, 4).map((row) => ({
                    primary: `${row.mo_name} · ${row.partner_name || row.origin || 'Client'}`,
                    secondary: `${formatQty(row.qty_missing)} × ${row.product_name} still unlogged`,
                    badge: row.is_mo_closed ? 'Overdue (MO Closed)' : 'Unlogged',
                    badgeTone: row.is_mo_closed ? 'danger' : 'warning',
                })),
            });
        }
    }
    // 3. UNDONE MANUFACTURINGS
    const undoneByMo = new Map();
    for (const wo of params.workOrders || []) {
        const state = String(wo.state || '').toLowerCase();
        if (!state || state === 'done' || state === 'cancel')
            continue;
        const key = String(wo.moId || wo.moName || `${wo.productName || wo.product}:${wo.clientName || wo.customer}`);
        const existing = undoneByMo.get(key);
        if (!existing) {
            undoneByMo.set(key, wo);
        }
        else {
            // Prefer overdue or in-progress status if multiple WOs belong to the same MO
            const existingRank = (existing.isOverdue ? 4 : 0) + (existing.state === 'progress' ? 2 : 0);
            const nextRank = (wo.isOverdue ? 4 : 0) + (wo.state === 'progress' ? 2 : 0);
            if (nextRank > existingRank) {
                undoneByMo.set(key, wo);
            }
        }
    }
    const undoneMos = [...undoneByMo.values()].sort((a, b) => {
        const overdueDiff = (b.isOverdue ? 1 : 0) - (a.isOverdue ? 1 : 0);
        if (overdueDiff !== 0)
            return overdueDiff;
        const daysDiff = Number(b.overdueDays || 0) - Number(a.overdueDays || 0);
        if (daysDiff !== 0)
            return daysDiff;
        const progressDiff = (b.state === 'progress' ? 1 : 0) - (a.state === 'progress' ? 1 : 0);
        if (progressDiff !== 0)
            return progressDiff;
        return String(a.moName || '').localeCompare(String(b.moName || ''));
    });
    if (undoneMos.length > 0) {
        const overdueCount = undoneMos.filter((mo) => Boolean(mo.isOverdue)).length;
        const inProgressCount = undoneMos.filter((mo) => String(mo.state || '').toLowerCase() === 'progress').length;
        const detailParts = [
            overdueCount > 0 ? `${overdueCount} overdue` : '',
            inProgressCount > 0 ? `${inProgressCount} in progress` : '',
        ].filter(Boolean);
        popups.push({
            id: 'undone_manufacturings',
            eyebrow: 'ACTION NEEDED · PRODUCTION',
            title: 'Undone Manufacturing Orders',
            summary: `${undoneMos.length} Manufacturing Order(s) are still open${detailParts.length ? ` (${detailParts.join(', ')})` : ''}. Review and complete finished jobs or keep active work orders moving.`,
            count: undoneMos.length,
            urgentCount: overdueCount,
            tone: 'primary',
            actionLabel: isPublic ? 'Open Shop Floor MOs' : 'Open Manufacturing Orders',
            actionUrl: isPublic ? '/public/shop-floor' : '/shop-floor#manufacturing-orders',
            items: undoneMos.slice(0, 4).map((mo) => {
                const stateRaw = String(mo.state || '').toLowerCase();
                const badge = mo.isOverdue
                    ? (Number(mo.overdueDays || 0) > 0 ? `${mo.overdueDays}d Overdue` : 'Overdue')
                    : stateRaw === 'progress'
                        ? 'In Progress'
                        : stateRaw === 'paused'
                            ? 'Paused'
                            : 'Ready';
                return {
                    primary: `${mo.moName || 'MO'} · ${mo.clientName || mo.customer || 'Client'}`,
                    secondary: `${mo.productName || mo.product || 'Cutting Job'}${mo.area ? ` · ${mo.area}` : ''}`,
                    badge,
                    badgeTone: mo.isOverdue ? 'danger' : (stateRaw === 'progress' ? 'primary' : 'warning'),
                };
            }),
        });
    }
    return popups;
}
async function getRotatedOperatorActionPopup(options) {
    if (options.surface === 'authenticated' && !isEligibleForOperatorPopups(options.authUser)) {
        return { popup: null, position: 0, total: 0, availableIds: [] };
    }
    const excludeBoardLogs = Boolean(options.surface === 'authenticated'
        && options.authUser
        && (0, shopFloorReporting_1.isExcludedFromBoardLogs)({ name: options.authUser.displayName, email: options.authUser.email }));
    const [unmatchedLogs, pendingBoards, sharedWorkOrdersCache, userSnapshot] = await Promise.all([
        excludeBoardLogs
            ? Promise.resolve([])
            : (0, db_1.queryAll)(`SELECT id, product_name, quantity, customer_name, arrival_date, created_at, actor_name, gate, vehicle_registration
           FROM board_intake_queue
           WHERE reverted_at IS NULL
             AND status IN ('synced', 'pending', 'processing')
             AND (partner_id IS NULL OR partner_id = 0 OR customer_name = 'Pending Client Matching')
           ORDER BY COALESCE(arrival_date, created_at) DESC, created_at DESC
           LIMIT 50`, []).catch(() => []),
        excludeBoardLogs
            ? Promise.resolve([])
            : (0, repositories_1.getPendingShopFloorProcesses)({ status: 'pending' }).catch(() => []),
        options.cachedWorkOrders
            ? Promise.resolve(null)
            : (0, repositories_1.getShopFloorSharedCache)('shop-floor:shared-work-orders:v1').catch(() => null),
        options.cachedWorkOrders || !options.authUser?.email
            ? Promise.resolve(null)
            : (0, repositories_1.getShopFloorDashboardSnapshot)(options.authUser.email.trim().toLowerCase()).catch(() => null),
    ]);
    const workOrders = options.cachedWorkOrders
        || sharedWorkOrdersCache?.data?.workOrders
        || userSnapshot?.data?.workOrders
        || [];
    const available = buildOperatorActionPopupsFromData({
        surface: options.surface,
        excludeBoardLogs,
        unmatchedLogs,
        pendingBoards,
        workOrders,
    });
    const selection = selectNextOperatorActionPopup(available, normalizePopupCategoryId(options.lastShownId));
    return {
        ...selection,
        availableIds: available.map((p) => p.id),
    };
}
