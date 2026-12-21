"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.computeBoardsUsedForProcess = computeBoardsUsedForProcess;
exports.buildClientBoardBalanceReport = buildClientBoardBalanceReport;
exports.recordMoCloseBoardBalanceAudit = recordMoCloseBoardBalanceAudit;
exports.createBoardBalanceTransfer = createBoardBalanceTransfer;
exports.getClientBoardBalanceReport = getClientBoardBalanceReport;
const node_crypto_1 = __importDefault(require("node:crypto"));
const db_1 = require("../models/db");
const helpers_1 = require("../utils/helpers");
const boardProductClassifier_1 = require("./boardProductClassifier");
const logService_1 = require("./logService");
function roundQty(value) {
    if (!Number.isFinite(value))
        return 0;
    return Math.round(value * 100) / 100;
}
function normalizeClientName(name) {
    return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}
function makeProductKey(productId, productName) {
    const normName = (0, boardProductClassifier_1.normalizeBoardProductName)(productName);
    if (normName)
        return `name:${normName}`;
    if (productId && Number(productId) > 0)
        return `id:${Number(productId)}`;
    return `raw:${String(productName || 'unknown').trim().toLowerCase()}`;
}
/**
 * Compute how many boards were actually used / allocated for a shop_floor_pending_processes row.
 */
function computeBoardsUsedForProcess(row) {
    const needed = Math.max(0, Number(row.qty_needed || 0));
    const reserved = Math.max(0, Number(row.qty_reserved || 0));
    const missing = Math.max(0, Number(row.qty_missing || 0));
    const isClosed = Boolean(Number(row.is_mo_closed || 0));
    const isNoBackorder = Boolean(Number(row.no_backorder_closed || 0));
    const isLoaded = String(row.status || '').toLowerCase() === 'loaded';
    if (isNoBackorder) {
        if (reserved > 0)
            return roundQty(Math.min(needed, reserved));
        return roundQty(Math.max(0, needed - missing));
    }
    if (isClosed || isLoaded || missing === 0) {
        return roundQty(needed);
    }
    const allocated = Math.max(reserved, Math.max(0, needed - missing));
    return roundQty(Math.min(needed, allocated));
}
/**
 * Pure aggregation function: combines incoming board logs and MO/SO board usage
 * into per-client balances with per-board breakdown and Sales Order source history.
 */
