import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMirrorLineAmendments,
  discoverAndLogMovedCompany3EtrPos,
  isEligibleStandaloneEtrPo,
  selectPreferredMirrorPo,
  syncStandaloneEtrPoToCompany3,
} from './crossCompanySyncService.js';
import {
  upsertCrossCompanyPoLog,
  getCrossCompanyPoLogs,
  getCrossCompanyPoLogsCount,
  getCrossCompanyPoLogBySourcePoId,
} from '../models/repositories.js';

test('isEligibleStandaloneEtrPo correctly filters standalone ETR POs', () => {
  // Case 1: Eligible standalone ETR PO in Company 1 from Nov 1st onwards
  const eligiblePo = {
    id: 100,
    name: 'P01409',
    partner_id: [524, 'TINT INTERIORS'] as [number, string],
    company_id: [1, 'URBAN VIBE INTERIOR DESIGN COMPANY LTD'] as [number, string],
    date_order: '2026-11-12 14:45:50',
    date_approve: '2026-11-14 06:01:31',
    origin: false as const,
    state: 'purchase',
    amount_total: 26000,
    order_line: [1],
    x_studio_selection_field_68_1k74mkea1: 'ETR',
  };
  assert.equal(isEligibleStandaloneEtrPo(eligiblePo), true);

  // Case 2: Not eligible because Tax Option is NO ETR
  const noEtrPo = {
    ...eligiblePo,
    x_studio_selection_field_68_1k74mkea1: 'NO ETR',
  };
  assert.equal(isEligibleStandaloneEtrPo(noEtrPo), false);

  // Case 3: Not eligible because it is linked to a Sales Order (not standalone)
  const soLinkedPo = {
    ...eligiblePo,
    origin: 'S03885',
  };
  assert.equal(isEligibleStandaloneEtrPo(soLinkedPo), false);

  // Case 4: Not eligible because date is before November 1st, 2026
  const oldPo = {
    ...eligiblePo,
    date_order: '2026-10-25 10:00:00',
  };
  assert.equal(isEligibleStandaloneEtrPo(oldPo), false);

  // Case 5: Not eligible because it is in Company 3 or Company 2
  const otherCompanyPo = {
    ...eligiblePo,
    company_id: [3, 'URBAN VIBE 2'] as [number, string],
  };
  assert.equal(isEligibleStandaloneEtrPo(otherCompanyPo), false);

  // Case 6: Not eligible because it originated from a Manufacturing Order (SO-backed)
  assert.equal(isEligibleStandaloneEtrPo({ ...eligiblePo, origin: 'VA/WH/MO/00601' }), false);
  assert.equal(isEligibleStandaloneEtrPo({ ...eligiblePo, origin: 'S03105, VA/WH/MO/00606' }), false);
  assert.equal(isEligibleStandaloneEtrPo({ ...eligiblePo, origin: 'WH/MO/00123' }), false);
});

test('selectPreferredMirrorPo prefers confirmed and billed mirrors over stray drafts', () => {
  const preferred = selectPreferredMirrorPo([
    { id: 1472, name: 'P01473', state: 'draft', invoice_ids: [] },
    { id: 1486, name: 'P01487', state: 'purchase', invoice_ids: [6233] },
    { id: 1473, name: 'P01474', state: 'draft', invoice_ids: [] },
  ]);
  assert.equal(preferred?.name, 'P01487');
});

