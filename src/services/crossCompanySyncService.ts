import { OdooClient } from './odooClient.js';
import { logEvent } from './logService.js';
import {
  purgeInvalidCrossCompanyPoLogs,
  upsertCrossCompanyPoLog,
} from '../models/repositories.js';

export interface StandalonePoMirrorSyncResult {
  sourcePoId: number;
  sourcePoName: string;
  sourcePoState: string;
  targetPoId?: number;
  targetPoName?: string;
  billId?: number;
  billName?: string;
  paymentId?: number;
  paymentName?: string;
  action: 'created_draft' | 'approved_and_paid' | 'already_up_to_date' | 'skipped' | 'error';
  message: string;
}

export interface CrossCompanySyncReport {
  timestamp: string;
  processedCount: number;
  results: StandalonePoMirrorSyncResult[];
}

const URBAN_VIBE_2_COMPANY_ID = 3;
const URBAN_VIBE_1_COMPANY_ID = 1;
const COMPANY_3_BANK_JOURNAL_ID = 25; // Bank (BNK1)
const START_DATE_FILTER = '2026-11-01 00:00:00';
const PO_TAX_OPTION_FIELD = 'x_studio_selection_field_68_1k74mkea1';
const COMPANY_3_CONTEXT = { allowed_company_ids: [URBAN_VIBE_2_COMPANY_ID] };
const inFlightPoSyncs = new Map<number, Promise<StandalonePoMirrorSyncResult>>();

interface SourcePoRecord {
  id: number;
  name: string;
  partner_id: [number, string];
  company_id: [number, string];
  date_order: string;
  date_approve: string | false;
  origin: string | false;
  state: string;
  amount_total: number;
  order_line: number[];
  x_studio_selection_field_68_1k74mkea1?: string | false;
}

interface SourcePoLineRecord {
  id: number;
  display_type?: 'line_section' | 'line_note' | false | null;
  product_id: [number, string] | false;
  name: string;
  product_qty: number;
  product_uom_id: [number, string] | false;
  price_unit: number;
  tax_ids?: number[];
  date_planned: string | false;
}

interface MirrorPoCandidate {
  id: number;
  name: string;
  state: string;
  company_id?: [number, string];
  origin?: string | false;
  invoice_status?: string | null;
  invoice_ids?: number[];
  picking_ids?: number[];
  amount_total?: number;
  date_order?: string;
  partner_id?: [number, string];
  [key: string]: any;
}

function hasSalesOrderOrMoOrigin(origin: string | false | null | undefined): boolean {
  const normalized = String(origin || '').trim().toUpperCase();
  if (!normalized) return false;
  return (
    /^S0\d/.test(normalized) ||
    /\bS0\d/.test(normalized) ||
    normalized.includes('SO') ||
    normalized.includes('/MO/') ||
    normalized.startsWith('MO/')
  );
}

/**
 * Selects the best mirror PO in Company 3 when multiple mirrors exist for the
 * same Company 1 source PO: prefers confirmed/billed mirrors over stray drafts.
 */
export function selectPreferredMirrorPo<T extends MirrorPoCandidate>(mirrors: T[]): T | null {
  const active = mirrors.filter((mirror) => mirror.state !== 'cancel');
  if (!active.length) return null;
  return [...active].sort((left, right) => {
    const leftConfirmed = ['purchase', 'done'].includes(left.state) ? 1 : 0;
    const rightConfirmed = ['purchase', 'done'].includes(right.state) ? 1 : 0;
    if (rightConfirmed !== leftConfirmed) return rightConfirmed - leftConfirmed;

    const leftBills = Array.isArray(left.invoice_ids) ? left.invoice_ids.length : 0;
    const rightBills = Array.isArray(right.invoice_ids) ? right.invoice_ids.length : 0;
    if (rightBills !== leftBills) return rightBills - leftBills;

    return left.id - right.id;
  })[0];
}

function buildMirrorOrderLineCommands(
  lines: SourcePoLineRecord[],
  fallbackDateOrder: string,
): Array<[number, number, Record<string, unknown>]> {
  const commands: Array<[number, number, Record<string, unknown>]> = [];
  for (const l of lines) {
    if (l.display_type === 'line_note' || l.display_type === 'line_section') {
      commands.push([
        0,
        0,
        {
          display_type: l.display_type,
          name: l.name || '',
        },
      ]);
      continue;
    }
    if (!Array.isArray(l.product_id) || !l.product_id[0]) {
      continue;
    }
    commands.push([
      0,
      0,
      {
        product_id: l.product_id[0],
        name: l.name,
        product_qty: l.product_qty,
        product_uom_id: l.product_uom_id ? l.product_uom_id[0] : false,
        price_unit: l.price_unit,
        date_planned: l.date_planned || fallbackDateOrder,
      },
    ]);
  }
  return commands;
}

export interface MirrorLineAmendmentPlan {
  hasChanges: boolean;
  updates: Array<{
    targetLineId: number;
    productName: string;
    oldQty: number;
    newQty: number;
    oldPrice: number;
    newPrice: number;
    vals: { product_qty: number; price_unit: number; name: string };
  }>;
  additions: Array<{
    productId: number;
    productName: string;
    qty: number;
    price: number;
    vals: Record<string, unknown>;
  }>;
  removals: Array<{
    targetLineId: number;
    productName: string;
    oldQty: number;
  }>;
  summaryLines: string[];
}

