import { queryAll } from '../models/db';
import {
  getPendingShopFloorProcesses,
  getShopFloorDashboardSnapshot,
  getShopFloorSharedCache,
} from '../models/repositories';
import { AuthSessionUser } from '../models/types';
import { isExcludedFromBoardLogs } from '../utils/shopFloorReporting';

export type OperatorPopupCategoryId =
  | 'match_unmatched_boards'
  | 'log_overdue_boards'
  | 'undone_manufacturings';

export const OPERATOR_POPUP_ROTATION_ORDER: OperatorPopupCategoryId[] = [
  'match_unmatched_boards',
  'log_overdue_boards',
  'undone_manufacturings',
];

export interface OperatorPopupPreviewItem {
  primary: string;
  secondary: string;
  badge?: string;
  badgeTone?: 'warning' | 'danger' | 'primary';
}

export interface OperatorActionPopup {
  id: OperatorPopupCategoryId;
  eyebrow: string;
  title: string;
  summary: string;
  count: number;
  urgentCount: number;
  tone: 'warning' | 'danger' | 'primary';
  actionLabel: string;
  actionUrl: string;
  items: OperatorPopupPreviewItem[];
}

export type UnmatchedBoardLogRow = {
  id: string;
  product_name: string;
  quantity: number;
  customer_name: string | null;
  arrival_date: string | null;
  created_at: string | null;
  actor_name: string | null;
  gate: string | null;
  vehicle_registration: string | null;
};

export interface PendingBoardProcessRow {
  mo_id: number;
  mo_name: string;
  origin?: string | null;
  partner_name: string;
  product_name: string;
  qty_missing: number;
  qty_needed: number;
  is_mo_closed?: number | boolean | null;
  last_synced_at?: string | null;
}

export interface CachedWorkOrderRow {
  moId?: number;
  moName?: string;
  clientName?: string;
  customer?: string;
  productName?: string;
  product?: string;
  area?: string;
  state?: string;
  isOverdue?: boolean;
  overdueDays?: number;
}

const EXCLUDED_POPUP_RECIPIENT_LOCALS = ['raphael', 'charles'];

export function isEligibleForOperatorPopups(user: AuthSessionUser | null | undefined): boolean {
  if (!user) return false;
  if (String(user.role || '').toLowerCase() === 'finance') return false;
  const localPart = String(user.email || '').trim().toLowerCase().split('@')[0] || '';
  if (EXCLUDED_POPUP_RECIPIENT_LOCALS.some((blocked) => localPart.includes(blocked))) {
    return false;
  }
  return Boolean((user.apps || []).some((app) => app === 'shop-floor' || app === 'shop-floor-admin') || user.role === 'admin');
}

export function normalizePopupCategoryId(value: unknown): OperatorPopupCategoryId | null {
  const raw = String(value || '').trim();
  if (
    raw === 'match_unmatched_boards'
    || raw === 'log_overdue_boards'
    || raw === 'undone_manufacturings'
  ) {
    return raw;
  }
  return null;
}

/**
 * Picks strictly ONE popup to show on the current app access, rotating in canonical
 * round-robin order after `lastShownId` and automatically skipping empty categories.
 */
export function selectNextOperatorActionPopup(
  availablePopups: OperatorActionPopup[],
  lastShownId: OperatorPopupCategoryId | null | undefined,
): { popup: OperatorActionPopup | null; position: number; total: number } {
  const byId = new Map<OperatorPopupCategoryId, OperatorActionPopup>();
  for (const item of availablePopups) {
    if (item && item.count > 0) {
      byId.set(item.id, item);
    }
  }

  const ordered = OPERATOR_POPUP_ROTATION_ORDER
    .map((id) => byId.get(id))
    .filter((item): item is OperatorActionPopup => Boolean(item));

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

  const lastCanonicalIdx = OPERATOR_POPUP_ROTATION_ORDER.indexOf(normalizedLast);
  for (let offset = 1; offset <= OPERATOR_POPUP_ROTATION_ORDER.length; offset += 1) {
    const candidateId = OPERATOR_POPUP_ROTATION_ORDER[(lastCanonicalIdx + offset) % OPERATOR_POPUP_ROTATION_ORDER.length];
    const matchIdx = ordered.findIndex((item) => item.id === candidateId);
    if (matchIdx >= 0) {
      return { popup: ordered[matchIdx], position: matchIdx + 1, total: ordered.length };
    }
  }

  return { popup: ordered[0], position: 1, total: ordered.length };
}