function buildClientBoardBalanceReport(intakeRows, usageRows, generatedAt = new Date().toISOString(), options) {
    const moCloseLogs = options?.moCloseLogs || [];
    const transfers = options?.transfers || [];
    const claimedSoByLogId = options?.claimedSoByLogId || {};
    const clientsByKey = new Map();
    const keyByPartnerId = new Map();
    const keyByNormalizedName = new Map();
    const getOrCreateClient = (partnerIdRaw, nameRaw) => {
        const partnerId = Number(partnerIdRaw || 0) > 0 ? Number(partnerIdRaw) : null;
        const cleanName = String(nameRaw || '').trim();
        const normName = normalizeClientName(cleanName);
        if (!partnerId && !normName)
            return null;
        if (normName === 'pending client matching' || normName === 'unknown client')
            return null;
        let key = (partnerId ? keyByPartnerId.get(partnerId) : undefined)
            || (normName ? keyByNormalizedName.get(normName) : undefined);
        if (!key) {
            key = partnerId ? `partner:${partnerId}` : `name:${normName}`;
            clientsByKey.set(key, {
                clientKey: key,
                partnerId,
                clientName: cleanName || `Client #${partnerId}`,
                totalIn: 0,
                totalUsed: 0,
                totalTransferredOut: 0,
                lastActivityAt: '',
                products: new Map(),
                salesOrderHistory: [],
                intakeHistory: [],
                transferHistory: [],
                directSoIntakeByProd: new Map(),
                unlinkedIntakeByProd: new Map(),
                soTransferredOut: new Map(),
            });
        }
        const client = clientsByKey.get(key);
        if (partnerId && !client.partnerId) {
            client.partnerId = partnerId;
        }
        if (partnerId)
            keyByPartnerId.set(partnerId, key);
        if (normName)
            keyByNormalizedName.set(normName, key);
        if (cleanName && (!client.clientName || client.clientName.startsWith('Client #'))) {
            client.clientName = cleanName;
        }
        return client;
    };
    const getOrCreateProduct = (client, productIdRaw, productNameRaw) => {
        const productId = Number(productIdRaw || 0) > 0 ? Number(productIdRaw) : null;
        const productName = String(productNameRaw || '').trim() || (productId ? `Product #${productId}` : 'Unknown Board');
        const productKey = makeProductKey(productId, productName);
        let prod = client.products.get(productKey);
        if (!prod) {
            prod = {
                productKey,
                productId,
                productName,
                boardsIn: 0,
                boardsUsed: 0,
                boardsTransferredOut: 0,
                balance: 0,
            };
            client.products.set(productKey, prod);
        }
        else if (productId && !prod.productId) {
            prod.productId = productId;
        }
        return prod;
    };
    // Map closed-MO actual board consumption snapshots by (moId::productKey)
    const closedAuditByMoProd = new Map();
    for (const log of moCloseLogs) {
        const pKey = makeProductKey(log.product_id, log.product_name);
        closedAuditByMoProd.set(`${Number(log.mo_id)}::${pKey}`, log);
    }
    // 1. Aggregate Boards Came In
    for (const row of intakeRows) {
        if (row.reverted_at || String(row.status || '').toLowerCase() === 'reverted')
            continue;
        const qty = roundQty(Math.max(0, Number(row.quantity || 0)));
        if (qty <= 0)
            continue;
        const client = getOrCreateClient(row.partner_id, row.customer_name);
        if (!client)
            continue;
        const prod = getOrCreateProduct(client, row.product_id, row.product_name);
        prod.boardsIn = roundQty(prod.boardsIn + qty);
        client.totalIn = roundQty(client.totalIn + qty);
        const boundSoRaw = claimedSoByLogId[String(row.id)] || '';
        const boundSo = (0, helpers_1.extractSoNameFromOrigin)(boundSoRaw) || '';
        if (boundSo) {
            const soKey = boundSo.trim().toUpperCase();
            if (!client.directSoIntakeByProd.has(prod.productKey)) {
                client.directSoIntakeByProd.set(prod.productKey, new Map());
            }
            const m = client.directSoIntakeByProd.get(prod.productKey);
            m.set(soKey, roundQty((m.get(soKey) || 0) + qty));
        }
        else {
            client.unlinkedIntakeByProd.set(prod.productKey, roundQty((client.unlinkedIntakeByProd.get(prod.productKey) || 0) + qty));
        }
        const dateStr = String(row.arrival_date || row.created_at || '').slice(0, 10) || '';
        const activityTs = String(row.created_at || row.arrival_date || '');
        if (activityTs > client.lastActivityAt) {
            client.lastActivityAt = activityTs;
        }
        client.intakeHistory.push({
            id: row.id,
            productId: Number(row.product_id || 0) > 0 ? Number(row.product_id) : null,
            productName: prod.productName,
            quantity: qty,
            date: dateStr,
            arrivalTime: row.arrival_time || null,
            isPurchase: Boolean(Number(row.is_purchase || 0)),
            purchaseOrderReference: row.purchase_order_reference || null,
            vehicleRegistration: row.vehicle_registration || null,
            gate: row.gate || null,
            actorName: String(row.actor_name || '').trim() || 'Shop Floor',
            status: String(row.status || 'pending'),
        });
    }
    // 2. Aggregate Boards Used (with Sales Order source history, preferring actual closed-MO logs when present)
    const seenClosedMoProdKeys = new Set();
    for (const row of usageRows) {
        const prodKeyTmp = makeProductKey(row.product_id, row.product_name);
        const closedSnapKey = `${Number(row.mo_id || 0)}::${prodKeyTmp}`;
        const closedSnap = closedAuditByMoProd.get(closedSnapKey);
        if (closedSnap)
            seenClosedMoProdKeys.add(closedSnapKey);
        const qtyUsed = closedSnap
            ? roundQty(Math.max(0, Number(closedSnap.boards_used || 0)))
            : computeBoardsUsedForProcess(row);
        const qtyNeeded = roundQty(Math.max(0, Number(row.qty_needed || 0)));
        const qtyMissing = roundQty(Math.max(0, Number(row.qty_missing || 0)));
        if (qtyUsed <= 0 && qtyNeeded <= 0)
            continue;
        const client = getOrCreateClient(row.partner_id, row.partner_name);
        if (!client)
            continue;
        const prod = getOrCreateProduct(client, row.product_id, row.product_name);
        prod.boardsUsed = roundQty(prod.boardsUsed + qtyUsed);
        client.totalUsed = roundQty(client.totalUsed + qtyUsed);
        const rawOrigin = String(row.origin || closedSnap?.sales_order || '').trim();
        const extractedSo = (0, helpers_1.extractSoNameFromOrigin)(rawOrigin);
        const salesOrder = extractedSo || rawOrigin || 'Direct MO (No SO)';
        const isClosed = Boolean(closedSnap) || Boolean(Number(row.is_mo_closed || 0));
        const isLoaded = String(row.status || '').toLowerCase() === 'loaded';
        const status = isClosed
            ? 'closed'
            : isLoaded
                ? 'loaded'
                : 'in_progress';
        const statusLabel = isClosed ? 'Completed' : isLoaded ? 'Loaded' : 'In Progress';
        const activityTs = String(closedSnap?.closed_at || row.loaded_at || row.updated_at || row.created_at || '');
        const dateStr = activityTs.slice(0, 10);
        if (activityTs > client.lastActivityAt) {
            client.lastActivityAt = activityTs;
        }
        client.salesOrderHistory.push({
            salesOrder,
            rawOrigin: rawOrigin || row.mo_name,
            moId: Number(row.mo_id || 0),
            moName: String(row.mo_name || '').trim(),
            productId: Number(row.product_id || 0) > 0 ? Number(row.product_id) : null,
            productName: prod.productName,
            qtyUsed,
            qtyNeeded,
            qtyMissing,
            status,
            statusLabel,
            date: dateStr,
            loadedBy: closedSnap?.closed_by || row.loaded_by || null,
        });
    }
    // Also include any closed MO balance logs whose MO was not present in shop_floor_pending_processes
    for (const snap of moCloseLogs) {
        const pKey = makeProductKey(snap.product_id, snap.product_name);
        const closedSnapKey = `${Number(snap.mo_id || 0)}::${pKey}`;
        if (seenClosedMoProdKeys.has(closedSnapKey))
            continue;
        const qtyUsed = roundQty(Math.max(0, Number(snap.boards_used || 0)));
        if (qtyUsed <= 0)
            continue;
        const client = getOrCreateClient(snap.partner_id, snap.client_name);
        if (!client)
            continue;
        const prod = getOrCreateProduct(client, snap.product_id, snap.product_name);
        prod.boardsUsed = roundQty(prod.boardsUsed + qtyUsed);
        client.totalUsed = roundQty(client.totalUsed + qtyUsed);
        const salesOrder = (0, helpers_1.extractSoNameFromOrigin)(snap.sales_order) || snap.sales_order || 'Direct MO (No SO)';
        const activityTs = String(snap.closed_at || '');
        if (activityTs > client.lastActivityAt) {
            client.lastActivityAt = activityTs;
        }
        client.salesOrderHistory.push({
            salesOrder,
            rawOrigin: snap.sales_order || snap.mo_name,
            moId: Number(snap.mo_id || 0),
            moName: snap.mo_name,
            productId: Number(snap.product_id || 0) > 0 ? Number(snap.product_id) : null,
            productName: prod.productName,
            qtyUsed,
            qtyNeeded: qtyUsed,
            qtyMissing: 0,
            status: 'closed',
            statusLabel: 'Completed',
            date: activityTs.slice(0, 10),
            loadedBy: snap.closed_by || null,
        });
    }
    // 2b. Apply Deliver Out & Transfer to Another Client adjustments
    for (const tr of transfers) {
        const qty = roundQty(Math.max(0, Number(tr.quantity || 0)));
        if (qty <= 0)
            continue;
        const tType = tr.transfer_type === 'client_transfer' ? 'client_transfer' : 'deliver_out';
        const dateStr = String(tr.created_at || '').slice(0, 10);
        // Deduct from source client
        const fromClient = getOrCreateClient(tr.from_partner_id, tr.from_client_name);
        if (fromClient) {
            const fromProd = getOrCreateProduct(fromClient, tr.product_id, tr.product_name);
            fromProd.boardsTransferredOut = roundQty(fromProd.boardsTransferredOut + qty);
            fromClient.totalTransferredOut = roundQty(fromClient.totalTransferredOut + qty);
            if (tr.from_sales_order) {
                const soKey = ((0, helpers_1.extractSoNameFromOrigin)(tr.from_sales_order) || tr.from_sales_order).trim().toUpperCase();
                const mapKey = `${soKey}::${fromProd.productKey}`;
                fromClient.soTransferredOut.set(mapKey, roundQty((fromClient.soTransferredOut.get(mapKey) || 0) + qty));
            }
            if (String(tr.created_at || '') > fromClient.lastActivityAt) {
                fromClient.lastActivityAt = String(tr.created_at || '');
            }
            fromClient.transferHistory.push({
                id: tr.id,
                direction: 'out',
                transferType: tType,
                fromClientName: fromClient.clientName,
                fromSalesOrder: tr.from_sales_order || '',
                toClientName: tr.to_client_name || '',
                toSalesOrder: tr.to_sales_order || '',
                productName: fromProd.productName,
                quantity: qty,
                notes: tr.notes || null,
                actorName: tr.actor_name || 'Operator',
                date: dateStr,
            });
        }
        // Credit destination client for client_transfer
        if (tType === 'client_transfer' && (Number(tr.to_partner_id || 0) > 0 || String(tr.to_client_name || '').trim())) {
            const toClient = getOrCreateClient(tr.to_partner_id, tr.to_client_name);
            if (toClient) {
                const toProd = getOrCreateProduct(toClient, tr.product_id, tr.product_name);
                toProd.boardsIn = roundQty(toProd.boardsIn + qty);
                toClient.totalIn = roundQty(toClient.totalIn + qty);
                const destSo = (0, helpers_1.extractSoNameFromOrigin)(tr.to_sales_order) || '';
                if (destSo) {
                    const soKey = destSo.trim().toUpperCase();
                    if (!toClient.directSoIntakeByProd.has(toProd.productKey)) {
                        toClient.directSoIntakeByProd.set(toProd.productKey, new Map());
                    }
                    const m = toClient.directSoIntakeByProd.get(toProd.productKey);
                    m.set(soKey, roundQty((m.get(soKey) || 0) + qty));
                }
                else {
                    toClient.unlinkedIntakeByProd.set(toProd.productKey, roundQty((toClient.unlinkedIntakeByProd.get(toProd.productKey) || 0) + qty));
                }
                if (String(tr.created_at || '') > toClient.lastActivityAt) {
                    toClient.lastActivityAt = String(tr.created_at || '');
                }
                toClient.transferHistory.push({
                    id: tr.id,
                    direction: 'in',
                    transferType: tType,
                    fromClientName: tr.from_client_name || '',
                    fromSalesOrder: tr.from_sales_order || '',
                    toClientName: toClient.clientName,
                    toSalesOrder: tr.to_sales_order || '',
                    productName: toProd.productName,
                    quantity: qty,
                    notes: tr.notes || null,
                    actorName: tr.actor_name || 'Operator',
                    date: dateStr,
                });
            }
        }
    }
    // 3. Finalize balances, build per-Sales-Order audit rows, & sort
    const clients = [];
    let totalBoardsIn = 0;
    let totalBoardsUsed = 0;
    let clientsWithPositiveBalance = 0;
    let clientsBalanced = 0;
    let clientsWithDeficit = 0;
    for (const client of clientsByKey.values()) {
        const products = Array.from(client.products.values())
            .map((p) => ({
            ...p,
            balance: roundQty(p.boardsIn - p.boardsUsed - p.boardsTransferredOut),
        }))
            .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance) || b.boardsIn - a.boardsIn || a.productName.localeCompare(b.productName));
        // Build per-Sales-Order audit rows (grouped by salesOrder + productKey)
        const soAuditMap = new Map();
        // Sort oldest first so FIFO allocation of unlinked client logs assigns to earlier SOs first
        const chronoUsage = [...client.salesOrderHistory].sort((a, b) => a.date.localeCompare(b.date) || a.salesOrder.localeCompare(b.salesOrder));
        for (const u of chronoUsage) {
            const pKey = makeProductKey(u.productId, u.productName);
            const soKey = u.salesOrder.trim().toUpperCase();
            const mapKey = `${soKey}::${pKey}`;
            let rec = soAuditMap.get(mapKey);
            if (!rec) {
                rec = {
                    salesOrder: u.salesOrder,
                    moNames: new Set(),
                    productKey: pKey,
                    productId: u.productId,
                    productName: u.productName,
                    boardsUsedActual: 0,
                    qtyNeeded: 0,
                    status: u.status,
                    hasClosedAudit: closedAuditByMoProd.has(`${u.moId}::${pKey}`),
                    date: u.date,
                };
                soAuditMap.set(mapKey, rec);
            }
            if (u.moName)
                rec.moNames.add(u.moName);
            rec.boardsUsedActual = roundQty(rec.boardsUsedActual + u.qtyUsed);
            rec.qtyNeeded = roundQty(rec.qtyNeeded + u.qtyNeeded);
            if (u.status === 'in_progress')
                rec.status = 'in_progress';
            else if (u.status === 'loaded' && rec.status === 'closed')
                rec.status = 'loaded';
            if (closedAuditByMoProd.has(`${u.moId}::${pKey}`))
                rec.hasClosedAudit = true;
            if (u.date > rec.date)
                rec.date = u.date;
        }
        // Also include SOs that have direct bound logs even if no MO usage row yet
        for (const [pKey, soMap] of client.directSoIntakeByProd.entries()) {
            const prod = client.products.get(pKey);
            for (const [soKey] of soMap.entries()) {
                const mapKey = `${soKey}::${pKey}`;
                if (!soAuditMap.has(mapKey) && prod) {
                    soAuditMap.set(mapKey, {
                        salesOrder: soKey,
                        moNames: new Set(),
                        productKey: pKey,
                        productId: prod.productId,
                        productName: prod.productName,
                        boardsUsedActual: 0,
                        qtyNeeded: 0,
                        status: 'loaded',
                        hasClosedAudit: false,
                        date: client.lastActivityAt.slice(0, 10),
                    });
                }
            }
        }
        // Allocate logged-in boards to each SO: direct bound logs first, then FIFO from unlinked client logs
        const remainingUnlinkedByProd = new Map(client.unlinkedIntakeByProd.entries());
        const soAuditList = Array.from(soAuditMap.values());
        const soCountByProd = new Map();
        for (const r of soAuditList) {
            soCountByProd.set(r.productKey, (soCountByProd.get(r.productKey) || 0) + 1);
        }
        const seenIndexByProd = new Map();
        const salesOrderAudit = soAuditList.map((r) => {
            const soKey = r.salesOrder.trim().toUpperCase();
            const idx = (seenIndexByProd.get(r.productKey) || 0) + 1;
            seenIndexByProd.set(r.productKey, idx);
            const isLastForProd = idx === (soCountByProd.get(r.productKey) || 1);
            const directQty = client.directSoIntakeByProd.get(r.productKey)?.get(soKey) || 0;
            const pool = remainingUnlinkedByProd.get(r.productKey) || 0;
            let allocatedFromPool = 0;
            if (pool > 0) {
                if (isLastForProd) {
                    // Last SO for this board receives any remaining unlinked client boards so totals reconcile cleanly
                    allocatedFromPool = pool;
                }
                else {
                    const targetNeed = Math.max(r.boardsUsedActual, r.qtyNeeded);
                    const stillNeeded = Math.max(0, roundQty(targetNeed - directQty));
                    allocatedFromPool = roundQty(Math.min(pool, stillNeeded));
                }
                remainingUnlinkedByProd.set(r.productKey, roundQty(pool - allocatedFromPool));
            }
            const boardsLoggedIn = roundQty(directQty + allocatedFromPool);
            const boardsTransferredOut = client.soTransferredOut.get(`${soKey}::${r.productKey}`) || 0;
            const soBalance = roundQty(boardsLoggedIn - r.boardsUsedActual - boardsTransferredOut);
            return {
                salesOrder: r.salesOrder,
                moNames: Array.from(r.moNames),
                productKey: r.productKey,
                productId: r.productId,
                productName: r.productName,
                boardsLoggedIn,
                boardsUsedActual: r.boardsUsedActual,
                boardsTransferredOut,
                balance: soBalance,
                status: r.status,
                statusLabel: r.status === 'closed' ? 'Closed' : r.status === 'loaded' ? 'Loaded' : 'In Progress',
                hasClosedAudit: r.hasClosedAudit,
                date: r.date,
            };
        });
        salesOrderAudit.sort((a, b) => b.date.localeCompare(a.date) || b.salesOrder.localeCompare(a.salesOrder));
        const balance = roundQty(client.totalIn - client.totalUsed - client.totalTransferredOut);
        const salesOrderNames = [...new Set(salesOrderAudit.map((h) => h.salesOrder).filter((s) => s && s !== 'Direct MO (No SO)'))].sort();
        client.salesOrderHistory.sort((a, b) => b.date.localeCompare(a.date) || b.moName.localeCompare(a.moName));
        client.intakeHistory.sort((a, b) => b.date.localeCompare(a.date) || (b.arrivalTime || '').localeCompare(a.arrivalTime || ''));
        client.transferHistory.sort((a, b) => b.date.localeCompare(a.date));
        totalBoardsIn = roundQty(totalBoardsIn + client.totalIn);
        totalBoardsUsed = roundQty(totalBoardsUsed + client.totalUsed + client.totalTransferredOut);
        if (balance > 0)
            clientsWithPositiveBalance += 1;
        else if (balance < 0)
            clientsWithDeficit += 1;
        else
            clientsBalanced += 1;
        clients.push({
            clientKey: client.clientKey,
            partnerId: client.partnerId,
            clientName: client.clientName,
            totalIn: client.totalIn,
            totalUsed: client.totalUsed,
            totalTransferredOut: client.totalTransferredOut,
            balance,
            salesOrderCount: salesOrderNames.length || client.salesOrderHistory.length,
            intakeCount: client.intakeHistory.length,
            salesOrderNames,
            lastActivityAt: client.lastActivityAt,
            products,
            salesOrderAudit,
            salesOrderHistory: client.salesOrderHistory,
            intakeHistory: client.intakeHistory,
            transferHistory: client.transferHistory,
        });
    }
    // Sort clients: positive balances & deficits with recent activity first, then alphabetical
    clients.sort((a, b) => {
        const aNonZero = a.balance !== 0 ? 1 : 0;
        const bNonZero = b.balance !== 0 ? 1 : 0;
        if (aNonZero !== bNonZero)
            return bNonZero - aNonZero;
        if (b.lastActivityAt !== a.lastActivityAt)
            return b.lastActivityAt.localeCompare(a.lastActivityAt);
        return a.clientName.localeCompare(b.clientName);
    });
    return {
        generatedAt,
        summary: {
            totalClients: clients.length,
            totalBoardsIn,
            totalBoardsUsed,
            netBalance: roundQty(totalBoardsIn - totalBoardsUsed),
            clientsWithPositiveBalance,
            clientsBalanced,
            clientsWithDeficit,
        },
        clients,
    };
}
/**
 * Called automatically when an operator closes/finishes an MO in Shop Floor.
 * Calculates Boards Came In, Actual Boards Used (from Odoo stock.move), and Remaining Balance,
 * persists the audit snapshot in `mo_board_balance_logs`, and posts a concise summary to Odoo chatter.
 */