/**
 * Compares Company 1 source PO product lines against an existing Company 3 mirror PO's
 * product lines to compute the exact in-place amendments (updates, additions, removals).
 */
export function computeMirrorLineAmendments(
  sourceLines: SourcePoLineRecord[],
  targetLines: SourcePoLineRecord[],
  fallbackDateOrder: string,
): MirrorLineAmendmentPlan {
  const srcProducts = sourceLines.filter(
    (l) => !l.display_type && Array.isArray(l.product_id) && Boolean(l.product_id[0]),
  );
  const tgtProducts = targetLines.filter(
    (l) => !l.display_type && Array.isArray(l.product_id) && Boolean(l.product_id[0]),
  );

  const remainingTargetByProduct = new Map<number, SourcePoLineRecord[]>();
  for (const t of tgtProducts) {
    const pid = (t.product_id as [number, string])[0];
    const bucket = remainingTargetByProduct.get(pid) || [];
    bucket.push(t);
    remainingTargetByProduct.set(pid, bucket);
  }

  const updates: MirrorLineAmendmentPlan['updates'] = [];
  const additions: MirrorLineAmendmentPlan['additions'] = [];
  const removals: MirrorLineAmendmentPlan['removals'] = [];
  const summaryLines: string[] = [];

  for (const src of srcProducts) {
    const [pid, pname] = src.product_id as [number, string];
    const bucket = remainingTargetByProduct.get(pid);
    const matchedTarget = bucket && bucket.length > 0 ? bucket.shift()! : null;

    if (matchedTarget) {
      const qtyChanged = Math.abs((src.product_qty ?? 0) - (matchedTarget.product_qty ?? 0)) > 0.0001;
      const priceChanged = Math.abs((src.price_unit ?? 0) - (matchedTarget.price_unit ?? 0)) > 0.005;
      const nameChanged = String(src.name || '').trim() !== String(matchedTarget.name || '').trim();
      if (qtyChanged || priceChanged || nameChanged) {
        updates.push({
          targetLineId: matchedTarget.id,
          productName: pname || src.name,
          oldQty: matchedTarget.product_qty ?? 0,
          newQty: src.product_qty ?? 0,
          oldPrice: matchedTarget.price_unit ?? 0,
          newPrice: src.price_unit ?? 0,
          vals: {
            product_qty: src.product_qty,
            price_unit: src.price_unit,
            name: src.name,
          },
        });
        summaryLines.push(
          `Updated ${pname || src.name}: qty ${matchedTarget.product_qty} → ${src.product_qty}, price ${matchedTarget.price_unit} → ${src.price_unit}`,
        );
      }
    } else {
      additions.push({
        productId: pid,
        productName: pname || src.name,
        qty: src.product_qty ?? 0,
        price: src.price_unit ?? 0,
        vals: {
          product_id: pid,
          name: src.name,
          product_qty: src.product_qty,
          product_uom_id: src.product_uom_id ? src.product_uom_id[0] : false,
          price_unit: src.price_unit,
          date_planned: src.date_planned || fallbackDateOrder,
        },
      });
      summaryLines.push(`Added ${pname || src.name}: qty ${src.product_qty} @ ${src.price_unit}`);
    }
  }

  for (const leftoverList of remainingTargetByProduct.values()) {
    for (const leftover of leftoverList) {
      if ((leftover.product_qty ?? 0) > 0.0001) {
        const pname = Array.isArray(leftover.product_id) ? leftover.product_id[1] : leftover.name;
        removals.push({
          targetLineId: leftover.id,
          productName: pname || leftover.name,
          oldQty: leftover.product_qty ?? 0,
        });
        summaryLines.push(`Removed ${pname || leftover.name} (qty ${leftover.product_qty} → 0)`);
      }
    }
  }

  return {
    hasChanges: updates.length > 0 || additions.length > 0 || removals.length > 0,
    updates,
    additions,
    removals,
    summaryLines,
  };
}