test('syncStandaloneEtrPoToCompany3 deduplicates concurrent calls, preserves line notes, and skips duplicate KES 0 bills', async () => {
  let createdPoCount = 0;
  let createdPoVals: any = null;
  let createInvoiceCalls = 0;

  const mockClient: any = {
    searchReadRecords: async (model: string, options: any) => {
      const domainStr = JSON.stringify(options?.domain || []);
      if (model === 'purchase.order' && domainStr.includes('["id","=",9001]')) {
        return [{
          id: 9001,
          name: 'P09001',
          partner_id: [44, 'TIP TOP'],
          company_id: [1, 'URBAN VIBE INTERIOR DESIGN COMPANY LTD'],
          date_order: '2026-11-24 09:00:00',
          date_approve: false,
          origin: false,
          state: 'to approve',
          amount_total: 3250,
          order_line: [1, 2],
          x_studio_selection_field_68_1k74mkea1: 'ETR',
        }];
      }
      if (model === 'purchase.order' && domainStr.includes('["origin","=","P09001"]')) {
        return createdPoCount > 0
          ? [{ id: 9501, name: 'P09501', state: 'draft', company_id: [3, 'URBAN VIBE 2'], origin: 'P09001', invoice_ids: [], picking_ids: [] }]
          : [];
      }
      if (model === 'purchase.order.line') {
        return [
          {
            id: 1,
            display_type: false,
            product_id: [2633, 'Royal teak particle 16mm'],
            name: 'Royal teak particle 16mm',
            product_qty: 1,
            product_uom_id: [1, 'Units'],
            price_unit: 3250,
            date_planned: '2026-11-24 09:00:00',
          },
          {
            id: 2,
            display_type: 'line_note',
            product_id: false,
            name: 'From sales order note',
            product_qty: 0,
            product_uom_id: false,
            price_unit: 0,
            date_planned: false,
          },
        ];
      }
      if (model === 'purchase.order' && domainStr.includes('["id","=",9501]')) {
        return [{ id: 9501, name: 'P09501', state: 'draft', company_id: [3, 'URBAN VIBE 2'], origin: 'P09001', invoice_ids: [], picking_ids: [] }];
      }
      return [];
    },
    createRecord: async (model: string, vals: Record<string, any>) => {
      if (model === 'purchase.order') {
        await new Promise((r) => setTimeout(r, 25));
        createdPoCount += 1;
        createdPoVals = vals;
        return 9501;
      }
      return 1;
    },
    postModelChatterMessage: async () => 1,
    callRecordMethod: async (_model: string, method: string) => {
      if (method === 'action_create_invoice') createInvoiceCalls += 1;
      return true;
    },
    writeRecord: async () => true,
  };

  // Two concurrent calls for the same PO must create only ONE Company 3 draft
  const [r1, r2] = await Promise.all([
    syncStandaloneEtrPoToCompany3(mockClient, 9001),
    syncStandaloneEtrPoToCompany3(mockClient, 9001),
  ]);
  assert.equal(createdPoCount, 1);
  assert.equal(r1.targetPoName, 'P09501');
  assert.equal(r2.targetPoName, 'P09501');
  assert.equal(createdPoVals?.order_line?.length, 2);
  assert.deepEqual(createdPoVals?.order_line?.[1], [0, 0, { display_type: 'line_note', name: 'From sales order note' }]);

  // When a mirror PO is already invoiced, action_create_invoice must NOT be called
  const invoicedClient: any = {
    searchReadRecords: async (model: string, options: any) => {
      const domainStr = JSON.stringify(options?.domain || []);
      if (model === 'purchase.order' && domainStr.includes('["id","=",9002]')) {
        return [{
          id: 9002,
          name: 'P09002',
          partner_id: [44, 'TIP TOP'],
          company_id: [1, 'URBAN VIBE INTERIOR DESIGN COMPANY LTD'],
          date_order: '2026-11-24 09:00:00',
          date_approve: '2026-11-24 10:00:00',
          origin: false,
          state: 'purchase',
          amount_total: 3450,
          order_line: [1],
          x_studio_selection_field_68_1k74mkea1: 'ETR',
        }];
      }
      if (model === 'purchase.order' && (domainStr.includes('["origin","=","P09002"]') || domainStr.includes('["id","=",9502]'))) {
        return [{
          id: 9502,
          name: 'P09502',
          state: 'purchase',
          company_id: [3, 'URBAN VIBE 2'],
          origin: 'P09002',
          invoice_status: 'invoiced',
          invoice_ids: [7001],
          picking_ids: [],
        }];
      }
      if (model === 'account.move') {
        return [{ id: 7001, name: 'BILL/2026/11/0099', state: 'posted', payment_state: 'paid', amount_total: 3450, invoice_date: '2026-11-24' }];
      }
      return [];
    },
    callRecordMethod: async (_model: string, method: string) => {
      if (method === 'action_create_invoice') createInvoiceCalls += 1;
      return true;
    },
    postModelChatterMessage: async () => 1,
    writeRecord: async () => true,
  };

  await syncStandaloneEtrPoToCompany3(invoicedClient, 9002);
  assert.equal(createInvoiceCalls, 0);
});