async function recordMoCloseBoardBalanceAudit(client, moId, closedBy) {
    if (!Number.isFinite(moId) || moId <= 0)
        return [];
    const mos = await client.searchReadRecords('mrp.production', {
        domain: [['id', '=', moId]],
        fields: ['id', 'name', 'origin', 'state', 'product_id'],
        limit: 1,
    }).catch(() => []);
    const mo = mos[0];
    if (!mo)
        return [];
    const rawMoves = await client.searchReadRecords('stock.move', {
        domain: [
            ['raw_material_production_id', '=', moId],
            ['state', '!=', 'cancel'],
        ],
        fields: ['id', 'product_id', 'product_uom_qty', 'quantity', 'state'],
        limit: 200,
    }).catch(() => []);
    const boardMoves = rawMoves.filter((m) => Array.isArray(m.product_id) && (0, boardProductClassifier_1.isBoardProductName)(String(m.product_id[1] || '')));
    if (!boardMoves.length)
        return [];
    const rawOrigin = String(mo.origin || '').trim();
    const salesOrder = (0, helpers_1.extractSoNameFromOrigin)(rawOrigin) || rawOrigin || '';
    let partnerId = 0;
    let clientName = '';
    let soId = 0;
    if (salesOrder) {
        const sos = await client.searchReadRecords('sale.order', {
            domain: [['name', '=', salesOrder]],
            fields: ['id', 'name', 'partner_id'],
            limit: 1,
        }).catch(() => []);
        if (sos[0]) {
            soId = Number(sos[0].id || 0);
            if (Array.isArray(sos[0].partner_id)) {
                partnerId = Number(sos[0].partner_id[0] || 0);
                clientName = String(sos[0].partner_id[1] || '').trim();
            }
        }
    }
    if (!partnerId) {
        const pendingMatch = await (0, db_1.queryAll)(`SELECT partner_id, partner_name FROM shop_floor_pending_processes WHERE mo_id = ? LIMIT 1`, [moId]).catch(() => []);
        if (pendingMatch[0]) {
            partnerId = Number(pendingMatch[0].partner_id || 0);
            clientName = String(pendingMatch[0].partner_name || '').trim();
        }
    }
    // Group actual board usage on this closed MO by product
    const usedByProd = new Map();
    for (const m of boardMoves) {
        const pid = Array.isArray(m.product_id) ? Number(m.product_id[0] || 0) : 0;
        const pName = Array.isArray(m.product_id) ? String(m.product_id[1] || '').trim() : '';
        if (!pid || !pName)
            continue;
        const actualQty = roundQty(Number(m.quantity || m.product_uom_qty || 0));
        const existing = usedByProd.get(pid);
        if (existing) {
            existing.qtyUsed = roundQty(existing.qtyUsed + actualQty);
        }
        else {
            usedByProd.set(pid, { productId: pid, productName: pName, qtyUsed: actualQty });
        }
    }
    // Query client's active intake logs for Boards Came In calculation
    const clientIntakes = partnerId > 0
        ? await (0, db_1.queryAll)(`SELECT product_id, product_name, quantity FROM board_intake_queue
         WHERE partner_id = ? AND reverted_at IS NULL AND status != 'reverted'`, [partnerId]).catch(() => [])
        : [];
    const savedRows = [];
    const chatterLines = [
        `📊 <strong>MO CLOSED — BOARD BALANCE AUDIT</strong>`,
        `• <strong>MO:</strong> ${mo.name}${salesOrder ? ` (${salesOrder})` : ''}`,
        clientName ? `• <strong>Client:</strong> ${clientName}` : '',
        `• <strong>Closed By:</strong> ${closedBy || 'Operator'}`,
    ].filter(Boolean);
    for (const item of usedByProd.values()) {
        const targetKey = makeProductKey(item.productId, item.productName);
        const boardsIn = roundQty(clientIntakes
            .filter((r) => makeProductKey(r.product_id, r.product_name) === targetKey)
            .reduce((sum, r) => sum + Math.max(0, Number(r.quantity || 0)), 0));
        const boardsUsed = item.qtyUsed;
        const boardsBalance = roundQty(boardsIn - boardsUsed);
        const rowId = `mo-close:${moId}:${item.productId}`;
        const nowIso = new Date().toISOString();
        const dialect = (0, db_1.getDatabaseDialect)();
        if (dialect === 'mysql') {
            await (0, db_1.execute)(`INSERT INTO mo_board_balance_logs
          (id, mo_id, mo_name, sales_order, partner_id, client_name, product_id, product_name, boards_in, boards_used, boards_balance, closed_by, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON DUPLICATE KEY UPDATE
          boards_in = VALUES(boards_in),
          boards_used = VALUES(boards_used),
          boards_balance = VALUES(boards_balance),
          closed_by = VALUES(closed_by),
          closed_at = CURRENT_TIMESTAMP`, [rowId, moId, mo.name, salesOrder, partnerId, clientName, item.productId, item.productName, boardsIn, boardsUsed, boardsBalance, closedBy || 'Operator']);
        }
        else {
            await (0, db_1.execute)(`INSERT OR REPLACE INTO mo_board_balance_logs
          (id, mo_id, mo_name, sales_order, partner_id, client_name, product_id, product_name, boards_in, boards_used, boards_balance, closed_by, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`, [rowId, moId, mo.name, salesOrder, partnerId, clientName, item.productId, item.productName, boardsIn, boardsUsed, boardsBalance, closedBy || 'Operator']);
        }
        // Also mark corresponding shop_floor_pending_processes row as closed
        await (0, db_1.execute)(`UPDATE shop_floor_pending_processes SET is_mo_closed = 1, updated_at = CURRENT_TIMESTAMP WHERE mo_id = ? AND product_id = ?`, [moId, item.productId]).catch(() => undefined);
        const saved = {
            id: rowId,
            mo_id: moId,
            mo_name: mo.name,
            sales_order: salesOrder,
            partner_id: partnerId,
            client_name: clientName,
            product_id: item.productId,
            product_name: item.productName,
            boards_in: boardsIn,
            boards_used: boardsUsed,
            boards_balance: boardsBalance,
            closed_by: closedBy || 'Operator',
            closed_at: nowIso,
        };
        savedRows.push(saved);
        chatterLines.push(`• <strong>${item.productName}:</strong> Came In: <strong>${boardsIn}</strong> · Used (Actual): <strong>${boardsUsed}</strong> · Remaining Balance: <strong>${boardsBalance > 0 ? '+' + boardsBalance : boardsBalance}</strong>`);
        await (0, logService_1.logEvent)('info', 'MO closed — board balance logged', {
            moId,
            moName: mo.name,
            salesOrder,
            partnerId,
            clientName,
            productId: item.productId,
            productName: item.productName,
            boardsIn,
            boardsUsed,
            boardsBalance,
            closedBy: closedBy || 'Operator',
        }).catch(() => undefined);
    }
    const chatterHtml = chatterLines.join('<br/>\n');
    await client.postModelChatterMessage('mrp.production', moId, chatterHtml).catch(() => undefined);
    if (soId > 0) {
        await client.postModelChatterMessage('sale.order', soId, chatterHtml).catch(() => undefined);
    }
    return savedRows;
}
async function createBoardBalanceTransfer(input) {
    const qty = roundQty(Number(input.quantity || 0));
    if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('Transfer quantity must be greater than 0.');
    }
    const fromClientName = String(input.fromClientName || '').trim();
    const productName = String(input.productName || '').trim();
    if (!fromClientName || !productName) {
        throw new Error('Source client and board product are required.');
    }
    if (input.transferType === 'client_transfer' && !String(input.toClientName || '').trim()) {
        throw new Error('Please select a destination client for the transfer.');
    }
    const id = `bbt_${Date.now()}_${node_crypto_1.default.randomBytes(4).toString('hex')}`;
    const createdAt = new Date().toISOString();
    const toPartnerId = input.transferType === 'client_transfer' ? Number(input.toPartnerId || 0) : 0;
    const toClientName = input.transferType === 'client_transfer' ? String(input.toClientName || '').trim() : '';
    const toSalesOrder = input.transferType === 'client_transfer' ? String(input.toSalesOrder || '').trim() : '';
    const fromSalesOrder = String(input.fromSalesOrder || '').trim();
    const notes = String(input.notes || '').trim() || null;
    await (0, db_1.execute)(`INSERT INTO board_balance_transfers
      (id, transfer_type, from_partner_id, from_client_name, from_sales_order, to_partner_id, to_client_name, to_sales_order, product_id, product_name, quantity, notes, actor_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`, [
        id,
        input.transferType,
        Number(input.fromPartnerId || 0),
        fromClientName,
        fromSalesOrder,
        toPartnerId,
        toClientName,
        toSalesOrder,
        Number(input.productId || 0),
        productName,
        qty,
        notes,
        String(input.actorName || 'Operator').trim(),
    ]);
    await (0, logService_1.logEvent)('info', 'Board balance transfer/delivery recorded', {
        transferId: id,
        transferType: input.transferType,
        fromClientName,
        fromSalesOrder,
        toClientName,
        toSalesOrder,
        productName,
        quantity: qty,
        notes,
        actorName: input.actorName,
    }).catch(() => undefined);
    return {
        id,
        transfer_type: input.transferType,
        from_partner_id: Number(input.fromPartnerId || 0),
        from_client_name: fromClientName,
        from_sales_order: fromSalesOrder,
        to_partner_id: toPartnerId,
        to_client_name: toClientName,
        to_sales_order: toSalesOrder,
        product_id: Number(input.productId || 0),
        product_name: productName,
        quantity: qty,
        notes,
        actor_name: String(input.actorName || 'Operator').trim(),
        created_at: createdAt,
    };
}
/**
 * Load all active board intake logs, MO board usage records, closed-MO balance snapshots,
 * retro-claimed SO links, and balance transfers/deliveries from the database.
 */
