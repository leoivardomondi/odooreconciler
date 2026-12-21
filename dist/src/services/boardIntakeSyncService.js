"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.processBoardIntakePurchaseOrderFulfillmentLegacy = void 0;
exports.getBoardIntakeEntryPriority = getBoardIntakeEntryPriority;
exports.escapeHtml = escapeHtml;
exports.computeCumulativeBoardIntakeStatus = computeCumulativeBoardIntakeStatus;
exports.getPriorActiveBoardIntakeQuantity = getPriorActiveBoardIntakeQuantity;
exports.buildBoardIntakeChatterHtml = buildBoardIntakeChatterHtml;
exports.resolveBoardIntakeStakeholders = resolveBoardIntakeStakeholders;
exports.processBoardIntakePurchaseOrderFulfillment = processBoardIntakePurchaseOrderFulfillment;
exports.reconcileRetroactiveBoardLogsForLinkedPos = reconcileRetroactiveBoardLogsForLinkedPos;
exports.reconcileStuckBoardIntakeReceipts = reconcileStuckBoardIntakeReceipts;
exports.checkAndWarnPurchaseOrdersForManualBoardIntake = checkAndWarnPurchaseOrdersForManualBoardIntake;
exports.findSubstrateMismatchCandidatesForClient = findSubstrateMismatchCandidatesForClient;
exports.doesSaleOrderLinesMatchSubstrateMismatch = doesSaleOrderLinesMatchSubstrateMismatch;
exports.syncBoardIntakeEntry = syncBoardIntakeEntry;
exports.revertBoardIntakeEntry = revertBoardIntakeEntry;
exports.transferBoardIntakeEntriesToClient = transferBoardIntakeEntriesToClient;
exports.matchBoardIntakeToClientImmediate = matchBoardIntakeToClientImmediate;
exports.completeBoardIntakeClientMatchInBackground = completeBoardIntakeClientMatchInBackground;
exports.matchBoardIntakeToClient = matchBoardIntakeToClient;
exports.retryDueBoardIntakeEntries = retryDueBoardIntakeEntries;
exports.cleanPreexistingMismatchChatter = cleanPreexistingMismatchChatter;
exports.startBoardIntakeSyncInterval = startBoardIntakeSyncInterval;
const repositories_1 = require("../models/repositories");
const shopFloor_1 = require("../routes/shopFloor");
const db_1 = require("../models/db");
const stockMirrorService_1 = require("./stockMirrorService");
const logService_1 = require("./logService");
const odooClient_1 = require("./odooClient");
const boardProductClassifier_1 = require("./boardProductClassifier");
const odooActivityService_1 = require("./odooActivityService");
const poJobSummaryAuditService_1 = require("./poJobSummaryAuditService");
const boardIntakeEmailNotificationService_1 = require("./boardIntakeEmailNotificationService");
const AUTO_RETRY_INTERVAL_MS = 30 * 1000;
const BOARD_SYNC_ENTRY_TIMEOUT_MS = 90 * 1000;
const BOARD_SYNC_BATCH_WATCHDOG_MS = 3 * 60 * 1000;
const BOARD_SYNC_SLA_ESCALATION_MS = 5 * 60 * 1000;
function parseQueueTimestampMs(value) {
    if (!value)
        return 0;
    const trimmed = String(value).trim();
    if (!trimmed)
        return 0;
    const iso = trimmed.includes('T')
        ? trimmed
        : `${trimmed.replace(' ', 'T')}Z`;
    const parsed = Date.parse(iso);
    return Number.isFinite(parsed) ? parsed : 0;
}
/**
 * Determine Odoo RPC priority for a board intake log so logs always sync within 5–30 minutes:
 * - Fresh/newly matched ('pending') and stale-recovered ('processing') logs run at 'high' priority.
 * - First retry ('failed', retry_count < 2) within 5 minutes runs at 'background' so it doesn't
 *   interrupt active PO/Job Summary or night PO Bill calls.
 * - Any log waiting >= 5 minutes (or on retry >= 2) automatically escalates to 'high' priority so
 *   it can never starve in the background queue.
 */
function getBoardIntakeEntryPriority(entry, nowMs = Date.now()) {
    if (entry.status === 'pending' || entry.status === 'processing') {
        return 'high';
    }
    if (Number(entry.retry_count || 0) >= 2) {
        return 'high';
    }
    const referenceTs = parseQueueTimestampMs(entry.matched_at || entry.created_at);
    if (!referenceTs || nowMs - referenceTs >= BOARD_SYNC_SLA_ESCALATION_MS) {
        return 'high';
    }
    return 'background';
}
let intervalHandle = null;
let batchPromise = null;
let batchStartedAt = 0;
const activeInMemoryBoardSyncIds = new Set();
let retroactiveReconcileInProgress = false;
let lastRetroactiveReconcileAt = 0;
const MIN_RETROACTIVE_RECONCILE_INTERVAL_MS = 15 * 60 * 1000;
function escapeHtml(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}
/**
 * Computes cumulative received boards and remaining balance by combining
 * prior partial board intake logs (from board_intake_queue) and Odoo reserved qty
 * with the current intake log quantity.
 */
function computeCumulativeBoardIntakeStatus(input) {
    const needed = Math.max(0, Number(input.qtyNeeded || 0));
    const loggedNow = Math.max(0, Number(input.qtyLoggedNow || 0));
    const priorSupplied = Math.max(0, Number(input.priorLoggedQty || 0), Number(input.odooQtyReserved || 0));
    const totalSupplied = Math.round((priorSupplied + loggedNow) * 100) / 100;
    const balanceRemaining = needed > 0 ? Math.max(0, Math.round((needed - totalSupplied) * 100) / 100) : 0;
    const allReceived = needed > 0 && balanceRemaining <= 0;
    return {
        priorSupplied: Math.round(priorSupplied * 100) / 100,
        totalSupplied,
        balanceRemaining,
        allReceived,
        isCompletionOfPartial: allReceived && priorSupplied > 0,
    };
}
/**
 * Sum all prior active (non-reverted) board intake logs for the same client & board product
 * within the lookback window, excluding the current log entry.
 */