test('discoverAndLogMovedCompany3EtrPos ignores Path 1 Company 3 SO/MO POs and purges unknown rows', async () => {
  // Seed a bogus Path 1 row like P01488
  await upsertCrossCompanyPoLog({
    source_po_id: 1487,
    source_po_name: 'S03105, VA/WH/MO/00606',
    source_company_id: 1,
    target_company_id: 3,
    target_po_id: 1487,
    target_po_name: 'P01488',
    tax_option: 'ETR',
    source_state: 'unknown',
    target_state: 'draft',
    origin: 'S03105, VA/WH/MO/00606',
    action: 'created_draft',
    message: 'Bogus row',
  });

  const client: any = {
    searchReadRecords: async (model: string, options: any) => {
      const domainStr = JSON.stringify(options?.domain || []);
      if (model === 'purchase.order' && domainStr.includes('["company_id","=",3]')) {
        return [
          // Native Path 1 Company 3 SO/MO POs (must be ignored!)
          { id: 1487, name: 'P01488', origin: 'S03105, VA/WH/MO/00606', state: 'draft', amount_total: 6000, x_studio_selection_field_68_1k74mkea1: false },
          { id: 1469, name: 'P01470', origin: 'VA/WH/MO/00601', state: 'draft', amount_total: 992, x_studio_selection_field_68_1k74mkea1: false },
          // Genuine Path 2 Company 1 -> Company 3 mirror (with a duplicate draft)
          { id: 1472, name: 'P01473', origin: 'P01471', state: 'draft', amount_total: 1920, invoice_ids: [], x_studio_selection_field_68_1k74mkea1: 'ETR' },
          { id: 1486, name: 'P01487', origin: 'P01471', state: 'purchase', amount_total: 1920, invoice_ids: [6233], x_studio_selection_field_68_1k74mkea1: 'ETR' },
        ];
      }
      if (model === 'purchase.order' && domainStr.includes('["company_id","=",1]')) {
        return [
          { id: 1470, name: 'P01471', company_id: [1, 'URBAN VIBE'], state: 'purchase', origin: false, amount_total: 1920, date_order: '2026-11-23 14:34:36', x_studio_selection_field_68_1k74mkea1: 'ETR' },
        ];
      }
      if (model === 'account.move') {
        return [{ id: 6233, name: 'BILL/2026/11/0015' }];
      }
      return [];
    },
    postModelChatterMessage: async () => 1,
  };

  const result = await discoverAndLogMovedCompany3EtrPos(client);
  assert.equal(result.loggedCount, 1);
  assert.deepEqual(result.entries, [{ sourcePoName: 'P01471', targetPoName: 'P01487', taxOption: 'ETR' }]);

  const bogusGone = await getCrossCompanyPoLogBySourcePoId(1487);
  assert.equal(bogusGone, null);
});

test('syncStandaloneEtrPoToCompany3 amends confirmed Company 3 mirror PO lines in place without creating a new PO', async () => {
  assert.equal(
    selectPreferredMirrorPo([
      { id: 1, name: 'P01473', state: 'cancel', invoice_ids: [] },
      { id: 2, name: 'P01487', state: 'purchase', invoice_ids: [6233] },
    ])?.name,
    'P01487',
  );

  const writes: Array<{ model: string; ids: number[]; vals: Record<string, unknown> }> = [];
  let createdPoCount = 0;

  const client: any = {
    searchReadRecords: async (model: string, options: any) => {
      const domainStr = JSON.stringify(options?.domain || []);
      if (model === 'purchase.order' && domainStr.includes('["id","=",9010]')) {
        return [{
          id: 9010,
          name: 'P09010',
          partner_id: [44, 'TIP TOP'],
          company_id: [1, 'URBAN VIBE INTERIOR DESIGN COMPANY LTD'],
          date_order: '2026-11-25 09:00:00',
          date_approve: '2026-11-25 10:00:00',
          origin: false,
          state: 'purchase',
          amount_total: 10000,
          order_line: [11, 12],
          x_studio_selection_field_68_1k74mkea1: 'ETR',
        }];
      }
      if (model === 'purchase.order' && (domainStr.includes('["origin","=","P09010"]') || domainStr.includes('["id","=",9510]'))) {
        return [{
          id: 9510,
          name: 'P09510',
          state: 'purchase',
          partner_id: [44, 'TIP TOP'],
          company_id: [3, 'URBAN VIBE 2'],
          origin: 'P09010',
          invoice_status: 'invoiced',
          invoice_ids: [7100],
          picking_ids: [],
        }];
      }
      if (model === 'purchase.order.line' && domainStr.includes('["order_id","=",9010]')) {
        return [
          { id: 11, display_type: false, product_id: [101, 'Ream Paper'], name: 'Ream Paper', product_qty: 6, product_uom_id: [1, 'Units'], price_unit: 500, date_planned: '2026-11-25 09:00:00' },
          { id: 12, display_type: false, product_id: [102, 'Wood Glue'], name: 'Wood Glue', product_qty: 2, product_uom_id: [1, 'Units'], price_unit: 3500, date_planned: '2026-11-25 09:00:00' },
        ];
      }
      if (model === 'purchase.order.line' && domainStr.includes('["order_id","=",9510]')) {
        return [
          { id: 21, display_type: false, product_id: [101, 'Ream Paper'], name: 'Ream Paper', product_qty: 4, product_uom_id: [1, 'Units'], price_unit: 480, date_planned: '2026-11-25 09:00:00' },
          { id: 22, display_type: false, product_id: [103, 'Old Item'], name: 'Old Item', product_qty: 1, product_uom_id: [1, 'Units'], price_unit: 1000, date_planned: '2026-11-25 09:00:00' },
        ];
      }
      if (model === 'account.move') {
        return [{ id: 7100, name: 'BILL/2026/11/0110', state: 'posted', payment_state: 'paid', amount_total: 10000, invoice_date: '2026-11-25' }];
      }
      return [];
    },
    createRecord: async (model: string) => {
      if (model === 'purchase.order') createdPoCount += 1;
      return 9999;
    },
    writeRecord: async (model: string, ids: number[], vals: Record<string, unknown>) => {
      writes.push({ model, ids, vals });
      return true;
    },
    callRecordMethod: async () => true,
    postModelChatterMessage: async () => 1,
  };

  const plan = computeMirrorLineAmendments(
    [
      { id: 11, display_type: false, product_id: [101, 'Ream Paper'], name: 'Ream Paper', product_qty: 6, product_uom_id: [1, 'Units'], price_unit: 500, date_planned: '2026-11-25 09:00:00' },
      { id: 12, display_type: false, product_id: [102, 'Wood Glue'], name: 'Wood Glue', product_qty: 2, product_uom_id: [1, 'Units'], price_unit: 3500, date_planned: '2026-11-25 09:00:00' },
    ],
    [
      { id: 21, display_type: false, product_id: [101, 'Ream Paper'], name: 'Ream Paper', product_qty: 4, product_uom_id: [1, 'Units'], price_unit: 480, date_planned: '2026-11-25 09:00:00' },
      { id: 22, display_type: false, product_id: [103, 'Old Item'], name: 'Old Item', product_qty: 1, product_uom_id: [1, 'Units'], price_unit: 1000, date_planned: '2026-11-25 09:00:00' },
    ],
    '2026-11-25 09:00:00',
  );
  assert.equal(plan.hasChanges, true);
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.removals.length, 1);

  const res = await syncStandaloneEtrPoToCompany3(client, 9010);
  assert.equal(createdPoCount, 0);
  assert.equal(res.targetPoName, 'P09510');
  assert.ok(writes.some((w) => w.model === 'purchase.order.line' && w.ids[0] === 21 && w.vals.product_qty === 6 && w.vals.price_unit === 500));
  assert.ok(writes.some((w) => w.model === 'purchase.order.line' && w.ids[0] === 22 && w.vals.product_qty === 0));
  assert.ok(writes.some((w) => w.model === 'purchase.order' && w.ids[0] === 9510 && Array.isArray(w.vals.order_line)));
});