function formatQty(value: number): string {
  const num = Number(value || 0);
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}

function formatDateTag(value: string | null | undefined): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return raw.slice(0, 10);
}

export function buildOperatorActionPopupsFromData(params: {
  surface: 'public' | 'authenticated';
  excludeBoardLogs?: boolean;
  unmatchedLogs: UnmatchedBoardLogRow[];
  pendingBoards: PendingBoardProcessRow[];
  workOrders: CachedWorkOrderRow[];
  nowMs?: number;
}): OperatorActionPopup[] {
  const popups: OperatorActionPopup[] = [];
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
        if (bClosed !== aClosed) return bClosed - aClosed;
        const aTime = a.last_synced_at ? Date.parse(a.last_synced_at) || 0 : 0;
        const bTime = b.last_synced_at ? Date.parse(b.last_synced_at) || 0 : 0;
        return aTime - bTime;
      });

    if (activePendingBoards.length > 0) {
      const totalMissingSheets = activePendingBoards.reduce((sum, row) => sum + Number(row.qty_missing || 0), 0);
      const urgentCount = activePendingBoards.filter((row) => {
        if (row.is_mo_closed) return true;
        if (!row.last_synced_at) return false;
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
  const undoneByMo = new Map<string, CachedWorkOrderRow>();
  for (const wo of params.workOrders || []) {
    const state = String(wo.state || '').toLowerCase();
    if (!state || state === 'done' || state === 'cancel') continue;
    const key = String(wo.moId || wo.moName || `${wo.productName || wo.product}:${wo.clientName || wo.customer}`);
    const existing = undoneByMo.get(key);
    if (!existing) {
      undoneByMo.set(key, wo);
    } else {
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
    if (overdueDiff !== 0) return overdueDiff;
    const daysDiff = Number(b.overdueDays || 0) - Number(a.overdueDays || 0);
    if (daysDiff !== 0) return daysDiff;
    const progressDiff = (b.state === 'progress' ? 1 : 0) - (a.state === 'progress' ? 1 : 0);
    if (progressDiff !== 0) return progressDiff;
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

export async function getRotatedOperatorActionPopup(options: {
  surface: 'public' | 'authenticated';
  authUser?: AuthSessionUser | null;
  lastShownId?: string | null;
  cachedWorkOrders?: CachedWorkOrderRow[];
}): Promise<{
  popup: OperatorActionPopup | null;
  position: number;
  total: number;
  availableIds: OperatorPopupCategoryId[];
}> {
  if (options.surface === 'authenticated' && !isEligibleForOperatorPopups(options.authUser)) {
    return { popup: null, position: 0, total: 0, availableIds: [] };
  }

  const excludeBoardLogs = Boolean(
    options.surface === 'authenticated'
    && options.authUser
    && isExcludedFromBoardLogs({ name: options.authUser.displayName, email: options.authUser.email }),
  );

  const [unmatchedLogs, pendingBoards, sharedWorkOrdersCache, userSnapshot] = await Promise.all([
    excludeBoardLogs
      ? Promise.resolve([] as UnmatchedBoardLogRow[])
      : queryAll<UnmatchedBoardLogRow>(
          `SELECT id, product_name, quantity, customer_name, arrival_date, created_at, actor_name, gate, vehicle_registration
           FROM board_intake_queue
           WHERE reverted_at IS NULL
             AND status IN ('synced', 'pending', 'processing')
             AND (partner_id IS NULL OR partner_id = 0 OR customer_name = 'Pending Client Matching')
           ORDER BY COALESCE(arrival_date, created_at) DESC, created_at DESC
           LIMIT 50`,
          [],
        ).catch(() => [] as UnmatchedBoardLogRow[]),
    excludeBoardLogs
      ? Promise.resolve([] as PendingBoardProcessRow[])
      : getPendingShopFloorProcesses({ status: 'pending' }).catch(() => [] as PendingBoardProcessRow[]),
    options.cachedWorkOrders
      ? Promise.resolve(null)
      : getShopFloorSharedCache<{ workOrders?: CachedWorkOrderRow[] }>('shop-floor:shared-work-orders:v1').catch(() => null),
    options.cachedWorkOrders || !options.authUser?.email
      ? Promise.resolve(null)
      : getShopFloorDashboardSnapshot<{ workOrders?: CachedWorkOrderRow[] }>(options.authUser.email.trim().toLowerCase()).catch(() => null),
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