async function syncMirrorPoLinesInPlace(
  client: OdooClient,
  sourcePo: SourcePoRecord,
  targetPo: { id: number; name: string; state: string; partner_id?: [number, string] },
): Promise<{ amended: boolean; summaryLines: string[] }> {
  // Locked/cancelled POs cannot be edited in place
  if (!['draft', 'sent', 'purchase'].includes(targetPo.state)) {
    return { amended: false, summaryLines: [] };
  }

  const [sourceLines, targetLines] = await Promise.all([
    client.searchReadRecords<SourcePoLineRecord>('purchase.order.line', {
      domain: [['order_id', '=', sourcePo.id]],
      fields: ['display_type', 'product_id', 'name', 'product_qty', 'product_uom_id', 'price_unit', 'tax_ids', 'date_planned'],
      order: 'id asc',
    }),
    client.searchReadRecords<SourcePoLineRecord>('purchase.order.line', {
      domain: [['order_id', '=', targetPo.id]],
      fields: ['display_type', 'product_id', 'name', 'product_qty', 'product_uom_id', 'price_unit', 'tax_ids', 'date_planned'],
      order: 'id asc',
      context: COMPANY_3_CONTEXT,
    }),
  ]);

  const plan = computeMirrorLineAmendments(sourceLines, targetLines, sourcePo.date_order);
  const partnerChanged =
    (targetPo.state === 'draft' || targetPo.state === 'sent') &&
    Array.isArray(sourcePo.partner_id) &&
    Array.isArray(targetPo.partner_id) &&
    sourcePo.partner_id[0] !== targetPo.partner_id[0];

  if (!plan.hasChanges && !partnerChanged) {
    return { amended: false, summaryLines: [] };
  }

  if (targetPo.state === 'draft' || targetPo.state === 'sent') {
    const updateVals: Record<string, unknown> = {
      order_line: [[5, 0, 0], ...buildMirrorOrderLineCommands(sourceLines, sourcePo.date_order)],
    };
    if (partnerChanged && sourcePo.partner_id?.[0]) {
      updateVals.partner_id = sourcePo.partner_id[0];
    }
    await client.writeRecord('purchase.order', [targetPo.id], updateVals, COMPANY_3_CONTEXT);
  } else if (targetPo.state === 'purchase') {
    for (const u of plan.updates) {
      await client.writeRecord('purchase.order.line', [u.targetLineId], u.vals, COMPANY_3_CONTEXT);
    }
    for (const r of plan.removals) {
      await client.writeRecord('purchase.order.line', [r.targetLineId], { product_qty: 0 }, COMPANY_3_CONTEXT);
    }
    if (plan.additions.length > 0) {
      await client.writeRecord(
        'purchase.order',
        [targetPo.id],
        { order_line: plan.additions.map((a) => [0, 0, a.vals]) },
        COMPANY_3_CONTEXT,
      );
    }
  }

  const allNotes = [
    ...(partnerChanged ? [`Vendor updated to ${sourcePo.partner_id?.[1]}`] : []),
    ...plan.summaryLines,
  ];
  await client.postModelChatterMessage(
    'purchase.order',
    targetPo.id,
    `✏️ <b>Cross-Company Amendment:</b> Updated ${targetPo.state === 'purchase' ? 'confirmed ' : ''}PO lines in place to match Company 1 source PO <b>${sourcePo.name}</b>:<br>• ${allNotes.join('<br>• ')}`,
  ).catch(() => null);

  return { amended: true, summaryLines: allNotes };
}

/**
 * Checks if a purchase order is a standalone ETR PO from November 1st, 2026 onwards in Company 1.
 * Excludes any PO linked to a Sales Order or Manufacturing Order because Company 3 creates
 * its own POs when a client-with-PIN Sales Order is duplicated into Company 3.
 */
export function isEligibleStandaloneEtrPo(po: SourcePoRecord): boolean {
  if (!po || po.company_id?.[0] !== URBAN_VIBE_1_COMPANY_ID) {
    return false;
  }
  const taxOption = String(po[PO_TAX_OPTION_FIELD] || '').trim().toUpperCase();
  if (taxOption !== 'ETR') {
    return false;
  }
  if (hasSalesOrderOrMoOrigin(po.origin)) {
    return false;
  }
  const dateOrder = po.date_order || '';
  if (dateOrder < START_DATE_FILTER) {
    return false;
  }
  return true;
}

/**
 * Synchronizes standalone ETR Purchase Orders from Company 1 to Company 3 (URBAN VIBE 2).
 * - Serializes concurrent sync calls per sourcePoId so rapid webhooks never create duplicate drafts.
 * - Creates identical mirror PO in Company 3 (preserving note/section lines cleanly).
 * - When approved/confirmed in Company 1: confirms mirror PO in Company 3, validates receipt,
 *   generates Vendor Bill (never creating duplicate KES 0 drafts when already invoiced),
 *   sets dates, posts it, and registers outbound payment via Journal 25 (Bank).
 */
export async function syncStandaloneEtrPoToCompany3(
  client: OdooClient,
  sourcePoId: number,
): Promise<StandalonePoMirrorSyncResult> {
  const existingInFlight = inFlightPoSyncs.get(sourcePoId);
  if (existingInFlight) {
    return existingInFlight;
  }

  const runPromise = syncStandaloneEtrPoToCompany3Internal(client, sourcePoId).finally(() => {
    if (inFlightPoSyncs.get(sourcePoId) === runPromise) {
      inFlightPoSyncs.delete(sourcePoId);
    }
  });
  inFlightPoSyncs.set(sourcePoId, runPromise);
  return runPromise;
}