test('upsertCrossCompanyPoLog and getCrossCompanyPoLogs track POs with Tax Option ETR moved to Company 3', async () => {
  const testSourcePoId = 1432;
  const testSourcePoName = 'P01432';

  // 1. Log creation of mirror in Company 3
  const logId = await upsertCrossCompanyPoLog({
    source_po_id: testSourcePoId,
    source_po_name: testSourcePoName,
    source_company_id: 1,
    target_company_id: 3,
    target_po_id: 5890,
    target_po_name: 'P05890',
    partner_id: 42,
    partner_name: 'TIP TOP',
    tax_option: 'ETR',
    amount_total: 28350.0,
    currency: 'KES',
    source_state: 'purchase',
    target_state: 'purchase',
    origin: testSourcePoName,
    bill_id: 991,
    bill_name: 'BILL/2026/11/0088',
    payment_id: 501,
    payment_name: 'PAY/2026/11/0045',
    action: 'approved_and_paid',
    message: 'PO P01432 successfully mirrored to Company 3 (P05890). Bill: BILL/2026/11/0088, Paid: true.',
    moved_at: '2026-11-16 13:05:00',
  });

  assert.ok(logId, 'Log ID should be returned');

  // 2. Retrieve log by source PO ID
  const foundLog = await getCrossCompanyPoLogBySourcePoId(testSourcePoId);
  assert.ok(foundLog, 'Log should be retrievable by source PO ID');
  assert.equal(foundLog?.source_po_name, 'P01432');
  assert.equal(foundLog?.target_company_id, 3);
  assert.equal(foundLog?.target_po_name, 'P05890');
  assert.equal(foundLog?.partner_name, 'TIP TOP');
  assert.equal(foundLog?.tax_option, 'ETR');
  assert.equal(Number(foundLog?.amount_total), 28350.0);
  assert.equal(foundLog?.bill_name, 'BILL/2026/11/0088');
  assert.equal(foundLog?.payment_name, 'PAY/2026/11/0045');

  // 3. Search logs
  const logs = await getCrossCompanyPoLogs({ search: 'P01432' });
  assert.ok(logs.length >= 1, 'Should find at least 1 log for P01432');
  assert.equal(logs[0].source_po_name, 'P01432');

  // 4. Check total count
  const count = await getCrossCompanyPoLogsCount();
  assert.ok(count >= 1, 'Count should be at least 1');
});
