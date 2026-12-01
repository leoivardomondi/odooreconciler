import { queryAll } from '../models/db';
import { extractSoNameFromOrigin } from '../utils/helpers';
import { normalizeBoardProductName } from './boardProductClassifier';

export type BoardIntakeLedgerRow = {
  id: string;
  product_id: number;
  product_name: string;
  partner_id: number;
  customer_name: string;
  quantity: number;
  actor_name: string;
  vehicle_registration: string | null;
  arrival_date: string | null;
  arrival_time: string | null;
  gate: string | null;
  is_purchase: number | boolean;
  purchase_order_reference: string | null;
  status: string;
  reverted_at: string | null;
  created_at: string;
  synced_at: string | null;
};

export type BoardUsageLedgerRow = {
  id: string;
  mo_id: number;
  mo_name: string;
  origin: string | null;
  partner_id: number;
  partner_name: string;
  product_id: number;
  product_name: string;
  qty_needed: number;
  qty_reserved: number;
  qty_missing: number;
  status: string;
  loaded_at: string | null;
  loaded_by: string | null;
  is_mo_closed: number | boolean;
  no_backorder_closed: number | boolean;
  created_at: string;
  updated_at: string;
};

export interface ClientBoardProductBalance {
  productKey: string;
  productId: number | null;
  productName: string;
  boardsIn: number;
  boardsUsed: number;
  balance: number;
}

export interface ClientSalesOrderUsageEntry {
  salesOrder: string;
  rawOrigin: string;
  moId: number;
  moName: string;
  productId: number | null;
  productName: string;
  qtyUsed: number;
  qtyNeeded: number;
  qtyMissing: number;
  status: 'closed' | 'loaded' | 'in_progress';
  statusLabel: string;
  date: string;
  loadedBy: string | null;
}

export interface ClientBoardIntakeEntry {
  id: string;
  productId: number | null;
  productName: string;
  quantity: number;
  date: string;
  arrivalTime: string | null;
  isPurchase: boolean;
  purchaseOrderReference: string | null;
  vehicleRegistration: string | null;
  gate: string | null;
  actorName: string;
  status: string;
}

export interface ClientBoardBalanceRecord {
  clientKey: string;
  partnerId: number | null;
  clientName: string;
  totalIn: number;
  totalUsed: number;
  balance: number;
  salesOrderCount: number;
  intakeCount: number;
  salesOrderNames: string[];
  lastActivityAt: string;
  products: ClientBoardProductBalance[];
  salesOrderHistory: ClientSalesOrderUsageEntry[];
  intakeHistory: ClientBoardIntakeEntry[];
}

export interface ClientBoardBalanceSummary {
  totalClients: number;
  totalBoardsIn: number;
  totalBoardsUsed: number;
  netBalance: number;
  clientsWithPositiveBalance: number;
  clientsBalanced: number;
  clientsWithDeficit: number;
}

export interface ClientBoardBalanceReport {
  generatedAt: string;
  summary: ClientBoardBalanceSummary;
  clients: ClientBoardBalanceRecord[];
}

function roundQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function normalizeClientName(name: string | null | undefined): string {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function makeProductKey(productId: number | null | undefined, productName: string | null | undefined): string {
  const normName = normalizeBoardProductName(productName);
  if (normName) return `name:${normName}`;
  if (productId && Number(productId) > 0) return `id:${Number(productId)}`;
  return `raw:${String(productName || 'unknown').trim().toLowerCase()}`;
}

/**
 * Compute how many boards were actually used / allocated for a shop_floor_pending_processes row.
 */
export function computeBoardsUsedForProcess(row: Pick<
  BoardUsageLedgerRow,
  'qty_needed' | 'qty_reserved' | 'qty_missing' | 'status' | 'is_mo_closed' | 'no_backorder_closed'
>): number {
  const needed = Math.max(0, Number(row.qty_needed || 0));
  const reserved = Math.max(0, Number(row.qty_reserved || 0));
  const missing = Math.max(0, Number(row.qty_missing || 0));
  const isClosed = Boolean(Number(row.is_mo_closed || 0));
  const isNoBackorder = Boolean(Number(row.no_backorder_closed || 0));
  const isLoaded = String(row.status || '').toLowerCase() === 'loaded';

  if (isNoBackorder) {
    if (reserved > 0) return roundQty(Math.min(needed, reserved));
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
export function buildClientBoardBalanceReport(
  intakeRows: BoardIntakeLedgerRow[],
  usageRows: BoardUsageLedgerRow[],
  generatedAt: string = new Date().toISOString(),
): ClientBoardBalanceReport {
  interface MutableClient {
    clientKey: string;
    partnerId: number | null;
    clientName: string;
    totalIn: number;
    totalUsed: number;
    lastActivityAt: string;
    products: Map<string, ClientBoardProductBalance>;
    salesOrderHistory: ClientSalesOrderUsageEntry[];
    intakeHistory: ClientBoardIntakeEntry[];
  }

  const clientsByKey = new Map<string, MutableClient>();
  const keyByPartnerId = new Map<number, string>();
  const keyByNormalizedName = new Map<string, string>();

  const getOrCreateClient = (partnerIdRaw: number | null | undefined, nameRaw: string | null | undefined): MutableClient | null => {
    const partnerId = Number(partnerIdRaw || 0) > 0 ? Number(partnerIdRaw) : null;
    const cleanName = String(nameRaw || '').trim();
    const normName = normalizeClientName(cleanName);

    if (!partnerId && !normName) return null;
    if (normName === 'pending client matching' || normName === 'unknown client') return null;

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
        lastActivityAt: '',
        products: new Map(),
        salesOrderHistory: [],
        intakeHistory: [],
      });
    }

    const client = clientsByKey.get(key)!;
    if (partnerId && !client.partnerId) {
      client.partnerId = partnerId;
    }
    if (partnerId) keyByPartnerId.set(partnerId, key);
    if (normName) keyByNormalizedName.set(normName, key);
    if (cleanName && (!client.clientName || client.clientName.startsWith('Client #'))) {
      client.clientName = cleanName;
    }
    return client;
  };

  const getOrCreateProduct = (
    client: MutableClient,
    productIdRaw: number | null | undefined,
    productNameRaw: string | null | undefined,
  ): ClientBoardProductBalance => {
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
        balance: 0,
      };
      client.products.set(productKey, prod);
    } else if (productId && !prod.productId) {
      prod.productId = productId;
    }
    return prod;
  };

  // 1. Aggregate Boards Came In
  for (const row of intakeRows) {
    if (row.reverted_at || String(row.status || '').toLowerCase() === 'reverted') continue;
    const qty = roundQty(Math.max(0, Number(row.quantity || 0)));
    if (qty <= 0) continue;

    const client = getOrCreateClient(row.partner_id, row.customer_name);
    if (!client) continue;

    const prod = getOrCreateProduct(client, row.product_id, row.product_name);
    prod.boardsIn = roundQty(prod.boardsIn + qty);
    client.totalIn = roundQty(client.totalIn + qty);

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

  // 2. Aggregate Boards Used (with Sales Order source history)
  for (const row of usageRows) {
    const qtyUsed = computeBoardsUsedForProcess(row);
    const qtyNeeded = roundQty(Math.max(0, Number(row.qty_needed || 0)));
    const qtyMissing = roundQty(Math.max(0, Number(row.qty_missing || 0)));
    if (qtyUsed <= 0 && qtyNeeded <= 0) continue;

    const client = getOrCreateClient(row.partner_id, row.partner_name);
    if (!client) continue;

    const prod = getOrCreateProduct(client, row.product_id, row.product_name);
    prod.boardsUsed = roundQty(prod.boardsUsed + qtyUsed);
    client.totalUsed = roundQty(client.totalUsed + qtyUsed);

    const rawOrigin = String(row.origin || '').trim();
    const extractedSo = extractSoNameFromOrigin(rawOrigin);
    const salesOrder = extractedSo || rawOrigin || 'Direct MO (No SO)';
    const isClosed = Boolean(Number(row.is_mo_closed || 0));
    const isLoaded = String(row.status || '').toLowerCase() === 'loaded';
    const status: ClientSalesOrderUsageEntry['status'] = isClosed
      ? 'closed'
      : isLoaded
        ? 'loaded'
        : 'in_progress';
    const statusLabel = isClosed ? 'Completed' : isLoaded ? 'Loaded' : 'In Progress';
    const activityTs = String(row.loaded_at || row.updated_at || row.created_at || '');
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
      loadedBy: row.loaded_by || null,
    });
  }

  // 3. Finalize balances & sort
  const clients: ClientBoardBalanceRecord[] = [];
  let totalBoardsIn = 0;
  let totalBoardsUsed = 0;
  let clientsWithPositiveBalance = 0;
  let clientsBalanced = 0;
  let clientsWithDeficit = 0;

  for (const client of clientsByKey.values()) {
    const products = Array.from(client.products.values())
      .map((p) => ({
        ...p,
        balance: roundQty(p.boardsIn - p.boardsUsed),
      }))
      .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance) || b.boardsIn - a.boardsIn || a.productName.localeCompare(b.productName));

    const balance = roundQty(client.totalIn - client.totalUsed);
    const salesOrderNames = [...new Set(client.salesOrderHistory.map((h) => h.salesOrder).filter((s) => s && s !== 'Direct MO (No SO)'))].sort();

    client.salesOrderHistory.sort((a, b) => b.date.localeCompare(a.date) || b.moName.localeCompare(a.moName));
    client.intakeHistory.sort((a, b) => b.date.localeCompare(a.date) || (b.arrivalTime || '').localeCompare(a.arrivalTime || ''));

    totalBoardsIn = roundQty(totalBoardsIn + client.totalIn);
    totalBoardsUsed = roundQty(totalBoardsUsed + client.totalUsed);
    if (balance > 0) clientsWithPositiveBalance += 1;
    else if (balance < 0) clientsWithDeficit += 1;
    else clientsBalanced += 1;

    clients.push({
      clientKey: client.clientKey,
      partnerId: client.partnerId,
      clientName: client.clientName,
      totalIn: client.totalIn,
      totalUsed: client.totalUsed,
      balance,
      salesOrderCount: salesOrderNames.length || client.salesOrderHistory.length,
      intakeCount: client.intakeHistory.length,
      salesOrderNames,
      lastActivityAt: client.lastActivityAt,
      products,
      salesOrderHistory: client.salesOrderHistory,
      intakeHistory: client.intakeHistory,
    });
  }

  // Sort clients: positive balances & deficits with recent activity first, then alphabetical
  clients.sort((a, b) => {
    const aNonZero = a.balance !== 0 ? 1 : 0;
    const bNonZero = b.balance !== 0 ? 1 : 0;
    if (aNonZero !== bNonZero) return bNonZero - aNonZero;
    if (b.lastActivityAt !== a.lastActivityAt) return b.lastActivityAt.localeCompare(a.lastActivityAt);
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
 * Load all active board intake logs and MO board usage records from the database
 * and return the complete per-client board balance report.
 */
export async function getClientBoardBalanceReport(): Promise<ClientBoardBalanceReport> {
  const [intakeRows, usageRows] = await Promise.all([
    queryAll<BoardIntakeLedgerRow>(
      `SELECT id, product_id, product_name, partner_id, customer_name, quantity,
              actor_name, vehicle_registration, arrival_date, arrival_time, gate,
              is_purchase, purchase_order_reference, status, reverted_at, created_at, synced_at
       FROM board_intake_queue
       WHERE reverted_at IS NULL
         AND status != 'reverted'
         AND partner_id > 0
         AND customer_name != 'Pending Client Matching'
       ORDER BY created_at DESC`,
    ),
    queryAll<BoardUsageLedgerRow>(
      `SELECT id, mo_id, mo_name, origin, partner_id, partner_name, product_id, product_name,
              qty_needed, qty_reserved, qty_missing, status, loaded_at, loaded_by,
              is_mo_closed, no_backorder_closed, created_at, updated_at
       FROM shop_floor_pending_processes
       WHERE process_type = 'board_intake'
         AND (partner_id > 0 OR TRIM(COALESCE(partner_name, '')) != '')
       ORDER BY updated_at DESC, created_at DESC`,
    ),
  ]);

  return buildClientBoardBalanceReport(intakeRows, usageRows);
}