async function syncStandaloneEtrPoToCompany3Internal(
  client: OdooClient,
  sourcePoId: number,
): Promise<StandalonePoMirrorSyncResult> {
  const [sourcePo] = await client.searchReadRecords<SourcePoRecord>('purchase.order', {
    domain: [['id', '=', sourcePoId]],
    fields: [
      'id',
      'name',
      'partner_id',
      'company_id',
      'date_order',
      'date_approve',
      'origin',
      'state',
      'amount_total',
      'order_line',
      PO_TAX_OPTION_FIELD,
    ],
    limit: 1,
  });

  if (!sourcePo) {
    return {
      sourcePoId,
      sourcePoName: `PO#${sourcePoId}`,
      sourcePoState: 'unknown',
      action: 'skipped',
      message: `Purchase order ${sourcePoId} not found in Odoo.`,
    };
  }

  if (!isEligibleStandaloneEtrPo(sourcePo)) {
    return {
      sourcePoId,
      sourcePoName: sourcePo.name,
      sourcePoState: sourcePo.state,
      action: 'skipped',
      message: `PO ${sourcePo.name} is not an eligible standalone ETR PO in Company 1 (origin=${sourcePo.origin}, tax_option=${sourcePo[PO_TAX_OPTION_FIELD]}).`,
    };
  }

  // Check if mirror PO already exists in Company 3 (always in Company 3 context, ignoring cancelled mirrors)
  const existingMirrors = await client.searchReadRecords<{
    id: number;
    name: string;
    state: string;
    partner_id?: [number, string];
    company_id: [number, string];
    origin: string;
    invoice_status?: string | null;
    invoice_ids: number[];
    picking_ids: number[];
  }>('purchase.order', {
    domain: [
      ['company_id', '=', URBAN_VIBE_2_COMPANY_ID],
      ['origin', '=', sourcePo.name],
      ['state', '!=', 'cancel'],
    ],
    fields: ['id', 'name', 'state', 'partner_id', 'company_id', 'origin', 'invoice_status', 'invoice_ids', 'picking_ids'],
    limit: 20,
    order: 'id asc',
    context: COMPANY_3_CONTEXT,
  });

  let targetPo = selectPreferredMirrorPo(existingMirrors);
  let amendedLinesSummary: string[] = [];

  // 1. Create target PO in Company 3 if it does not exist, otherwise sync any line amendments in place
  if (!targetPo) {
    const lines = await client.searchReadRecords<SourcePoLineRecord>('purchase.order.line', {
      domain: [['order_id', '=', sourcePo.id]],
      fields: ['display_type', 'product_id', 'name', 'product_qty', 'product_uom_id', 'price_unit', 'tax_ids', 'date_planned'],
      order: 'id asc',
    });

    const createOrderLines = buildMirrorOrderLineCommands(lines, sourcePo.date_order);

    const newTargetPoId = await client.createRecord(
      'purchase.order',
      {
        partner_id: sourcePo.partner_id[0],
        company_id: URBAN_VIBE_2_COMPANY_ID,
        origin: sourcePo.name,
        date_order: sourcePo.date_order,
        [PO_TAX_OPTION_FIELD]: 'ETR',
        order_line: createOrderLines,
      },
      COMPANY_3_CONTEXT,
    );

    await client.postModelChatterMessage(
      'purchase.order',
      newTargetPoId,
      `🔗 <b>Cross-Company Mirror:</b> Created in URBAN VIBE 2 to match standalone ETR PO <b>${sourcePo.name}</b> from Company 1.`,
    );

    const [freshTarget] = await client.searchReadRecords<{
      id: number;
      name: string;
      state: string;
      partner_id?: [number, string];
      company_id: [number, string];
      origin: string;
      invoice_status?: string | null;
      invoice_ids: number[];
      picking_ids: number[];
    }>('purchase.order', {
      domain: [['id', '=', newTargetPoId]],
      fields: ['id', 'name', 'state', 'partner_id', 'company_id', 'origin', 'invoice_status', 'invoice_ids', 'picking_ids'],
      limit: 1,
      context: COMPANY_3_CONTEXT,
    });
    targetPo = freshTarget;
  } else {
    const amendment = await syncMirrorPoLinesInPlace(client, sourcePo, targetPo);
    amendedLinesSummary = amendment.summaryLines;
  }

  // 2. If source PO is still draft or to approve, target PO stays in draft
  const isSourceApproved = ['purchase', 'done'].includes(sourcePo.state);
  if (!isSourceApproved) {
    await upsertCrossCompanyPoLog({
      source_po_id: sourcePo.id,
      source_po_name: sourcePo.name,
      source_company_id: URBAN_VIBE_1_COMPANY_ID,
      target_company_id: URBAN_VIBE_2_COMPANY_ID,
      target_po_id: targetPo.id,
      target_po_name: targetPo.name,
      partner_id: sourcePo.partner_id ? sourcePo.partner_id[0] : null,
      partner_name: sourcePo.partner_id ? sourcePo.partner_id[1] : null,
      tax_option: 'ETR',
      amount_total: sourcePo.amount_total,
      source_state: sourcePo.state,
      target_state: targetPo.state,
      origin: sourcePo.name,
      action: 'created_draft',
      message: `Mirror PO ${targetPo.name} created/kept in draft in Company 3 awaiting source PO approval.`,
      moved_at: sourcePo.date_order || undefined,
    }).catch(() => null);

    return {
      sourcePoId: sourcePo.id,
      sourcePoName: sourcePo.name,
      sourcePoState: sourcePo.state,
      targetPoId: targetPo.id,
      targetPoName: targetPo.name,
      action: 'created_draft',
      message: `Mirror PO ${targetPo.name} created/kept in draft in Company 3 awaiting source PO approval.`,
    };
  }

  // 3. Confirm target PO if not yet confirmed
  if (targetPo.state === 'draft' || targetPo.state === 'sent') {
    // Repair any legacy draft lines mirrored without display_type='line_note'
    // (where product_id=false would otherwise cause button_confirm to fail).
    const draftLines = await client.searchReadRecords<{
      id: number;
      display_type?: string | false | null;
      product_id?: [number, string] | false | null;
      name?: string | false | null;
    }>('purchase.order.line', {
      domain: [['order_id', '=', targetPo.id]],
      fields: ['id', 'display_type', 'product_id', 'name'],
      context: COMPANY_3_CONTEXT,
    }).catch(() => []);

    for (const dl of draftLines) {
      if (!dl.display_type && (!Array.isArray(dl.product_id) || !dl.product_id[0])) {
        await client.writeRecord('purchase.order.line', [dl.id], {
          display_type: 'line_note',
          name: dl.name || 'Note',
        }).catch(() => undefined);
      }
    }

    await client.callRecordMethod('purchase.order', 'button_confirm', [targetPo.id], {
      context: COMPANY_3_CONTEXT,
    });
    if (sourcePo.date_approve) {
      await client.writeRecord(
        'purchase.order',
        [targetPo.id],
        { date_approve: sourcePo.date_approve },
      );
    }
  }

  // 4. Validate any incoming stock receipts for target PO so products can be billed
  const [refreshedTargetPo] = await client.searchReadRecords<{
    id: number;
    name: string;
    state: string;
    invoice_status?: string | null;
    picking_ids: number[];
    invoice_ids: number[];
  }>('purchase.order', {
    domain: [['id', '=', targetPo.id]],
    fields: ['id', 'name', 'state', 'invoice_status', 'picking_ids', 'invoice_ids'],
    limit: 1,
    context: COMPANY_3_CONTEXT,
  });

  if (refreshedTargetPo?.picking_ids?.length) {
    const pickings = await client.searchReadRecords<{
      id: number;
      name: string;
      state: string;
      move_ids: number[];
    }>('stock.picking', {
      domain: [
        ['id', 'in', refreshedTargetPo.picking_ids],
        ['state', 'not in', ['done', 'cancel']],
      ],
      fields: ['id', 'name', 'state', 'move_ids'],
      context: COMPANY_3_CONTEXT,
    });

    for (const picking of pickings) {
      if (picking.move_ids.length > 0) {
        const moves = await client.searchReadRecords<{
          id: number;
          product_uom_qty: number;
          quantity: number;
        }>('stock.move', {
          domain: [['id', 'in', picking.move_ids]],
          fields: ['id', 'product_uom_qty', 'quantity'],
          context: COMPANY_3_CONTEXT,
        });
        for (const m of moves) {
          await client.writeRecord(
            'stock.move',
            [m.id],
            { quantity: m.product_uom_qty },
          );
        }
      }
      await client.callRecordMethod('stock.picking', 'button_validate', [picking.id], {
        context: COMPANY_3_CONTEXT,
      });
    }
  }

  // 5. Create Vendor Bill in Company 3 only if none exists and PO is not already invoiced
  let validBills = refreshedTargetPo?.invoice_ids?.length
    ? await client.searchReadRecords<{
      id: number;
      name: string;
      state: string;
      payment_state: string;
      amount_total: number;
      invoice_date: string | false;
    }>('account.move', {
      domain: [
        ['id', 'in', refreshedTargetPo.invoice_ids],
        ['move_type', '=', 'in_invoice'],
        ['state', '!=', 'cancel'],
        ['amount_total', '>', 0],
      ],
      fields: ['id', 'name', 'state', 'payment_state', 'amount_total', 'invoice_date'],
      context: COMPANY_3_CONTEXT,
    })
    : [];

  if (validBills.length === 0 && refreshedTargetPo?.invoice_status !== 'invoiced') {
    await client.callRecordMethod('purchase.order', 'action_create_invoice', [targetPo.id], {
      context: COMPANY_3_CONTEXT,
    });

    const [afterBillTarget] = await client.searchReadRecords<{
      invoice_ids: number[];
    }>('purchase.order', {
      domain: [['id', '=', targetPo.id]],
      fields: ['invoice_ids'],
      limit: 1,
      context: COMPANY_3_CONTEXT,
    });

    validBills = afterBillTarget?.invoice_ids?.length
      ? await client.searchReadRecords<{
        id: number;
        name: string;
        state: string;
        payment_state: string;
        amount_total: number;
        invoice_date: string | false;
      }>('account.move', {
        domain: [
          ['id', 'in', afterBillTarget.invoice_ids],
          ['move_type', '=', 'in_invoice'],
          ['state', '!=', 'cancel'],
          ['amount_total', '>', 0],
        ],
        fields: ['id', 'name', 'state', 'payment_state', 'amount_total', 'invoice_date'],
        context: COMPANY_3_CONTEXT,
      })
      : [];
  }

  // Determine effective bill date from source approval / order date
  const billDate = sourcePo.date_approve
    ? sourcePo.date_approve.split(' ')[0]
    : sourcePo.date_order
      ? sourcePo.date_order.split(' ')[0]
      : false;

  let paidBillCount = 0;
  let lastBillId: number | undefined;
  let lastBillName: string | undefined;
  let lastPaymentId: number | undefined;
  let lastPaymentName: string | undefined;

  // 6. Post bills and register payment with Journal 25 (Bank)
  for (const bill of validBills) {
    lastBillId = bill.id;
    lastBillName = bill.name || `Bill#${bill.id}`;

    // Set dates and post if in draft
    if (bill.state === 'draft') {
      if (billDate) {
        await client.writeRecord(
          'account.move',
          [bill.id],
          { invoice_date: billDate, date: billDate },
        );
      }
      await client.callRecordMethod('account.move', 'action_post', [bill.id], {
        context: COMPANY_3_CONTEXT,
      });
    }

    // Register payment if posted and not yet paid
    const [freshBill] = await client.searchReadRecords<{
      id: number;
      name: string;
      state: string;
      payment_state: string;
      amount_total: number;
    }>('account.move', {
      domain: [['id', '=', bill.id]],
      fields: ['id', 'name', 'state', 'payment_state', 'amount_total'],
      limit: 1,
      context: COMPANY_3_CONTEXT,
    });

    lastBillName = freshBill?.name || lastBillName;

    if (freshBill && freshBill.state === 'posted' && ['not_paid', 'partial'].includes(freshBill.payment_state)) {
      const regContext = {
        active_model: 'account.move',
        active_ids: [freshBill.id],
        allowed_company_ids: [URBAN_VIBE_2_COMPANY_ID],
      };

      const wizardVals: Record<string, unknown> = {
        journal_id: COMPANY_3_BANK_JOURNAL_ID,
        payment_method_line_id: 25, // Manual Outbound Payment for Journal 25
        x_paid_by: true,
      };
      if (billDate) {
        wizardVals.payment_date = billDate;
      }

      const wizardId = await client.createRecord('account.payment.register', wizardVals, regContext);
      if (wizardId) {
        await client.callRecordMethod('account.payment.register', 'action_create_payments', [wizardId], {
          context: regContext,
        });

        // Find created payment
        const payments = await client.searchReadRecords<{ id: number; name: string }>('account.payment', {
          domain: [
            ['company_id', '=', URBAN_VIBE_2_COMPANY_ID],
            ['journal_id', '=', COMPANY_3_BANK_JOURNAL_ID],
          ],
          fields: ['id', 'name'],
          limit: 1,
          order: 'id desc',
          context: COMPANY_3_CONTEXT,
        });

        if (payments[0]) {
          lastPaymentId = payments[0].id;
          lastPaymentName = payments[0].name;
        }

        await client.postModelChatterMessage(
          'account.move',
          freshBill.id,
          `💳 <b>Payment Registered:</b> Paid via Bank Journal (ABC Bank/Journal 25) on date ${billDate || 'current'} for bill ${freshBill.name}.`,
        );

        paidBillCount++;
      }
    } else if (freshBill && ['paid', 'in_payment'].includes(freshBill.payment_state)) {
      paidBillCount++;
    }
  }

  const resultAction = paidBillCount > 0 ? 'approved_and_paid' : 'already_up_to_date';
  const amendmentSuffix = amendedLinesSummary.length > 0
    ? ` Amended lines: ${amendedLinesSummary.join('; ')}.`
    : '';
  const message = `PO ${sourcePo.name} successfully mirrored to Company 3 (${targetPo.name}). Bill: ${lastBillName || 'none'}, Paid: ${paidBillCount > 0}.${amendmentSuffix}`;

  // Prevent duplicate chatter notes on the source PO
  const sourceChatterMessages = await client.searchReadRecords<{ id: number; body: string }>('mail.message', {
    domain: [
      ['model', '=', 'purchase.order'],
      ['res_id', '=', sourcePo.id],
    ],
    fields: ['id', 'body'],
    limit: 15,
    order: 'id desc',
  }).catch(() => []);

  const alreadyLoggedOnSource = sourceChatterMessages.some((m) =>
    m.body && (m.body.includes('Cross-Company Transfer') || m.body.includes('URBAN VIBE 2') || (targetPo?.name && m.body.includes(targetPo.name)))
  );

  if (!alreadyLoggedOnSource && targetPo) {
    await client.postModelChatterMessage(
      'purchase.order',
      sourcePo.id,
      `🏢 <b>Cross-Company Transfer / Mirror:</b> This Purchase Order (Tax Option: <b>ETR</b>) has been mirrored to <b>URBAN VIBE 2 (Company 3)</b> as <b>${targetPo.name}</b>.` +
      (paidBillCount > 0 ? `<br>• Bill: <b>${lastBillName || 'Created'}</b> | Payment: <b>${lastPaymentName || 'Paid via Bank Journal 25'}</b>.` : ''),
    ).catch(() => null);
  }

  // Persist log of PO moved to Company 3
  await upsertCrossCompanyPoLog({
    source_po_id: sourcePo.id,
    source_po_name: sourcePo.name,
    source_company_id: URBAN_VIBE_1_COMPANY_ID,
    target_company_id: URBAN_VIBE_2_COMPANY_ID,
    target_po_id: targetPo?.id,
    target_po_name: targetPo?.name,
    partner_id: sourcePo.partner_id ? sourcePo.partner_id[0] : null,
    partner_name: sourcePo.partner_id ? sourcePo.partner_id[1] : null,
    tax_option: 'ETR',
    amount_total: sourcePo.amount_total,
    source_state: sourcePo.state,
    target_state: targetPo?.state,
    origin: sourcePo.name,
    bill_id: lastBillId,
    bill_name: lastBillName,
    payment_id: lastPaymentId,
    payment_name: lastPaymentName,
    action: resultAction,
    message,
    moved_at: sourcePo.date_order || undefined,
  }).catch((err) => {
    console.warn('[CrossCompanySync] Error saving cross-company PO log:', err);
  });

  await logEvent('info', 'Standalone ETR PO mirrored to URBAN VIBE 2', {
    sourcePo: sourcePo.name,
    targetPo: targetPo.name,
    amountTotal: sourcePo.amount_total,
    billName: lastBillName,
    paymentName: lastPaymentName,
  });

  return {
    sourcePoId: sourcePo.id,
    sourcePoName: sourcePo.name,
    sourcePoState: sourcePo.state,
    targetPoId: targetPo.id,
    targetPoName: targetPo.name,
    billId: lastBillId,
    billName: lastBillName,
    paymentId: lastPaymentId,
    paymentName: lastPaymentName,
    action: resultAction,
    message,
  };
}