async function getPriorActiveBoardIntakeQuantity(input) {
    const partnerId = Number(input.partnerId || 0);
    const productId = Number(input.productId || 0);
    if (!partnerId || !productId)
        return 0;
    const days = Math.max(1, Number(input.lookbackDays || 30));
    const cutoffExpr = (0, db_1.getDatabaseDialect)() === 'mysql'
        ? `DATE_SUB(CURRENT_TIMESTAMP, INTERVAL ${days} DAY)`
        : `datetime(CURRENT_TIMESTAMP, '-${days} days')`;
    try {
        const rows = await (0, db_1.queryAll)(`SELECT quantity FROM board_intake_queue
       WHERE partner_id = ?
         AND product_id = ?
         AND id != ?
         AND reverted_at IS NULL
         AND status != 'reverted'
         AND created_at >= ${cutoffExpr}`, [partnerId, productId, input.excludeEntryId]);
        return rows.reduce((sum, r) => sum + Math.max(0, Number(r.quantity || 0)), 0);
    }
    catch {
        return 0;
    }
}
function buildBoardIntakeChatterHtml(options) {
    const safeCustomerName = escapeHtml(options.customerName);
    const safeProductName = escapeHtml(options.productName);
    const safeGate = options.gate ? escapeHtml(String(options.gate).trim()) : '';
    const safeVehicleReg = options.vehicleRegistration ? escapeHtml(String(options.vehicleRegistration).trim()) : '';
    const safeArrivalTime = options.arrivalTime ? escapeHtml(String(options.arrivalTime).trim()) : '';
    const safeActor = escapeHtml(options.actorName || 'Operator');
    const qtyNum = Number(options.quantity || 0);
    const neededNum = options.qtyNeeded != null && Number.isFinite(Number(options.qtyNeeded)) ? Number(options.qtyNeeded) : null;
    const priorNum = options.previouslyLogged != null && Number.isFinite(Number(options.previouslyLogged))
        ? Math.max(0, Number(options.previouslyLogged))
        : 0;
    const totalReceivedNum = options.totalReceived != null && Number.isFinite(Number(options.totalReceived))
        ? Math.max(0, Number(options.totalReceived))
        : priorNum + qtyNum;
    const balanceNum = options.balanceRemaining != null && Number.isFinite(Number(options.balanceRemaining))
        ? Math.max(0, Number(options.balanceRemaining))
        : (neededNum != null ? Math.max(0, neededNum - totalReceivedNum) : null);
    const lines = [];
    // 1. Start with tagging the responsible sales person or both Candy & Sharon always
    if (options.mentionHtml && options.mentionHtml.trim().length > 0) {
        lines.push(options.mentionHtml.trim());
    }
    // 2. Tree log emoji (🪵) is strictly removed
    lines.push(`<strong>Board log completed (Operator Mobile App)</strong>`, `• <strong>Client:</strong> ${safeCustomerName}`, `• <strong>Board:</strong> ${safeProductName}`, `• <strong>Quantity Logged Now:</strong> ${qtyNum} sheet${qtyNum === 1 ? '' : 's'}`);
    if (priorNum > 0) {
        lines.push(`• <strong>Previously Logged:</strong> ${priorNum} sheet${priorNum === 1 ? '' : 's'}`);
    }
    if (neededNum != null && neededNum > 0) {
        lines.push(`• <strong>Total Required:</strong> ${neededNum} sheet${neededNum === 1 ? '' : 's'}`);
        if (priorNum > 0) {
            lines.push(`• <strong>Total Received So Far:</strong> ${totalReceivedNum} / ${neededNum} sheet${neededNum === 1 ? '' : 's'}`);
        }
        if (balanceNum != null && balanceNum > 0 && options.noBackorder) {
            lines.push(`• <strong>Balance Remaining:</strong> <span style="color:#15803d;font-weight:bold;">0 sheets (Closed — No backorder expected)</span>`, `<p style="margin-top:8px;padding:8px 12px;background:#f0fdf4;border-left:4px solid #22c55e;color:#166534;border-radius:4px;">` +
                `✅ <strong>COMPLETE INTAKE (NO BACKORDER):</strong> ${totalReceivedNum} of ${neededNum} originally listed sheet${neededNum === 1 ? '' : 's'} logged. Operator confirmed no more boards are expected — requirement closed with no backorder.` +
                `</p>`);
        }
        else if (balanceNum != null && balanceNum > 0) {
            lines.push(`• <strong>Balance Remaining:</strong> <span style="color:#b91c1c;font-weight:bold;">${balanceNum} sheet${balanceNum === 1 ? '' : 's'} needed</span>`, `<p style="margin-top:8px;padding:8px 12px;background:#fef2f2;border-left:4px solid #ef4444;color:#991b1b;border-radius:4px;">` +
                `⚠️ <strong>PARTIAL INTAKE:</strong> ${qtyNum} sheet${qtyNum === 1 ? '' : 's'} logged${priorNum > 0 ? ` (${totalReceivedNum} of ${neededNum} received so far)` : ''}, balance <strong>${balanceNum} sheet${balanceNum === 1 ? '' : 's'}</strong> still required for ${options.moName ? escapeHtml(options.moName) : 'this MO'}. Stock requirement of ${balanceNum} board${balanceNum === 1 ? '' : 's'} remains active before cutting/completion can start.` +
                `</p>`);
        }
        else {
            lines.push(`• <strong>Balance Remaining:</strong> <span style="color:#15803d;font-weight:bold;">0 sheets (All Received)</span>`, `<p style="margin-top:8px;padding:8px 12px;background:#f0fdf4;border-left:4px solid #22c55e;color:#166534;border-radius:4px;">` +
                `✅ <strong>ALL RECEIVED (COMPLETE INTAKE):</strong> ${priorNum > 0 ? `${priorNum} previously logged + ${qtyNum} logged now = ${totalReceivedNum} of ${neededNum} sheets received` : `All ${neededNum} sheets received`} and allocated in stock.` +
                `</p>`);
        }
    }
    if (options.moName)
        lines.push(`• <strong>Manufacturing Order:</strong> ${escapeHtml(options.moName)}`);
    if (safeGate && safeGate !== '—') {
        lines.push(`• <strong>Gate:</strong> ${safeGate}`);
    }
    if (safeVehicleReg && safeVehicleReg !== '—') {
        lines.push(`• <strong>Vehicle Reg:</strong> ${safeVehicleReg}`);
    }
    if (safeArrivalTime && safeArrivalTime !== '—') {
        lines.push(`• <strong>Arrival Time:</strong> ${safeArrivalTime}`);
    }
    if (options.reportDate) {
        lines.push(`• <strong>Date:</strong> ${escapeHtml(options.reportDate)}`);
    }
    lines.push(`• <strong>Logged by:</strong> ${safeActor}`);
    // 3. If related sales order has Purchase Order for the same board, add text asking to communicate with operators
    if (options.hasBoardPo) {
        const poRef = options.boardPoNames && options.boardPoNames.length > 0
            ? ` (${options.boardPoNames.map(escapeHtml).join(', ')})`
            : '';
        lines.push(`<p style="margin-top:8px;padding:8px 12px;background:#fff7ed;border-left:4px solid #ea580c;color:#9a3412;border-radius:4px;">` +
            `⚠️ <strong>Purchase Order Notice${poRef}:</strong> A Purchase Order exists for this board under this Sales Order. Please communicate with the operators on whether this is a purchase or not.` +
            `</p>`);
    }
    return lines.join('<br/>\n');
}
async function resolveBoardIntakeStakeholders(client, soUserId, cachedCandySharon) {
    let responsibleSalesperson = null;
    if (soUserId) {
        try {
            const users = await client.readRecords('res.users', [soUserId], ['id', 'name', 'login', 'partner_id']);
            const u = users[0];
            if (u) {
                const pId = Array.isArray(u.partner_id) ? Number(u.partner_id[0]) : null;
                const nameLower = (u.name || '').trim().toLowerCase();
                if (!nameLower.includes('administrator') && !nameLower.includes('odoobot')) {
                    responsibleSalesperson = {
                        name: u.name,
                        partnerId: pId,
                    };
                }
            }
        }
        catch {
            responsibleSalesperson = null;
        }
    }
    const tags = [];
    if (responsibleSalesperson) {
        tags.push(responsibleSalesperson);
    }
    else {
        // Fall back to tagging both Candy and Sharon always
        const [candy, sharon] = cachedCandySharon
            ? await cachedCandySharon
            : await Promise.all([
                (0, poJobSummaryAuditService_1.findOdooUserByTerm)(client, 'Candy').catch(() => null),
                (0, poJobSummaryAuditService_1.findOdooUserByTerm)(client, 'Sharon').catch(() => null),
            ]);
        if (candy) {
            tags.push({ name: candy.name, partnerId: candy.partnerId });
        }
        else {
            tags.push({ name: 'Candy', partnerId: null });
        }
        if (sharon) {
            tags.push({ name: sharon.name, partnerId: sharon.partnerId });
        }
        else {
            tags.push({ name: 'Sharon', partnerId: null });
        }
    }
    const mentionParts = tags.map((t) => {
        if (t.partnerId) {
            return `<a href="#" data-oe-model="res.partner" data-oe-id="${t.partnerId}">@${escapeHtml(t.name)}</a>`;
        }
        return `@${escapeHtml(t.name)}`;
    });
    const mentionHtml = mentionParts.join(' ');
    const partnerIds = tags
        .map((t) => t.partnerId)
        .filter((id) => typeof id === 'number' && id > 0);
    return { mentionHtml, partnerIds };
}
async function processBoardIntakePurchaseOrderFulfillment(client, entry, cachedCandySharon) {
    try {
        const partnerId = Number(entry.partner_id || 0);
        const productId = Number(entry.product_id || 0);
        const qtyNum = Number(entry.quantity || 0);
        if (!partnerId || !productId || qtyNum <= 0 || partnerId === 350)
            return null;
        const targetCompanyId = await client.getTargetCompanyIdValue();
        // 1. Find candidate Sales Orders for this customer
        const salesOrders = await client.searchReadRecords('sale.order', {
            domain: [
                ['company_id', '=', targetCompanyId],
                ['partner_id', '=', partnerId],
                ['state', 'not in', ['cancel']],
            ],
            fields: ['id', 'name', 'partner_id', 'user_id'],
            limit: 50,
            order: 'id desc',
        });
        // 2. Find candidate MOs for target company
        const activeMos = await client.searchReadRecords('mrp.production', {
            domain: [
                ['company_id', '=', targetCompanyId],
                ['state', 'in', ['confirmed', 'progress', 'to_close']],
            ],
            fields: ['id', 'name', 'origin'],
            limit: 100,
        });
        const originNames = new Set();
        const soMap = new Map();
        for (const so of salesOrders) {
            originNames.add(so.name);
            soMap.set(so.name, {
                id: so.id,
                name: so.name,
                userId: Array.isArray(so.user_id) ? so.user_id[0] : null,
                userName: Array.isArray(so.user_id) ? so.user_id[1] : null,
            });
        }
        const moMap = new Map();
        for (const mo of activeMos) {
            if (mo.origin) {
                const extracted = (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(mo.origin) || mo.origin;
                if (soMap.has(extracted) || soMap.has(mo.origin)) {
                    originNames.add(mo.name);
                    originNames.add(mo.origin);
                    if (extracted)
                        originNames.add(extracted);
                    moMap.set(mo.name, mo.id);
                    moMap.set(mo.origin, mo.id);
                    if (extracted)
                        moMap.set(extracted, mo.id);
                }
            }
        }
        const candidateOrigins = Array.from(originNames);
        if (!candidateOrigins.length)
            return null;
        // 3. Find active Purchase Orders in target company
        const purchaseOrders = await client.searchReadRecords('purchase.order', {
            domain: [
                ['company_id', '=', targetCompanyId],
                ['origin', 'in', candidateOrigins],
                ['state', 'in', ['to approve', 'purchase', 'draft', 'sent']],
            ],
            fields: ['id', 'name', 'state', 'origin', 'partner_id'],
            limit: 50,
            order: 'id desc',
        });
        if (!purchaseOrders.length)
            return null;
        // 4. Find PO lines matching this board product
        const poIds = purchaseOrders.map((p) => p.id);
        const poLines = await client.searchReadRecords('purchase.order.line', {
            domain: [
                ['order_id', 'in', poIds],
                ['product_id', '=', productId],
            ],
            fields: ['id', 'order_id', 'product_id', 'product_qty', 'qty_received'],
            limit: 100,
        });
        if (!poLines.length)
            return null;
        // Prioritize PO in 'to approve' (waiting for approval) and 'purchase' (already approved).
        // RULE: "only approve a PURCHASE ORDER if its waiting for approval."
        // If a PO is in 'draft' or 'sent', we do NOT approve it and do NOT fulfill via receipt.
        let eligiblePo = null;
        let eligibleLine = null;
        for (const po of purchaseOrders) {
            if (po.state === 'to approve') {
                const line = poLines.find((l) => (Array.isArray(l.order_id) ? l.order_id[0] : 0) === po.id);
                if (line) {
                    eligiblePo = po;
                    eligibleLine = line;
                    break;
                }
            }
        }
        if (!eligiblePo) {
            for (const po of purchaseOrders) {
                if (po.state === 'purchase') {
                    const line = poLines.find((l) => (Array.isArray(l.order_id) ? l.order_id[0] : 0) === po.id);
                    if (line) {
                        eligiblePo = po;
                        eligibleLine = line;
                        break;
                    }
                }
            }
        }
        if (!eligiblePo || !eligibleLine) {
            return null;
        }
        let autoApproved = false;
        let currentPoState = eligiblePo.state;
        // STRICT RULE: Only approve if 'to approve'
        if (currentPoState === 'to approve') {
            try {
                await client.callRecordMethod('purchase.order', 'button_approve', [eligiblePo.id]);
            }
            catch (apprErr) {
                // Fallback to button_confirm only if button_approve failed on 'to approve'
                await client.callRecordMethod('purchase.order', 'button_confirm', [eligiblePo.id]).catch(() => null);
            }
            const refreshed = await client.readRecords('purchase.order', [eligiblePo.id], ['state']);
            currentPoState = refreshed[0]?.state || 'purchase';
            autoApproved = true;
        }
        if (currentPoState !== 'purchase') {
            return null;
        }
        // 5. Find incoming receipt picking for this approved PO
        const pickings = await client.searchReadRecords('stock.picking', {
            domain: [
                ['company_id', '=', targetCompanyId],
                ['picking_type_code', '=', 'incoming'],
                ['state', 'not in', ['done', 'cancel']],
                '|',
                ['origin', '=', eligiblePo.name],
                ['purchase_id', '=', eligiblePo.id],
            ],
            fields: ['id', 'name', 'state', 'origin', 'picking_type_code'],
            limit: 10,
            order: 'id asc',
        });
        if (!pickings.length) {
            const poWithPickings = await client.readRecords('purchase.order', [eligiblePo.id], ['picking_ids']).catch(() => []);
            const pickingIds = poWithPickings[0]?.picking_ids || [];
            if (pickingIds.length) {
                const extraPickings = await client.searchReadRecords('stock.picking', {
                    domain: [
                        ['id', 'in', pickingIds],
                        ['picking_type_code', '=', 'incoming'],
                        ['state', 'not in', ['done', 'cancel']],
                    ],
                    fields: ['id', 'name', 'state', 'origin', 'picking_type_code'],
                    limit: 10,
                }).catch(() => []);
                pickings.push(...extraPickings);
            }
        }
        if (!pickings.length) {
            return null;
        }
        // 6. Find open move for this board product
        const pickingIds = pickings.map((p) => p.id);
        const moves = await client.searchReadRecords('stock.move', {
            domain: [
                ['picking_id', 'in', pickingIds],
                ['product_id', '=', productId],
                ['state', 'not in', ['done', 'cancel']],
            ],
            fields: ['id', 'picking_id', 'product_id', 'product_uom_qty', 'quantity', 'state'],
            limit: 20,
        });
        if (!moves.length) {
            return null;
        }
        const targetMove = moves[0];
        const targetPickingId = Array.isArray(targetMove.picking_id) ? targetMove.picking_id[0] : targetMove.picking_id;
        const targetPicking = pickings.find((p) => p.id === targetPickingId) || pickings[0];
        const moveOrderedQty = Number(targetMove.product_uom_qty || 0);
        const qtyToFulfill = Math.min(qtyNum, moveOrderedQty > 0 ? moveOrderedQty : qtyNum);
        const surplusQty = Math.max(0, qtyNum - qtyToFulfill);
        // 1. Confirm & assign picking first to ensure all moves are allocated and move lines prepared
        if (targetPicking.state === 'draft') {
            await client.callRecordMethod('stock.picking', 'action_confirm', [targetPicking.id]).catch(() => null);
        }
        await client.callRecordMethod('stock.picking', 'action_assign', [targetPicking.id]).catch(() => null);
        // 2. CRITICAL MULTI-PRODUCT PO ISOLATION (Operations / Receipt Path):
        // A PO receipt often has multiple products (e.g. 3 different board items or hardware).
        // Logging ONE product must ONLY validate that specific product and ONLY the keyed-in quantity!
        // All other moves on the picking MUST have their done quantity explicitly zeroed out
        // so Odoo generates a backorder for the unreceived products and does NOT validate them.
        const allPickingMoves = await client.searchReadRecords('stock.move', {
            domain: [
                ['picking_id', '=', targetPicking.id],
                ['state', 'not in', ['done', 'cancel']],
            ],
            fields: ['id', 'product_id', 'product_uom_qty', 'quantity'],
            limit: 100,
        }).catch(() => []);
        const allPickingMoveLines = await client.searchReadRecords('stock.move.line', {
            domain: [['picking_id', '=', targetPicking.id]],
            fields: ['id', 'move_id', 'product_id', 'quantity'],
            limit: 200,
        }).catch(() => []);
        const movesToProcess = allPickingMoves.length > 0 ? allPickingMoves : [targetMove];
        const noBackorder = Boolean(entry.no_backorder);
        const hasOtherUnreceivedProducts = movesToProcess.some((move) => {
            const moveProdId = Array.isArray(move.product_id) ? move.product_id[0] : move.product_id;
            return moveProdId !== productId && Number(move.product_uom_qty || 0) > 0;
        });
        const shouldCancelPickingBackorder = noBackorder && !hasOtherUnreceivedProducts;
        for (const move of movesToProcess) {
            const moveProdId = Array.isArray(move.product_id) ? move.product_id[0] : move.product_id;
            const isTarget = moveProdId === productId;
            const targetDoneQty = isTarget ? qtyToFulfill : 0;
            // Multi-product PO isolation with short no-backorder receipt:
            // Cap only this target move's demand (product_uom_qty) to qtyToFulfill so Odoo
            // still creates a backorder for the other unreceived products on the picking.
            const moveWriteVals = isTarget && noBackorder && hasOtherUnreceivedProducts && qtyToFulfill < Number(move.product_uom_qty || 0)
                ? { product_uom_qty: qtyToFulfill, quantity: targetDoneQty }
                : { quantity: targetDoneQty };
            await client.writeRecord('stock.move', [move.id], moveWriteVals).catch(() => null);
            const relatedLines = allPickingMoveLines.filter((l) => {
                const lineMoveId = Array.isArray(l.move_id) ? l.move_id[0] : l.move_id;
                return lineMoveId === move.id;
            });
            if (relatedLines.length > 0) {
                if (isTarget) {
                    // Set first line to qtyToFulfill, any additional line for this move to 0
                    await client.writeRecord('stock.move.line', [relatedLines[0].id], { quantity: targetDoneQty }).catch(() => null);
                    if (relatedLines.length > 1) {
                        const extraIds = relatedLines.slice(1).map((l) => l.id);
                        await client.writeRecord('stock.move.line', extraIds, { quantity: 0 }).catch(() => null);
                    }
                }
                else {
                    // Non-target moves: zero out all move lines so Odoo generates backorders and does not validate them
                    const otherLineIds = relatedLines.map((l) => l.id);
                    await client.writeRecord('stock.move.line', otherLineIds, { quantity: 0 }).catch(() => null);
                }
            }
        }
        const actorEmail = String(entry.actor_email || 'operator@urbanvibeinteriordesign.co.ke');
        await client.populatePickingValidationMetadata(targetPicking.id, actorEmail).catch(() => null);
        const valResult = await client.callRecordMethod('stock.picking', 'button_validate', [targetPicking.id]).catch((err) => {
            console.warn('[BoardIntakeSyncService] button_validate error:', err);
            return null;
        });
        if (valResult && typeof valResult === 'object' && valResult.res_model) {
            try {
                const wizardContext = {
                    active_model: 'stock.picking',
                    active_id: targetPicking.id,
                    active_ids: [targetPicking.id],
                    button_validate_picking_ids: [targetPicking.id],
                    ...(valResult.context || {}),
                };
                const wizardMethod = shouldCancelPickingBackorder && valResult.res_model === 'stock.backorder.confirmation'
                    ? 'process_cancel_backorder'
                    : 'process';
                const wizardId = valResult.res_id;
                if (wizardId) {
                    await client.callRecordMethod(valResult.res_model, wizardMethod, [wizardId], { context: wizardContext });
                }
                else {
                    const createdWizId = await client.createRecord(valResult.res_model, {
                        pick_ids: [[6, 0, [targetPicking.id]]],
                    }, { context: wizardContext }).catch(() => null);
                    if (createdWizId) {
                        await client.callRecordMethod(valResult.res_model, wizardMethod, [createdWizId], { context: wizardContext });
                    }
                }
            }
            catch (wizErr) {
                console.warn('[BoardIntakeSyncService] Backorder wizard note:', wizErr);
            }
        }
        await client.populatePickingValidationMetadata(targetPicking.id, actorEmail).catch(() => null);
        // Verify whether the picking actually transitioned to 'done' in Odoo
        const refreshed = typeof client.readRecords === 'function'
            ? await client.readRecords('stock.picking', [targetPicking.id], ['id', 'state']).catch(() => [])
            : await client.searchReadRecords('stock.picking', { domain: [['id', '=', targetPicking.id]], fields: ['id', 'state'], limit: 1 }).catch(() => []);
        const isActuallyValidated = refreshed[0]?.state === 'done' || targetPicking.state === 'done';
        const safeCustomerName = escapeHtml(entry.customer_name);
        const safeProductName = escapeHtml(entry.product_name);
        const safeActor = escapeHtml(entry.actor_name || entry.actor_email || 'Operator');
        const orig = eligiblePo.origin ? String(eligiblePo.origin).trim() : '';
        const extractedSo = (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(orig);
        const linkedSo = (orig ? soMap.get(orig) : undefined) ?? (extractedSo ? soMap.get(extractedSo) : undefined) ?? null;
        const { mentionHtml, partnerIds } = await resolveBoardIntakeStakeholders(client, linkedSo?.userId, cachedCandySharon);
        const validationBadge = isActuallyValidated
            ? (noBackorder ? '(Validated in Odoo — No Backorder)' : '(Validated in Odoo)')
            : '(Done quantities staged - Awaiting Backorder Confirmation in Odoo)';
        const validationExplanation = isActuallyValidated
            ? `<em>Stock was received officially via the supplier receipt.${noBackorder ? ' Operator confirmed no backorder is expected.' : ''} Manual inventory adjustment was bypassed to prevent duplicate stock.</em>`
            : `<em>Done quantities have been recorded on receipt ${escapeHtml(targetPicking.name || 'WH/IN/...')}. Please confirm the backorder in Odoo to finalize stock. Manual inventory adjustment was bypassed to prevent duplicate stock.</em>`;
        const fulfillmentChatterHtml = [
            mentionHtml,
            `<div style="margin-top:8px;padding:12px 14px;background:#f0fdf4;border-left:5px solid #22c55e;color:#166534;border-radius:4px;line-height:1.6;">` +
                `<strong>✅ Gate Board Intake: Received via Purchase Receipt</strong><br/>` +
                `• <strong>Board:</strong> ${safeProductName}<br/>` +
                `• <strong>Quantity Received:</strong> ${qtyToFulfill} sheet${qtyToFulfill === 1 ? '' : 's'}${surplusQty > 0 ? ` (+${surplusQty} surplus sheets)` : ''}${noBackorder ? ' <strong>(No Backorder — closed short receipt)</strong>' : ''}<br/>` +
                `• <strong>Responsible Operator:</strong> <strong>${safeActor}</strong><br/>` +
                `• <strong>Client:</strong> ${safeCustomerName}<br/>` +
                `• <strong>Purchase Order:</strong> <strong>${escapeHtml(eligiblePo.name)}</strong> (${autoApproved ? 'Approved automatically from Waiting for Approval' : 'Already Approved'})<br/>` +
                `• <strong>Receipt:</strong> <strong>${escapeHtml(targetPicking.name || 'WH/IN/...')}</strong> ${validationBadge}<br/>` +
                `• <strong>Gate & Vehicle:</strong> ${escapeHtml(entry.gate || 'Gate')} · ${escapeHtml(entry.vehicle_registration || '—')}<br/>` +
                `<br/>` +
                validationExplanation +
                `</div>`,
        ].join('<br/>\n');
        await client.postModelChatterMessage('purchase.order', eligiblePo.id, fulfillmentChatterHtml, partnerIds, {
            skipSoSync: Boolean(linkedSo?.id),
            dedupeSnippet: `Gate Board Intake: Received via Purchase Receipt• Board: ${safeProductName}`,
            checkExisting: true,
        }).catch(() => null);
        await client.postModelChatterMessage('stock.picking', targetPicking.id, fulfillmentChatterHtml, undefined, {
            dedupeSnippet: `Gate Board Intake: Received via Purchase Receipt• Board: ${safeProductName}`,
            checkExisting: true,
        }).catch(() => null);
        if (linkedSo?.id) {
            await client.postModelChatterMessage('sale.order', linkedSo.id, fulfillmentChatterHtml, partnerIds, {
                skipSoSync: true,
                dedupeSnippet: `Gate Board Intake: Received via Purchase Receipt• Board: ${safeProductName}`,
                checkExisting: true,
            }).catch(() => null);
        }
        const moId = (orig ? moMap.get(orig) : undefined) ?? (extractedSo ? moMap.get(extractedSo) : undefined);
        if (moId) {
            await client.postModelChatterMessage('mrp.production', moId, fulfillmentChatterHtml, partnerIds, {
                skipSoSync: true,
                dedupeSnippet: `Gate Board Intake: Received via Purchase Receipt• Board: ${safeProductName}`,
                checkExisting: true,
            }).catch(() => null);
        }
        await (0, logService_1.logEvent)('info', 'Board intake fulfilled via purchase order receipt', {
            poId: eligiblePo.id,
            poName: eligiblePo.name,
            pickingId: targetPicking.id,
            pickingName: targetPicking.name,
            productId,
            qtyFulfilled: qtyToFulfill,
            surplusQty,
            operator: safeActor,
            autoApproved,
        }).catch(() => null);
        return {
            fulfilledViaReceipt: true,
            poId: eligiblePo.id,
            poName: eligiblePo.name,
            pickingId: targetPicking.id,
            pickingName: targetPicking.name,
            qtyFulfilled: qtyToFulfill,
            surplusQty,
            poState: currentPoState,
            autoApproved,
        };
    }
    catch (err) {
        console.error('[BoardIntakeSyncService] Error in processBoardIntakePurchaseOrderFulfillment:', err);
        return null;
    }
}
exports.processBoardIntakePurchaseOrderFulfillmentLegacy = processBoardIntakePurchaseOrderFulfillment;
/**
 * Scans recent manual board intake logs (last 14 days) that were processed as client-supply
 * to check if a connected MO or SO now has a confirmed/linked Purchase Order in Odoo.
 * If a matching PO with open receipt picking is found:
 * 1. Validates the receipt picking in Odoo (button_validate).
 * 2. Reverses the earlier temporary manual stock addition to prevent duplicate inventory.
 * 3. Updates the board_intake_queue record to is_purchase = 1 with the PO reference.
 * 4. Posts an itemized chatter note on PO, Picking, SO, and MO.
 */
async function reconcileRetroactiveBoardLogsForLinkedPos(client, cachedCandySharon, force = false) {
    const result = { matchedCount: 0, logsFulfilled: [] };
    if (retroactiveReconcileInProgress)
        return result;
    const now = Date.now();
    if (!force && now - lastRetroactiveReconcileAt < MIN_RETROACTIVE_RECONCILE_INTERVAL_MS) {
        return result;
    }
    retroactiveReconcileInProgress = true;
    lastRetroactiveReconcileAt = now;
    try {
        const recentLogs = await (0, db_1.queryAll)(`SELECT id, product_id, product_name, partner_id, customer_name, quantity, actor_name, actor_email,
              vehicle_registration, arrival_date, arrival_time, gate, is_purchase, purchase_order_reference, no_backorder, odoo_stock_quantity
       FROM board_intake_queue
       WHERE status = 'synced' AND reverted_at IS NULL AND (is_purchase = 0 OR is_purchase IS NULL)
         AND created_at >= ${(0, db_1.getDatabaseDialect)() === 'mysql' ? 'DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 14 DAY)' : "datetime(CURRENT_TIMESTAMP, '-14 days')"}
       ORDER BY created_at DESC LIMIT 30`);
        if (!recentLogs.length)
            return result;
        // Bulk pre-check: find which logged board products actually have an active PO line in 'to approve' or 'purchase'
        // so we don't fire 30 x 4 = 120 individual Odoo RPC calls when no matching PO lines exist.
        const uniqueProductIds = [...new Set(recentLogs.map((l) => Number(l.product_id || 0)).filter((id) => id > 0))];
        if (!uniqueProductIds.length)
            return result;
        const targetCompanyId = await client.getTargetCompanyIdValue();
        const candidatePoLines = await client.searchReadRecords('purchase.order.line', {
            domain: [
                ['product_id', 'in', uniqueProductIds],
                ['order_id.company_id', '=', targetCompanyId],
                ['order_id.state', 'in', ['to approve', 'purchase']],
            ],
            fields: ['id', 'product_id'],
            limit: 200,
        }).catch(() => []);
        const productsWithActivePo = new Set(candidatePoLines
            .map((l) => (Array.isArray(l.product_id) ? l.product_id[0] : 0))
            .filter((id) => id > 0));
        if (!productsWithActivePo.size)
            return result;
        const candidateLogs = recentLogs.filter((l) => productsWithActivePo.has(Number(l.product_id || 0)));
        for (const log of candidateLogs) {
            try {
                const poFulfillment = await processBoardIntakePurchaseOrderFulfillment(client, log, cachedCandySharon);
                if (poFulfillment?.fulfilledViaReceipt) {
                    // Reconcile manual stock if previously added to avoid double counting
                    if (poFulfillment.qtyFulfilled > 0) {
                        await client.removeBoardsFromStock({
                            productId: Number(log.product_id),
                            quantity: poFulfillment.qtyFulfilled,
                        }).catch((err) => {
                            console.warn('[BoardIntakeSyncService] Note reversing previous manual stock after PO receipt fulfillment:', err);
                        });
                    }
                    await (0, repositories_1.updateBoardIntakeQueueEntry)(log.id, {
                        status: 'synced',
                        isPurchase: 1,
                        purchaseOrderReference: poFulfillment.poName,
                    });
                    result.matchedCount += 1;
                    result.logsFulfilled.push(log.id);
                    await (0, logService_1.logEvent)('info', 'Retroactive board intake matched to newly connected Purchase Order receipt', {
                        boardIntakeId: log.id,
                        productName: log.product_name,
                        customerName: log.customer_name,
                        poName: poFulfillment.poName,
                        pickingName: poFulfillment.pickingName,
                        qtyFulfilled: poFulfillment.qtyFulfilled,
                    }).catch(() => undefined);
                }
            }
            catch (logErr) {
                console.warn(`[BoardIntakeSyncService] Failed checking retroactive PO fulfillment for log ${log.id}:`, logErr);
            }
        }
    }
    catch (err) {
        console.error('[BoardIntakeSyncService] Error in reconcileRetroactiveBoardLogsForLinkedPos:', err);
    }
    finally {
        retroactiveReconcileInProgress = false;
    }
    return result;
}
/**
 * Auto-heals and completes validation on stuck or pending receipts in Odoo
 * where board intake was logged for purchase orders but the receipt remained in 'Ready' (assigned)
 * due to Odoo backorder confirmation requirements.
 */
async function reconcileStuckBoardIntakeReceipts(client) {
    const result = { validatedCount: 0, pickingNames: [] };
    try {
        const { reconcileLoggedPurchaseOrderReceipts } = await Promise.resolve().then(() => __importStar(require('./boardIntakePoBatchReconciliationService')));
        const report = await reconcileLoggedPurchaseOrderReceipts(client, { dryRun: false });
        result.validatedCount = report.validatedCount;
        result.pickingNames = report.targets
            .filter((t) => t.pickingState === 'done')
            .map((t) => t.pickingName);
    }
    catch (err) {
        console.error('[BoardIntakeSyncService] Error in reconcileStuckBoardIntakeReceipts:', err);
    }
    return result;
}
async function checkAndWarnPurchaseOrdersForManualBoardIntake(client, entry, cachedCandySharon) {
    try {
        const partnerId = Number(entry.partner_id || 0);
        const productId = Number(entry.product_id || 0);
        if (!partnerId || !productId || partnerId === 350)
            return [];
        const targetCompanyId = await client.getTargetCompanyIdValue();
        // 1. Find candidate Sales Orders for this customer
        const salesOrders = await client.searchReadRecords('sale.order', {
            domain: [
                ['company_id', '=', targetCompanyId],
                ['partner_id', '=', partnerId],
                ['state', 'not in', ['cancel']],
            ],
            fields: ['id', 'name', 'partner_id', 'user_id'],
            limit: 50,
            order: 'id desc',
        });
        // 2. Find candidate MOs for target company
        const activeMos = await client.searchReadRecords('mrp.production', {
            domain: [
                ['company_id', '=', targetCompanyId],
                ['state', 'in', ['confirmed', 'progress', 'to_close']],
            ],
            fields: ['id', 'name', 'origin'],
            limit: 100,
        });
        const originNames = new Set();
        const soMap = new Map();
        for (const so of salesOrders) {
            originNames.add(so.name);
            soMap.set(so.name, {
                id: so.id,
                name: so.name,
                userId: Array.isArray(so.user_id) ? so.user_id[0] : null,
                userName: Array.isArray(so.user_id) ? so.user_id[1] : null,
            });
        }
        const moMap = new Map();
        for (const mo of activeMos) {
            if (mo.origin) {
                const extracted = (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(mo.origin) || mo.origin;
                if (soMap.has(extracted) || soMap.has(mo.origin)) {
                    originNames.add(mo.name);
                    originNames.add(mo.origin);
                    if (extracted)
                        originNames.add(extracted);
                    moMap.set(mo.name, mo.id);
                    moMap.set(mo.origin, mo.id);
                    if (extracted)
                        moMap.set(extracted, mo.id);
                }
            }
        }
        const candidateOrigins = Array.from(originNames);
        if (!candidateOrigins.length)
            return [];
        // 3. Find Purchase Orders in target company (both unapproved and approved)
        const purchaseOrders = await client.searchReadRecords('purchase.order', {
            domain: [
                ['company_id', '=', targetCompanyId],
                ['origin', 'in', candidateOrigins],
                ['state', 'not in', ['cancel']],
            ],
            fields: ['id', 'name', 'state', 'origin', 'partner_id'],
            limit: 100,
            order: 'id desc',
        });
        if (!purchaseOrders.length)
            return [];
        // 4. Find PO lines matching this board product
        const poIds = purchaseOrders.map((p) => p.id);
        const poLines = await client.searchReadRecords('purchase.order.line', {
            domain: [
                ['order_id', 'in', poIds],
                ['product_id', '=', productId],
            ],
            fields: ['id', 'order_id', 'product_id', 'product_qty'],
            limit: 200,
        });
        if (!poLines.length)
            return [];
        const poLineMap = new Map();
        for (const line of poLines) {
            const pId = Array.isArray(line.order_id) ? line.order_id[0] : 0;
            if (pId) {
                poLineMap.set(pId, (poLineMap.get(pId) || 0) + Number(line.product_qty || 0));
            }
        }
        const warnings = [];
        const safeCustomerName = escapeHtml(entry.customer_name);
        const safeProductName = escapeHtml(entry.product_name);
        const safeActor = escapeHtml(entry.actor_name || entry.actor_email || 'Operator');
        const qtyNum = Number(entry.quantity || 0);
        for (const po of purchaseOrders) {
            if (!poLineMap.has(po.id))
                continue;
            const poLineQty = poLineMap.get(po.id) || 0;
            const isUnapproved = ['draft', 'sent', 'to approve'].includes(po.state);
            const isApproved = ['purchase', 'done'].includes(po.state);
            const poStateLabel = isUnapproved ? 'Yet to be approved' : isApproved ? 'Already approved' : po.state;
            const orig = po.origin ? String(po.origin).trim() : '';
            const extractedSo = (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(orig);
            const linkedSo = (orig ? soMap.get(orig) : undefined) ?? (extractedSo ? soMap.get(extractedSo) : undefined) ?? null;
            const vendorName = Array.isArray(po.partner_id) ? po.partner_id[1] : '';
            warnings.push({
                poId: po.id,
                poName: po.name,
                poState: po.state,
                poStateLabel,
                soId: linkedSo?.id ?? null,
                soName: linkedSo?.name ?? (extractedSo || orig || null),
                salespersonUserId: linkedSo?.userId ?? null,
                salespersonName: linkedSo?.userName ?? null,
                productName: String(entry.product_name || ''),
                quantityLogged: qtyNum,
                actorName: String(entry.actor_name || entry.actor_email || 'Operator'),
            });
            // Obsolete Warning Removed: Board intake logs are now the standard intake gate used to fulfill POs.
            // Posting "Board Intake vs Purchase Order Communication Needed" chatter is disabled to avoid false alarms.
        }
        if (warnings.length > 0) {
            await (0, logService_1.logEvent)('info', 'Manual board intake matched active/unapproved PO (chatter warning suppressed)', {
                partnerId,
                productId,
                productName: entry.product_name,
                operator: entry.actor_name,
                warningsCount: warnings.length,
                matchedPos: warnings.map((w) => ({ po: w.poName, state: w.poState, so: w.soName })),
            }).catch(() => null);
        }
        return warnings;
    }
    catch (err) {
        console.error('[BoardIntakeSyncService] Error checking matching POs for board intake:', err);
        return [];
    }
}
/**
 * Pure matcher: given a logged board name and a client's pending/loaded board requirements,
 * returns any active Sales Order(s) where the SO expected the SAME color & thickness but a
 * DIFFERENT substrate (e.g. Beech Particle 18mm expected, Beech MDF 18mm logged),
 * while ensuring that SO does NOT also expect the logged board itself.
 */
function findSubstrateMismatchCandidatesForClient(input) {
    const loggedAttr = (0, boardProductClassifier_1.extractBoardAttributes)(input.loggedBoardName);
    if (!loggedAttr.colorFamily || loggedAttr.substrate === 'other') {
        return [];
    }
    const allReqs = [...(input.pendingProcesses || []), ...(input.loadedProcesses || [])];
    const isSameSpecAsLogged = (productName) => {
        const a = (0, boardProductClassifier_1.extractBoardAttributes)(productName);
        return Boolean(a.colorFamily &&
            a.colorFamily === loggedAttr.colorFamily &&
            a.substrate === loggedAttr.substrate &&
            (a.thicknessMm === null || loggedAttr.thicknessMm === null || a.thicknessMm === loggedAttr.thicknessMm));
    };
    // Group all expected requirements by SO name so we can verify an SO doesn't also expect the logged board
    const expectedBySo = new Map();
    for (const proc of allReqs) {
        const soName = (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(proc.origin || null);
        if (!soName || !proc.product_name)
            continue;
        const key = soName.trim().toUpperCase();
        if (!expectedBySo.has(key))
            expectedBySo.set(key, []);
        expectedBySo.get(key).push(proc.product_name);
    }
    const results = [];
    const seenKeys = new Set();
    for (const proc of input.pendingProcesses || []) {
        if (Number(proc.qty_missing ?? proc.qty_needed ?? 0) <= 0)
            continue;
        const soName = (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(proc.origin || null);
        if (!soName || !proc.product_name)
            continue;
        const soKey = soName.trim().toUpperCase();
        // If this SO already expects the logged board too, do NOT flag a substrate mismatch
        const soProducts = expectedBySo.get(soKey) || [];
        if (soProducts.some((pName) => isSameSpecAsLogged(pName)))
            continue;
        const reqAttr = (0, boardProductClassifier_1.extractBoardAttributes)(proc.product_name);
        const sameColor = Boolean(reqAttr.colorFamily &&
            (reqAttr.colorFamily === loggedAttr.colorFamily ||
                reqAttr.colorFamily.includes(loggedAttr.colorFamily) ||
                loggedAttr.colorFamily.includes(reqAttr.colorFamily)));
        const differentSubstrate = reqAttr.substrate !== 'other' &&
            reqAttr.substrate !== loggedAttr.substrate;
        const compatibleThickness = reqAttr.thicknessMm === null ||
            loggedAttr.thicknessMm === null ||
            reqAttr.thicknessMm === loggedAttr.thicknessMm;
        if (!sameColor || !differentSubstrate || !compatibleThickness)
            continue;
        const dedupeKey = `${soKey}::${proc.product_name.trim().toLowerCase()}`;
        if (seenKeys.has(dedupeKey))
            continue;
        seenKeys.add(dedupeKey);
        results.push({
            soName: soKey,
            moName: proc.mo_name || '',
            expectedBoard: proc.product_name,
            loggedBoard: input.loggedBoardName,
            qtyNeeded: Number(proc.qty_missing || proc.qty_needed || 0),
        });
    }
    return results;
}
/**
 * Verifies that a Sales Order's actual order lines in Odoo contain the expected board
 * (or its Cutting Service line) and do NOT already contain the logged board's substrate.
 */
function doesSaleOrderLinesMatchSubstrateMismatch(lines, expectedBoardName, loggedBoardName) {
    const expAttr = (0, boardProductClassifier_1.extractBoardAttributes)(expectedBoardName);
    const logAttr = (0, boardProductClassifier_1.extractBoardAttributes)(loggedBoardName);
    if (!expAttr.colorFamily || expAttr.substrate === 'other' || logAttr.substrate === 'other') {
        return false;
    }
    let hasExpectedLine = false;
    let hasLoggedLine = false;
    for (const line of lines || []) {
        if (line.display_type)
            continue;
        const label = [Array.isArray(line.product_id) ? line.product_id[1] : '', String(line.name || '')]
            .filter(Boolean)
            .join(' ')
            .trim();
        if (!label)
            continue;
        const lineAttr = (0, boardProductClassifier_1.extractBoardAttributes)(label);
        if (!lineAttr.colorFamily || lineAttr.substrate === 'other')
            continue;
        const colorMatchesExp = lineAttr.colorFamily === expAttr.colorFamily ||
            lineAttr.colorFamily.includes(expAttr.colorFamily) ||
            expAttr.colorFamily.includes(lineAttr.colorFamily);
        const thicknessOkExp = expAttr.thicknessMm === null ||
            lineAttr.thicknessMm === null ||
            expAttr.thicknessMm === lineAttr.thicknessMm;
        if (colorMatchesExp && lineAttr.substrate === expAttr.substrate && thicknessOkExp) {
            hasExpectedLine = true;
        }
        const colorMatchesLog = lineAttr.colorFamily === logAttr.colorFamily ||
            lineAttr.colorFamily.includes(logAttr.colorFamily) ||
            logAttr.colorFamily.includes(lineAttr.colorFamily);
        const thicknessOkLog = logAttr.thicknessMm === null ||
            lineAttr.thicknessMm === null ||
            logAttr.thicknessMm === lineAttr.thicknessMm;
        if (colorMatchesLog && lineAttr.substrate === logAttr.substrate && thicknessOkLog) {
            hasLoggedLine = true;
        }
    }
    return hasExpectedLine && !hasLoggedLine;
}
async function notifySalespersonOnBoardSubstrateMismatch(client, entry) {
    const partnerId = Number(entry.partner_id || 0);
    if (partnerId <= 0 || !entry.product_name)
        return 0;
    const [pendingProcesses, loadedProcesses] = await Promise.all([
        (0, repositories_1.getPendingShopFloorProcesses)({ partnerId, status: 'pending' }).catch(() => []),
        (0, repositories_1.getPendingShopFloorProcesses)({ partnerId, status: 'loaded' }).catch(() => []),
    ]);
    const candidates = findSubstrateMismatchCandidatesForClient({
        loggedBoardName: entry.product_name,
        pendingProcesses,
        loadedProcesses,
    });
    if (!candidates.length)
        return 0;
    const uniqueSoNames = [...new Set(candidates.map((c) => c.soName))];
    const saleOrders = await client.searchReadRecords('sale.order', {
        domain: [
            ['name', 'in', uniqueSoNames],
            ['partner_id', '=', partnerId],
            ['state', 'in', ['sale', 'done']],
        ],
        fields: ['id', 'name', 'partner_id', 'user_id', 'create_uid', 'state', 'company_id'],
        limit: uniqueSoNames.length + 5,
    }).catch(() => []);
    const soByName = new Map();
    for (const so of saleOrders) {
        const companyId = Array.isArray(so.company_id) ? Number(so.company_id[0]) : 0;
        if (companyId === 3 || String(so.name || '').toUpperCase().startsWith('VA/'))
            continue;
        soByName.set(String(so.name || '').trim().toUpperCase(), so);
    }
    let createdCount = 0;
    for (const cand of candidates) {
        const so = soByName.get(cand.soName);
        if (!so)
            continue;
        // Verify this exact Sales Order has the expected board/cutting line and does NOT already have the logged board
        const soLines = await client.getSaleOrderLines(so.id).catch(() => []);
        if (soLines.length > 0 && !doesSaleOrderLinesMatchSubstrateMismatch(soLines, cand.expectedBoard, cand.loggedBoard)) {
            continue;
        }
        const salespersonId = (Array.isArray(so.user_id) ? Number(so.user_id[0]) : 0) ||
            (Array.isArray(so.create_uid) ? Number(so.create_uid[0]) : 0);
        if (!salespersonId)
            continue;
        const activitySummary = `EDIT ORDER LINE: Change ${cand.expectedBoard} to ${cand.loggedBoard}`;
        const openActivities = await (0, odooActivityService_1.findOpenActivities)(client, {
            modelName: 'sale.order',
            recordId: so.id,
        }).catch(() => []);
        const alreadyOpen = openActivities.some((act) => {
            const clean = (0, odooActivityService_1.stripSummaryTimestamp)(String(act.summary || ''));
            return (clean.includes('edit order line') &&
                clean.includes(cand.expectedBoard.toLowerCase()) &&
                clean.includes(cand.loggedBoard.toLowerCase()));
        });
        if (alreadyOpen)
            continue;
        const actorName = entry.matched_by
            ? `${entry.actor_name || entry.actor_email || 'Operator'} (Matched by ${entry.matched_by})`
            : (entry.actor_name || entry.actor_email || 'Operator');
        const activityId = await (0, odooActivityService_1.createTodoActivity)(client, {
            modelName: 'sale.order',
            recordId: so.id,
            userId: salespersonId,
            summary: activitySummary,
            noteLines: [
                `Sales Order: ${so.name} (Client: ${entry.customer_name})`,
                `Expected on SO / MO${cand.moName ? ` (${cand.moName})` : ''}: ${cand.expectedBoard} (${cand.qtyNeeded} sheet${cand.qtyNeeded === 1 ? '' : 's'})`,
                `Physically Logged at Gate: ${cand.loggedBoard} (${entry.quantity} sheet${Number(entry.quantity) === 1 ? '' : 's'}) by ${actorName}`,
                `Action Required: Please edit "${cand.expectedBoard}" into "${cand.loggedBoard}" in the Sales Order line (and its Cutting Service line if applicable) so production and billing match the physical board received.`,
            ],
        });
        createdCount += 1;
        await (0, logService_1.logEvent)('info', 'Board intake substrate mismatch: notified salesperson via SO activity', {
            boardIntakeId: entry.id,
            soId: so.id,
            soName: so.name,
            salespersonId,
            activityId,
            expectedBoard: cand.expectedBoard,
            loggedBoard: cand.loggedBoard,
            quantity: entry.quantity,
        }).catch(() => undefined);
    }
    return createdCount;
}
async function syncBoardIntakeEntry(id) {
    let entry = await (0, repositories_1.getBoardIntakeQueueEntry)(id);
    if (!entry)
        throw new Error('Board log was not found.');
    if (entry.reverted_at || entry.status === 'reverted')
        return { alreadyReverted: true };
    if (entry.status === 'synced')
        return { alreadySynced: true, stockQuantity: entry.odoo_stock_quantity };
    const partnerId = Number(entry.partner_id || 0);
    if (!partnerId || partnerId <= 0 || entry.customer_name === 'Pending Client Matching') {
        // Unmatched pending client intakes must not sync to Odoo or post notes until matched to a client
        return { pendingMatch: true };
    }
    if (entry.status === 'processing') {
        throw new Error('This board log is already synchronizing with Odoo.');
    }
    if (!await (0, repositories_1.claimBoardIntakeQueueEntry)(id)) {
        throw new Error('This board log was claimed by another synchronization attempt.');
    }
    activeInMemoryBoardSyncIds.add(id);
    try {
        entry = (await (0, repositories_1.getBoardIntakeQueueEntry)(id));
        const settings = await (0, repositories_1.getSettings)();
        const client = new odooClient_1.OdooClient(settings.odoo);
        let stockQuantity = entry.odoo_stock_quantity;
        const activeEntry = entry;
        const candySharonPromise = Promise.all([
            (0, poJobSummaryAuditService_1.findOdooUserByTerm)(client, 'Candy').catch(() => null),
            (0, poJobSummaryAuditService_1.findOdooUserByTerm)(client, 'Sharon').catch(() => null),
        ]);
        let poFulfillment = null;
        if (stockQuantity == null) {
            if (!(0, boardProductClassifier_1.isBoardProductName)(entry.product_name)) {
                throw new Error(`${entry.product_name} is not recognized as a physical board. Services and non-board products cannot receive stock quantities.`);
            }
            const stockable = await client.ensureBoardProductIsStockable(Number(entry.product_id));
            if (stockable.changed) {
                await (0, logService_1.logEvent)('warn', 'Odoo board product changed from consumable to stockable', {
                    boardIntakeId: id,
                    productId: entry.product_id,
                    productTemplateId: stockable.templateId,
                    productName: stockable.productName,
                }).catch(() => undefined);
            }
            // 1. Preventive check: Check if this board intake matches an active Purchase Order
            poFulfillment = await processBoardIntakePurchaseOrderFulfillment(client, entry, candySharonPromise).catch((err) => {
                console.error('[BoardIntakeSyncService] Error checking PO fulfillment:', err);
                return null;
            });
            if (poFulfillment?.fulfilledViaReceipt) {
                // Stock arrived through the PO receipt!
                // If there was any surplus beyond PO quantity, add only the surplus manually
                if (poFulfillment.surplusQty > 0) {
                    await client.addBoardsToStock({
                        productId: Number(entry.product_id),
                        quantity: poFulfillment.surplusQty,
                    });
                    await client.populateInventoryAdjustmentOperator(Number(entry.product_id), entry.actor_name).catch(() => null);
                }
                // Read fresh total available quantity from product in Odoo
                const prods = await client.readRecords('product.product', [Number(entry.product_id)], ['qty_available']).catch(() => []);
                stockQuantity = Number(prods[0]?.qty_available ?? entry.quantity);
            }
            else {
                // Normal client-supplied board intake: add via inventory adjustment
                const stockResult = await client.addBoardsToStock({
                    productId: Number(entry.product_id),
                    quantity: Number(entry.quantity),
                });
                stockQuantity = stockResult.newQty;
                const operatorAttributed = await client.populateInventoryAdjustmentOperator(Number(entry.product_id), entry.actor_name);
                if (!operatorAttributed) {
                    await (0, logService_1.logEvent)('warn', 'Odoo board inventory adjustment was not attributed to the operator', {
                        boardIntakeId: id,
                        productId: entry.product_id,
                        operatorName: entry.actor_name,
                    }).catch(() => undefined);
                }
                // If not fulfilled via PO receipt, check if there are unapproved/draft POs to warn
                await checkAndWarnPurchaseOrdersForManualBoardIntake(client, activeEntry, candySharonPromise).catch((err) => {
                    console.error('[BoardIntakeSyncService] Error checking matching POs for board intake warning:', err);
                });
            }
            await (0, repositories_1.updateBoardIntakeQueueEntry)(id, {
                status: 'processing',
                stockQuantity,
            });
            await (0, stockMirrorService_1.recordExactStockQuantity)(Number(entry.product_id), entry.product_name, stockQuantity);
        }
        const partnerId = Number(entry.partner_id || 0);
        const matchingMOs = partnerId > 0
            ? await client.findMOsForBoardIntake({
                productId: Number(entry.product_id),
                partnerId,
            })
            : [];
        if (matchingMOs.length) {
            // NOTE: We do NOT reduce the MO's required component quantity (product_uom_qty).
            // When an MO needs 10 boards and operator logs 5, the MO still requires 10 boards total,
            // 5 are added to stock and reserved via action_assign, and the remaining 5 boards
            // remain an active stock shortage / requirement (balance of 5).
            const reportDate = entry.arrival_date || new Intl.DateTimeFormat('en-CA', {
                timeZone: 'Africa/Nairobi',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
            }).format(new Date());
            const displayActorName = activeEntry.matched_by
                ? `${activeEntry.actor_name || activeEntry.actor_email || 'Operator'} (Matched to ${activeEntry.customer_name} by ${activeEntry.matched_by})`
                : (activeEntry.actor_name || activeEntry.actor_email || 'Operator');
            // Check existing prior partial board logs for this same client & board so cumulative totals
            // (e.g. 5 logged earlier + 10 logged now = 15 of 15) are accurately marked as All Received.
            const priorLoggedQty = await getPriorActiveBoardIntakeQuantity({
                partnerId: Number(activeEntry.partner_id || 0),
                productId: Number(activeEntry.product_id || 0),
                excludeEntryId: activeEntry.id,
            });
            // 1. Post to mrp.production chatter for all matching MOs
            await Promise.all(matchingMOs.map(async (mo) => {
                const { mentionHtml, partnerIds } = await resolveBoardIntakeStakeholders(client, mo.soUserId, candySharonPromise);
                const qtyNeeded = Number(mo.qtyNeeded || 0);
                const qtyLogged = Number(activeEntry.quantity || 0);
                const cumulative = computeCumulativeBoardIntakeStatus({
                    qtyNeeded,
                    qtyLoggedNow: qtyLogged,
                    priorLoggedQty,
                    odooQtyReserved: Number(mo.qtyReserved || 0),
                });
                if (cumulative.allReceived) {
                    await (0, repositories_1.markPendingShopFloorProcessesLoaded)({
                        partnerId: Number(activeEntry.partner_id || 0),
                        productId: Number(activeEntry.product_id || 0),
                        customerName: activeEntry.customer_name,
                        productName: activeEntry.product_name,
                        loadedBy: displayActorName,
                        quantity: cumulative.totalSupplied,
                        moId: mo.moId,
                        moName: mo.moName,
                    }).catch(() => undefined);
                }
                const chatterHtml = buildBoardIntakeChatterHtml({
                    customerName: activeEntry.customer_name,
                    productName: activeEntry.product_name,
                    quantity: activeEntry.quantity,
                    moName: mo.moName,
                    qtyNeeded: qtyNeeded > 0 ? qtyNeeded : null,
                    previouslyLogged: cumulative.priorSupplied > 0 ? cumulative.priorSupplied : null,
                    totalReceived: cumulative.totalSupplied,
                    balanceRemaining: qtyNeeded > 0 ? cumulative.balanceRemaining : null,
                    gate: activeEntry.gate,
                    vehicleRegistration: activeEntry.vehicle_registration,
                    arrivalTime: activeEntry.arrival_time,
                    reportDate,
                    actorName: displayActorName,
                    mentionHtml,
                    hasBoardPo: mo.hasBoardPo,
                    boardPoNames: mo.boardPoNames,
                    noBackorder: Boolean(activeEntry.no_backorder),
                });
                return client.postModelChatterMessage('mrp.production', mo.moId, chatterHtml, partnerIds, {
                    skipSoSync: Boolean(mo.soId),
                }).catch(() => null);
            }));
            // 2. Post to related sale.order chatter if matching MO has a linked Sales Order
            const postedSoIds = new Set();
            for (const mo of matchingMOs) {
                if (mo.soId && !postedSoIds.has(mo.soId)) {
                    postedSoIds.add(mo.soId);
                    const { mentionHtml, partnerIds } = await resolveBoardIntakeStakeholders(client, mo.soUserId, candySharonPromise);
                    const qtyNeeded = Number(mo.qtyNeeded || 0);
                    const qtyLogged = Number(activeEntry.quantity || 0);
                    const cumulative = computeCumulativeBoardIntakeStatus({
                        qtyNeeded,
                        qtyLoggedNow: qtyLogged,
                        priorLoggedQty,
                        odooQtyReserved: Number(mo.qtyReserved || 0),
                    });
                    const chatterHtml = buildBoardIntakeChatterHtml({
                        customerName: activeEntry.customer_name,
                        productName: activeEntry.product_name,
                        quantity: activeEntry.quantity,
                        moName: mo.moName,
                        qtyNeeded: qtyNeeded > 0 ? qtyNeeded : null,
                        previouslyLogged: cumulative.priorSupplied > 0 ? cumulative.priorSupplied : null,
                        totalReceived: cumulative.totalSupplied,
                        balanceRemaining: qtyNeeded > 0 ? cumulative.balanceRemaining : null,
                        gate: activeEntry.gate,
                        vehicleRegistration: activeEntry.vehicle_registration,
                        arrivalTime: activeEntry.arrival_time,
                        reportDate,
                        actorName: displayActorName,
                        mentionHtml,
                        hasBoardPo: mo.hasBoardPo,
                        boardPoNames: mo.boardPoNames,
                        noBackorder: Boolean(activeEntry.no_backorder),
                    });
                    await client.postModelChatterMessage('sale.order', mo.soId, chatterHtml, partnerIds).catch(() => null);
                }
            }
            await client.reserveStockOnMOs(matchingMOs.map((mo) => mo.moId));
            const firstMo = matchingMOs[0];
            const boundSoName = (firstMo.soName || (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(firstMo.origin) || firstMo.moName || `MO-${firstMo.moId}`).trim().toUpperCase();
            await (0, repositories_1.saveShopFloorSharedCache)(`retro-log-claimed:${id}`, {
                moId: firstMo.moId,
                moName: firstMo.moName,
                soName: boundSoName,
                boardLogId: id,
                matchedAt: new Date().toISOString(),
            }).catch(() => null);
        }
        else if (poFulfillment?.fulfilledViaReceipt) {
            await (0, repositories_1.saveShopFloorSharedCache)(`retro-log-claimed:${id}`, {
                moId: 0,
                moName: poFulfillment.poName,
                soName: String(poFulfillment.poName || '').trim().toUpperCase(),
                boardLogId: id,
                matchedAt: new Date().toISOString(),
            }).catch(() => null);
        }
        else if (partnerId > 0) {
            await notifySalespersonOnBoardSubstrateMismatch(client, activeEntry).catch((mismatchErr) => {
                console.warn('[BoardIntakeSyncService] Substrate mismatch SO activity check warning:', mismatchErr);
            });
        }
        await (0, repositories_1.updateBoardIntakeQueueEntry)(id, {
            status: 'synced',
            stockQuantity,
            isPurchase: poFulfillment?.fulfilledViaReceipt ? 1 : (entry.is_purchase ? 1 : 0),
            purchaseOrderReference: poFulfillment?.poName || entry.purchase_order_reference || null,
        });
        void (0, stockMirrorService_1.refreshStockMirror)();
        await (0, logService_1.logEvent)('info', 'Board intake synchronized with Odoo', {
            boardIntakeId: id,
            productId: entry.product_id,
            partnerId: entry.partner_id,
            quantity: entry.quantity,
            retryCount: entry.retry_count,
            matchingMoCount: matchingMOs.length,
        }).catch(() => undefined);
        return { alreadySynced: false, stockQuantity, matchingMoCount: matchingMOs.length };
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await (0, repositories_1.updateBoardIntakeQueueEntry)(id, { status: 'failed', errorMessage: message }).catch(() => undefined);
        await (0, logService_1.logEvent)('error', 'Board intake Odoo synchronization failed', {
            boardIntakeId: id,
            error: message,
        }).catch(() => undefined);
        throw error;
    }
    finally {
        activeInMemoryBoardSyncIds.delete(id);
    }
}
async function revertBoardIntakeEntry(id, revertedBy) {
    const entry = await (0, repositories_1.getBoardIntakeQueueEntry)(id);
    if (!entry)
        throw new Error('Board log was not found.');
    if (entry.reverted_at || entry.status === 'reverted')
        return { alreadyReverted: true };
    if (entry.status !== 'synced')
        throw new Error('Only a board log already synchronized with Odoo can be reverted.');
    if (!await (0, repositories_1.claimBoardIntakeRevert)(id))
        throw new Error('This board log is already being reverted or was reverted by another user.');
    try {
        const settings = await (0, repositories_1.getSettings)();
        const result = await new odooClient_1.OdooClient(settings.odoo).removeBoardsFromStock({
            productId: Number(entry.product_id),
            quantity: Number(entry.quantity),
        });
        await (0, repositories_1.finishBoardIntakeRevert)(id, revertedBy, result.newQty);
        await (0, repositories_1.deleteShopFloorSharedCache)(`retro-log-claimed:${id}`).catch(() => null);
        await (0, stockMirrorService_1.recordExactStockQuantity)(Number(entry.product_id), entry.product_name, result.newQty, -Number(entry.quantity));
        void (0, stockMirrorService_1.refreshStockMirror)();
        await (0, logService_1.logEvent)('warn', 'Board intake reverted in Odoo', {
            boardIntakeId: id,
            productId: entry.product_id,
            quantity: entry.quantity,
            revertedBy,
        }).catch(() => undefined);
        return { alreadyReverted: false, stockQuantity: result.newQty };
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await (0, repositories_1.releaseBoardIntakeRevert)(id, message).catch(() => undefined);
        throw error;
    }
}
async function transferBoardIntakeEntriesToClient(input) {
    const uniqueIds = [...new Set((input.entryIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
    const targetPartnerId = Number(input.targetPartnerId || 0);
    const targetCustomerName = String(input.targetCustomerName || '').trim() || `Client #${targetPartnerId}`;
    const transferredBy = String(input.transferredBy || '').trim() || 'Shop Floor';
    if (!uniqueIds.length) {
        throw new Error('Select at least one board log to transfer.');
    }
    if (!targetPartnerId || targetPartnerId <= 0) {
        throw new Error('Please choose a valid destination client.');
    }
    const transferredIds = [];
    const fromClientNames = new Set();
    let skippedCount = 0;
    for (const id of uniqueIds) {
        const entry = await (0, repositories_1.getBoardIntakeQueueEntry)(id);
        if (!entry || entry.reverted_at || entry.status === 'reverted') {
            skippedCount += 1;
            continue;
        }
        if (Number(entry.partner_id || 0) === targetPartnerId) {
            skippedCount += 1;
            continue;
        }
        const oldPartnerId = Number(entry.partner_id || 0);
        const oldCustomerName = String(entry.customer_name || '').trim() || `Client #${oldPartnerId}`;
        fromClientNames.add(oldCustomerName);
        // Release any pending shop-floor MO reservation tied to the previous client
        if (oldPartnerId > 0) {
            await (0, repositories_1.unmarkPendingShopFloorProcessesLoaded)({
                partnerId: oldPartnerId,
                productId: Number(entry.product_id || 0),
                customerName: oldCustomerName,
                productName: entry.product_name,
                quantity: Number(entry.quantity || 0),
            }).catch(() => []);
        }
        // Reassign to the destination client and trigger immediate MO reservation + background Odoo sync
        await matchBoardIntakeToClientImmediate({
            id,
            partnerId: targetPartnerId,
            customerName: targetCustomerName,
            matchedBy: `${transferredBy} (from ${oldCustomerName})`,
        });
        transferredIds.push(id);
    }
    if (transferredIds.length > 0) {
        await (0, logService_1.logEvent)('info', 'Board intake logs transferred between clients', {
            transferredIds,
            transferredCount: transferredIds.length,
            fromClientNames: Array.from(fromClientNames),
            targetPartnerId,
            targetCustomerName,
            transferredBy,
        }).catch(() => undefined);
    }
    return {
        transferredCount: transferredIds.length,
        skippedCount,
        transferredIds,
        fromClientNames: Array.from(fromClientNames),
        targetPartnerId,
        targetCustomerName,
    };
}
async function matchBoardIntakeToClientImmediate(input) {
    const entry = await (0, repositories_1.getBoardIntakeQueueEntry)(input.id);
    if (!entry)
        throw new Error('Board log was not found.');
    if (entry.reverted_at || entry.status === 'reverted') {
        throw new Error('Cannot match a client on a reverted board log.');
    }
    const partnerId = Number(input.partnerId);
    const customerName = String(input.customerName || '').trim() || `Client #${partnerId}`;
    if (!partnerId || partnerId <= 0) {
        throw new Error('A valid client must be selected.');
    }
    // 1. Update database record with new partner and matched metadata
    await (0, repositories_1.matchBoardIntakeQueueEntryClient)({
        id: input.id,
        partnerId,
        customerName,
        matchedBy: input.matchedBy,
    });
    // 2. Mark matching pending shop floor processes loaded immediately
    const loadedRequirements = await (0, repositories_1.markPendingShopFloorProcessesLoaded)({
        partnerId,
        productId: Number(entry.product_id),
        customerName,
        productName: entry.product_name,
        loadedBy: input.matchedBy,
        quantity: Number(entry.quantity),
        moId: input.moId,
        moName: input.moName,
        noBackorder: Boolean(entry.no_backorder),
    });
    // 3. Invalidate local dashboard caches right away
    shopFloor_1.shopFloorCache.clearPrefix('shop-floor-dashboard:');
    void Promise.allSettled([
        (0, repositories_1.deleteShopFloorDashboardSnapshot)(),
        (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:shared-board-reg:'),
    ]).catch(() => { });
    return {
        entry,
        partnerId,
        customerName,
        loadedRequirements,
        alreadySynced: entry.status === 'synced',
    };
}
async function completeBoardIntakeClientMatchInBackground(input) {
    const { entry, partnerId, customerName, loadedRequirements } = input;
    // Match in Odoo & reserve components on MOs
    let syncResult = null;
    let matchingMoCount = 0;
    let matchingMOs = [];
    if (entry.status !== 'synced') {
        // If not yet synced (was waiting for client match), execute full Odoo stock sync and chatter now at high priority
        syncResult = await (0, odooClient_1.runWithOdooPriority)('high', () => syncBoardIntakeEntry(input.id)).catch((err) => {
            console.warn('[BoardIntakeSyncService] Error during sync after matching client:', err);
            return null;
        });
        matchingMoCount = syncResult?.matchingMoCount ?? 0;
    }
    if (entry.status === 'synced' || syncResult?.alreadySynced) {
        try {
            const settings = await (0, repositories_1.getSettings)();
            const client = new odooClient_1.OdooClient(settings.odoo);
            const candySharonPromise = Promise.all([
                (0, poJobSummaryAuditService_1.findOdooUserByTerm)(client, 'Candy').catch(() => null),
                (0, poJobSummaryAuditService_1.findOdooUserByTerm)(client, 'Sharon').catch(() => null),
            ]);
            matchingMOs = await client.findMOsForBoardIntake({
                productId: Number(entry.product_id),
                partnerId,
            }).catch(() => []);
            matchingMoCount = matchingMOs.length;
            if (matchingMOs.length) {
                const reportDate = entry.arrival_date || new Intl.DateTimeFormat('en-CA', {
                    timeZone: 'Africa/Nairobi',
                    year: 'numeric',
                    month: '2-digit',
                    day: '2-digit',
                }).format(new Date());
                const displayActor = `${entry.actor_name || entry.actor_email || 'Operator'} (Matched to ${customerName} by ${input.matchedBy})`;
                const priorLoggedQty = await getPriorActiveBoardIntakeQuantity({
                    partnerId,
                    productId: Number(entry.product_id || 0),
                    excludeEntryId: entry.id,
                });
                await Promise.all(matchingMOs.map(async (mo) => {
                    const { mentionHtml, partnerIds } = await resolveBoardIntakeStakeholders(client, mo.soUserId, candySharonPromise);
                    const qtyNeeded = Number(mo.qtyNeeded || 0);
                    const qtyLogged = Number(entry.quantity || 0);
                    const cumulative = computeCumulativeBoardIntakeStatus({
                        qtyNeeded,
                        qtyLoggedNow: qtyLogged,
                        priorLoggedQty,
                        odooQtyReserved: Number(mo.qtyReserved || 0),
                    });
                    if (cumulative.allReceived) {
                        await (0, repositories_1.markPendingShopFloorProcessesLoaded)({
                            partnerId,
                            productId: Number(entry.product_id || 0),
                            customerName,
                            productName: entry.product_name,
                            loadedBy: displayActor,
                            quantity: cumulative.totalSupplied,
                            moId: mo.moId,
                            moName: mo.moName,
                        }).catch(() => undefined);
                    }
                    const chatterHtml = buildBoardIntakeChatterHtml({
                        customerName,
                        productName: entry.product_name,
                        quantity: entry.quantity,
                        moName: mo.moName,
                        qtyNeeded: qtyNeeded > 0 ? qtyNeeded : null,
                        previouslyLogged: cumulative.priorSupplied > 0 ? cumulative.priorSupplied : null,
                        totalReceived: cumulative.totalSupplied,
                        balanceRemaining: qtyNeeded > 0 ? cumulative.balanceRemaining : null,
                        gate: entry.gate,
                        vehicleRegistration: entry.vehicle_registration,
                        arrivalTime: entry.arrival_time,
                        reportDate,
                        actorName: displayActor,
                        mentionHtml,
                        hasBoardPo: mo.hasBoardPo,
                        boardPoNames: mo.boardPoNames,
                        noBackorder: Boolean(entry.no_backorder),
                    });
                    return client.postModelChatterMessage('mrp.production', mo.moId, chatterHtml, partnerIds, {
                        skipSoSync: Boolean(mo.soId),
                    }).catch(() => null);
                }));
                // Post to related sale.order chatter if matching MO has a linked Sales Order
                const postedSoIds = new Set();
                for (const mo of matchingMOs) {
                    if (mo.soId && !postedSoIds.has(mo.soId)) {
                        postedSoIds.add(mo.soId);
                        const { mentionHtml, partnerIds } = await resolveBoardIntakeStakeholders(client, mo.soUserId, candySharonPromise);
                        const qtyNeeded = Number(mo.qtyNeeded || 0);
                        const qtyLogged = Number(entry.quantity || 0);
                        const cumulative = computeCumulativeBoardIntakeStatus({
                            qtyNeeded,
                            qtyLoggedNow: qtyLogged,
                            priorLoggedQty,
                            odooQtyReserved: Number(mo.qtyReserved || 0),
                        });
                        const chatterHtml = buildBoardIntakeChatterHtml({
                            customerName,
                            productName: entry.product_name,
                            quantity: entry.quantity,
                            moName: mo.moName,
                            qtyNeeded: qtyNeeded > 0 ? qtyNeeded : null,
                            previouslyLogged: cumulative.priorSupplied > 0 ? cumulative.priorSupplied : null,
                            totalReceived: cumulative.totalSupplied,
                            balanceRemaining: qtyNeeded > 0 ? cumulative.balanceRemaining : null,
                            gate: entry.gate,
                            vehicleRegistration: entry.vehicle_registration,
                            arrivalTime: entry.arrival_time,
                            reportDate,
                            actorName: displayActor,
                            mentionHtml,
                            hasBoardPo: mo.hasBoardPo,
                            boardPoNames: mo.boardPoNames,
                            noBackorder: Boolean(entry.no_backorder),
                        });
                        await client.postModelChatterMessage('sale.order', mo.soId, chatterHtml, partnerIds).catch(() => null);
                    }
                }
                await client.reserveStockOnMOs(matchingMOs.map((mo) => mo.moId)).catch(() => null);
                const firstMo = matchingMOs[0];
                const boundSoName = (firstMo.soName || (0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(firstMo.origin) || firstMo.moName || `MO-${firstMo.moId}`).trim().toUpperCase();
                await (0, repositories_1.saveShopFloorSharedCache)(`retro-log-claimed:${input.id}`, {
                    moId: firstMo.moId,
                    moName: firstMo.moName,
                    soName: boundSoName,
                    boardLogId: input.id,
                    matchedAt: new Date().toISOString(),
                }).catch(() => null);
            }
            else if (loadedRequirements && loadedRequirements.length > 0) {
                const firstReq = loadedRequirements[0];
                const boundSoName = ((0, poJobSummaryAuditService_1.extractSoNameFromOrigin)(firstReq.origin || null) || firstReq.origin || firstReq.mo_name || `MO-${firstReq.mo_id}`).trim().toUpperCase();
                await (0, repositories_1.saveShopFloorSharedCache)(`retro-log-claimed:${input.id}`, {
                    moId: firstReq.mo_id,
                    moName: firstReq.mo_name,
                    soName: boundSoName,
                    boardLogId: input.id,
                    matchedAt: new Date().toISOString(),
                }).catch(() => null);
            }
        }
        catch (clientErr) {
            console.warn('[BoardIntakeSyncService] MO linking warning after client match:', clientErr);
        }
    }
    // Dispatch email notification now that the client is matched
    const refreshedEntry = await (0, repositories_1.getBoardIntakeQueueEntry)(input.id);
    const totalNeeded = loadedRequirements && loadedRequirements.length > 0
        ? loadedRequirements.reduce((sum, r) => sum + Number(r.qty_needed || 0), 0)
        : null;
    const totalMissing = loadedRequirements && loadedRequirements.length > 0
        ? loadedRequirements.reduce((sum, r) => sum + Number(r.qty_missing || 0), 0)
        : null;
    const moNames = loadedRequirements && loadedRequirements.length > 0
        ? [...new Set(loadedRequirements.map((r) => r.mo_name).filter(Boolean))].join(', ')
        : (input.moName || null);
    await (0, boardIntakeEmailNotificationService_1.sendBoardIntakeEmailNotification)({
        boardIntakeId: input.id,
        customerName,
        productName: entry.product_name,
        quantity: Number(entry.quantity),
        actorName: entry.actor_name || entry.actor_email || 'Operator',
        actorEmail: entry.actor_email,
        matchedBy: input.matchedBy,
        vehicleRegistration: entry.vehicle_registration,
        arrivalTime: entry.arrival_time,
        gate: entry.gate,
        arrivalDate: entry.arrival_date,
        isPurchase: refreshedEntry ? Boolean(refreshedEntry.is_purchase) : Boolean(entry.is_purchase),
        purchaseOrderReference: refreshedEntry?.purchase_order_reference || entry.purchase_order_reference,
        moNames,
        totalNeeded,
        totalMissing,
    }).catch((emailErr) => {
        console.warn('[BoardIntakeSyncService] Email notification after client match warning:', emailErr);
    });
    // Invalidate caches again after background Odoo reservation
    shopFloor_1.shopFloorCache.clearPrefix('shop-floor-dashboard:');
    void Promise.allSettled([
        (0, repositories_1.deleteShopFloorDashboardSnapshot)(),
        (0, repositories_1.deleteShopFloorSharedCachePrefix)('shop-floor:shared-board-reg:'),
    ]).catch(() => { });
    await (0, logService_1.logEvent)('info', 'Board intake matched to client', {
        boardIntakeId: input.id,
        partnerId,
        customerName,
        matchedBy: input.matchedBy,
        matchingMoCount: matchingMOs.length,
    }).catch(() => undefined);
    return {
        matchedMoCount: matchingMoCount || matchingMOs.length,
        matchingMOs,
        customerName,
    };
}
async function matchBoardIntakeToClient(input) {
    const prep = await matchBoardIntakeToClientImmediate(input);
    return completeBoardIntakeClientMatchInBackground({
        ...input,
        partnerId: prep.partnerId,
        customerName: prep.customerName,
        entry: prep.entry,
        loadedRequirements: prep.loadedRequirements,
    });
}
async function retryDueBoardIntakeEntries() {
    if (batchPromise) {
        // Watchdog: if a previous batch ever hung past 3 minutes, break the deadlock so new retries proceed
        if (batchStartedAt && Date.now() - batchStartedAt > BOARD_SYNC_BATCH_WATCHDOG_MS) {
            console.warn('[BoardIntakeSyncService] Batch watchdog tripped after 3m; resetting stalled batchPromise.');
            batchPromise = null;
            activeInMemoryBoardSyncIds.clear();
        }
        else {
            return batchPromise;
        }
    }
    batchStartedAt = Date.now();
    batchPromise = (async () => {
        const due = await (0, repositories_1.getDueBoardIntakeQueueEntries)(15);
        for (const entry of due) {
            if (activeInMemoryBoardSyncIds.has(entry.id)) {
                continue;
            }
            if (entry.status === 'processing') {
                await (0, repositories_1.releaseStaleBoardIntakeQueueEntry)(entry.id);
            }
            let timer = null;
            const entryPriority = getBoardIntakeEntryPriority(entry);
            try {
                await Promise.race([
                    (0, odooClient_1.runWithOdooPriority)(entryPriority, () => syncBoardIntakeEntry(entry.id)),
                    new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error(`Board intake sync timed out after ${BOARD_SYNC_ENTRY_TIMEOUT_MS}ms`)), BOARD_SYNC_ENTRY_TIMEOUT_MS);
                    }),
                ]);
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (msg.includes('timed out')) {
                    activeInMemoryBoardSyncIds.delete(entry.id);
                    await (0, repositories_1.updateBoardIntakeQueueEntry)(entry.id, { status: 'failed', errorMessage: msg }).catch(() => undefined);
                }
            }
            finally {
                if (timer)
                    clearTimeout(timer);
            }
        }
        if (due.length >= 15) {
            // More backlog remains — continue draining promptly
            setTimeout(() => {
                void retryDueBoardIntakeEntries().catch(() => undefined);
            }, 2_000).unref();
        }
    })().finally(() => {
        batchPromise = null;
        batchStartedAt = 0;
    });
    return batchPromise;
}
let cleanupExecuted = false;
/**
 * Remove preexisting chatter error log notes for "Warning: Board Intake vs Purchase Order Communication Needed"
 * across sale.order, purchase.order, and mrp.production records in Odoo.
 */
async function cleanPreexistingMismatchChatter(client) {
    try {
        let odooClient = client;
        if (!odooClient) {
            const settings = await (0, repositories_1.getSettings)();
            if (!settings?.odoo?.baseUrl)
                return { deletedCount: 0, deletedIds: [] };
            odooClient = new odooClient_1.OdooClient(settings.odoo);
        }
        const patterns = [
            '%Warning: Board Intake vs Purchase Order Communication Needed%',
            '%Board Intake vs Purchase Order Communication Needed%',
        ];
        const seenIds = new Set();
        const allMessageIds = [];
        for (const pat of patterns) {
            const msgs = await odooClient.searchReadRecords('mail.message', {
                domain: [['body', 'ilike', pat]],
                fields: ['id'],
                limit: 200,
            });
            for (const m of msgs) {
                if (!seenIds.has(m.id)) {
                    seenIds.add(m.id);
                    allMessageIds.push(m.id);
                }
            }
        }
        if (allMessageIds.length > 0) {
            await odooClient.unlinkRecords('mail.message', allMessageIds);
            await (0, logService_1.logEvent)('info', `Cleaned ${allMessageIds.length} preexisting board intake vs PO mismatch chatter message(s)`, {
                ids: allMessageIds,
            });
        }
        return { deletedCount: allMessageIds.length, deletedIds: allMessageIds };
    }
    catch (err) {
        console.warn('[cleanPreexistingMismatchChatter] Failed to clean chatter messages:', err);
        return { deletedCount: 0, deletedIds: [] };
    }
}
function startBoardIntakeSyncInterval() {
    if (intervalHandle)
        return;
    setTimeout(() => {
        void retryDueBoardIntakeEntries().then(async () => {
            if (!cleanupExecuted && !(0, odooClient_1.isSchedulerRunActive)()) {
                cleanupExecuted = true;
                await (0, odooClient_1.runWithOdooPriority)('background', () => cleanPreexistingMismatchChatter()).catch(() => undefined);
            }
        }).catch(() => undefined);
    }, 5_000).unref();
    intervalHandle = setInterval(() => {
        void retryDueBoardIntakeEntries().catch(() => undefined);
    }, AUTO_RETRY_INTERVAL_MS);
    intervalHandle.unref();
}