async function getClientBoardBalanceReport() {
    const [intakeRows, usageRows, moCloseLogs, transfers, claimedCacheRows] = await Promise.all([
        (0, db_1.queryAll)(`SELECT id, product_id, product_name, partner_id, customer_name, quantity,
              actor_name, vehicle_registration, arrival_date, arrival_time, gate,
              is_purchase, purchase_order_reference, status, reverted_at, created_at, synced_at
       FROM board_intake_queue
       WHERE reverted_at IS NULL
         AND status != 'reverted'
         AND partner_id > 0
         AND customer_name != 'Pending Client Matching'
       ORDER BY created_at DESC`),
        (0, db_1.queryAll)(`SELECT id, mo_id, mo_name, origin, partner_id, partner_name, product_id, product_name,
              qty_needed, qty_reserved, qty_missing, status, loaded_at, loaded_by,
              is_mo_closed, no_backorder_closed, created_at, updated_at
       FROM shop_floor_pending_processes
       WHERE process_type = 'board_intake'
         AND (partner_id > 0 OR TRIM(COALESCE(partner_name, '')) != '')
       ORDER BY updated_at DESC, created_at DESC`),
        (0, db_1.queryAll)(`SELECT id, mo_id, mo_name, sales_order, partner_id, client_name, product_id, product_name,
              boards_in, boards_used, boards_balance, closed_by, closed_at
       FROM mo_board_balance_logs
       ORDER BY closed_at DESC`).catch(() => []),
        (0, db_1.queryAll)(`SELECT id, transfer_type, from_partner_id, from_client_name, from_sales_order,
              to_partner_id, to_client_name, to_sales_order, product_id, product_name,
              quantity, notes, actor_name, created_at
       FROM board_balance_transfers
       ORDER BY created_at DESC`).catch(() => []),
        (0, db_1.queryAll)(`SELECT cache_key, payload_json FROM shop_floor_shared_cache WHERE cache_key LIKE 'retro-log-claimed:%'`).catch(() => []),
    ]);
    const claimedSoByLogId = {};
    for (const row of claimedCacheRows) {
        const logId = String(row.cache_key || '').replace(/^retro-log-claimed:/, '').trim();
        if (!logId || !row.payload_json)
            continue;
        try {
            const parsed = JSON.parse(row.payload_json);
            if (parsed?.soName) {
                claimedSoByLogId[logId] = String(parsed.soName);
            }
        }
        catch {
            // ignore malformed cache entry
        }
    }
    return buildClientBoardBalanceReport(intakeRows, usageRows, new Date().toISOString(), {
        moCloseLogs,
        transfers,
        claimedSoByLogId,
    });
}