/**
 * Sweeps all standalone ETR POs in Company 1 from November 1st, 2026 onwards and mirrors them.
 */
export async function syncAllPendingStandaloneEtrPos(
  client: OdooClient,
): Promise<CrossCompanySyncReport> {
  const eligiblePos = await client.searchReadRecords<SourcePoRecord>('purchase.order', {
    domain: [
      ['company_id', '=', URBAN_VIBE_1_COMPANY_ID],
      ['date_order', '>=', START_DATE_FILTER],
      [PO_TAX_OPTION_FIELD, '=', 'ETR'],
    ],
    fields: [
      'id',
      'name',
      'partner_id',
      'company_id',
      'date_order',
      'date_approve',
      'origin',
      'state',
      'amount_total',
      'order_line',
      PO_TAX_OPTION_FIELD,
    ],
    order: 'date_order asc',
  });

  const standalonePos = eligiblePos.filter(isEligibleStandaloneEtrPo);
  const results: StandalonePoMirrorSyncResult[] = [];

  for (const po of standalonePos) {
    try {
      const res = await syncStandaloneEtrPoToCompany3(client, po.id);
      results.push(res);
    } catch (err) {
      results.push({
        sourcePoId: po.id,
        sourcePoName: po.name,
        sourcePoState: po.state,
        action: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Also sweep Company 3 to discover and log any already moved ETR POs
  await discoverAndLogMovedCompany3EtrPos(client).catch((err) => {
    console.warn('[CrossCompanySync] Error discovering Company 3 ETR POs:', err);
  });

  return {
    timestamp: new Date().toISOString(),
    processedCount: results.length,
    results,
  };
}

/**
 * Scans Odoo Company 3 to discover Purchase Orders that were legitimately mirrored from
 * standalone Company 1 ETR Purchase Orders (origin = Company 1 PO name, e.g. P01471).
 * Native Company 3 POs generated from Company 3 Sales Orders / MOs (Path 1) are NOT logged here.
 */
export async function discoverAndLogMovedCompany3EtrPos(
  client: OdooClient,
): Promise<{ loggedCount: number; entries: Array<{ sourcePoName: string; targetPoName: string; taxOption: string }> }> {
  // Remove any previously mislogged native Company 3 SO/MO rows (e.g. source_state='unknown')
  await purgeInvalidCrossCompanyPoLogs(URBAN_VIBE_2_COMPANY_ID).catch(() => undefined);

  const company3Pos = await client.searchReadRecords<MirrorPoCandidate>('purchase.order', {
    domain: [
      ['company_id', '=', URBAN_VIBE_2_COMPANY_ID],
      ['origin', 'ilike', 'P'],
      ['state', '!=', 'cancel'],
    ],
    fields: [
      'id',
      'name',
      'partner_id',
      'company_id',
      'date_order',
      'origin',
      'state',
      'amount_total',
      'invoice_ids',
      PO_TAX_OPTION_FIELD,
    ],
    order: 'date_order desc',
    limit: 300,
    context: COMPANY_3_CONTEXT,
  }).catch(() => []);

  // Group Company 3 mirrors by exact Company 1 PO origin (e.g. "P01471") so
  // native Company 3 SO/MO origins ("S03105, VA/WH/MO/00606") are ignored and
  // duplicate mirror drafts never overwrite a confirmed/billed mirror in logs.
  const mirrorsBySourceName = new Map<string, MirrorPoCandidate[]>();
  for (const c3Po of company3Pos) {
    const origin = String(c3Po.origin || '').trim();
    if (!/^P\d+$/i.test(origin)) continue;
    const key = origin.toUpperCase();
    const list = mirrorsBySourceName.get(key) || [];
    list.push(c3Po);
    mirrorsBySourceName.set(key, list);
  }

  const sourceNames = [...mirrorsBySourceName.keys()];
  if (sourceNames.length === 0) {
    return { loggedCount: 0, entries: [] };
  }

  const sourcePos = await client.searchReadRecords<SourcePoRecord>('purchase.order', {
    domain: [
      ['company_id', '=', URBAN_VIBE_1_COMPANY_ID],
      ['name', 'in', sourceNames],
    ],
    fields: [
      'id',
      'name',
      'partner_id',
      'company_id',
      'date_order',
      'date_approve',
      'origin',
      'state',
      'amount_total',
      'order_line',
      PO_TAX_OPTION_FIELD,
    ],
    limit: sourceNames.length + 10,
  }).catch(() => []);

  const sourcePoByName = new Map(sourcePos.map((po) => [po.name.toUpperCase(), po]));
  const entries: Array<{ sourcePoName: string; targetPoName: string; taxOption: string }> = [];

  for (const [sourceKey, mirrors] of mirrorsBySourceName.entries()) {
    const sourcePo = sourcePoByName.get(sourceKey);
    // Strict Company 1 -> Company 3 standalone ETR guard:
    // Must exist in Company 1, have explicit Tax Option = ETR, and NOT be linked to an SO/MO.
    if (!sourcePo) continue;
    const sourceTaxOption = String(sourcePo[PO_TAX_OPTION_FIELD] || '').trim().toUpperCase();
    if (sourceTaxOption !== 'ETR' || hasSalesOrderOrMoOrigin(sourcePo.origin)) {
      continue;
    }

    const c3Po = selectPreferredMirrorPo(mirrors);
    if (!c3Po) continue;

    // Check valid non-cancelled bills in Company 3 if any
    let billName: string | undefined;
    let billId: number | undefined;
    if (c3Po.invoice_ids && c3Po.invoice_ids.length > 0) {
      const bills = await client.searchReadRecords<{ id: number; name: string }>('account.move', {
        domain: [
          ['id', 'in', c3Po.invoice_ids],
          ['move_type', '=', 'in_invoice'],
          ['state', '!=', 'cancel'],
          ['amount_total', '>', 0],
        ],
        fields: ['id', 'name'],
        limit: 1,
        context: COMPANY_3_CONTEXT,
      }).catch(() => []);
      if (bills[0]) {
        billId = bills[0].id;
        billName = bills[0].name;
      }
    }

    await upsertCrossCompanyPoLog({
      source_po_id: sourcePo.id,
      source_po_name: sourcePo.name,
      source_company_id: URBAN_VIBE_1_COMPANY_ID,
      target_company_id: URBAN_VIBE_2_COMPANY_ID,
      target_po_id: c3Po.id,
      target_po_name: c3Po.name,
      partner_id: c3Po.partner_id ? c3Po.partner_id[0] : (sourcePo.partner_id ? sourcePo.partner_id[0] : null),
      partner_name: c3Po.partner_id ? c3Po.partner_id[1] : (sourcePo.partner_id ? sourcePo.partner_id[1] : null),
      tax_option: 'ETR',
      amount_total: c3Po.amount_total ?? sourcePo.amount_total,
      source_state: sourcePo.state,
      target_state: c3Po.state,
      origin: sourcePo.name,
      bill_id: billId,
      bill_name: billName,
      action: c3Po.state === 'purchase' || c3Po.state === 'done' ? 'approved_and_paid' : 'created_draft',
      message: `Discovered and logged ETR PO moved to Company 3 (${c3Po.name}) from ${sourcePo.name}.`,
      moved_at: sourcePo.date_order || c3Po.date_order || undefined,
    }).catch(() => null);

    // Also check and ensure log note on source PO in Company 1
    const sourceMessages = await client.searchReadRecords<{ id: number; body: string }>('mail.message', {
      domain: [
        ['model', '=', 'purchase.order'],
        ['res_id', '=', sourcePo.id],
      ],
      fields: ['id', 'body'],
      limit: 15,
      order: 'id desc',
    }).catch(() => []);

    const alreadyHasNote = sourceMessages.some((m) =>
      m.body && (m.body.includes('Cross-Company') || m.body.includes('URBAN VIBE 2') || m.body.includes(c3Po.name))
    );

    if (!alreadyHasNote) {
      await client.postModelChatterMessage(
        'purchase.order',
        sourcePo.id,
        `🏢 <b>Cross-Company Transfer / Mirror:</b> This Purchase Order (Tax Option: <b>ETR</b>) has been mirrored to <b>URBAN VIBE 2 (Company 3)</b> as <b>${c3Po.name}</b>.` +
        (billName ? `<br>• Vendor Bill: <b>${billName}</b>` : ''),
      ).catch(() => null);
    }

    entries.push({ sourcePoName: sourcePo.name, targetPoName: c3Po.name, taxOption: 'ETR' });
  }

  return { loggedCount: entries.length, entries };
}
