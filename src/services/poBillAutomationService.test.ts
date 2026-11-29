import assert from 'node:assert/strict';
import test from 'node:test';
import { ParsedVendorInvoiceResult, PurchaseOrderLine, PurchaseOrderSummary } from '../models/types';
import {
  computeItemScore,
  comparePoBillCandidates,
  evaluatePoBillExtractionQuality,
  findCombinedPurchaseOrderMatch,
  findPurchaseOrder,
  findPurchaseOrderCandidatesForScheduler,
  isCompletedPoBillActivityNote,
  isPurchaseOrderApprovalMessage,
  isReliablePoBillCandidate,
  isStandaloneDeliveryNoteDocument,
  selectExistingVendorBillForMatchedPurchaseOrders,
  vendorBillMatchesParsedInvoice,
  vendorNamesMatch,
} from './poBillAutomationService';

const purchaseOrder: PurchaseOrderSummary = {
  id: 695,
  name: 'P00695',
  state: 'purchase',
  amount_total: 1440,
  invoice_status: 'invoiced',
  invoice_ids: [901],
  invoice_count: 1,
};

function parsedInvoice(overrides: Partial<ParsedVendorInvoiceResult> = {}): ParsedVendorInvoiceResult {
  return {
    vendorName: null,
    invoiceDate: '2026-04-30',
    invoiceNumber: null,
    orderNumber: null,
    taxPin: 'P052426994W',
    pinNote: 'ETR',
    untaxedTotal: 1440,
    vatTotal: null,
    grandTotal: 1440,
    itemCount: 0,
    items: [],
    rawText: '',
    logs: [],
    ...overrides,
  };
}

test('recovers an existing PO bill by total even when invoice items were not extracted', () => {
  const bill = {
    id: 901,
    name: 'BILL/2026/00901',
    ref: null,
    state: 'posted',
    invoice_origin: 'P00695',
    amount_total: 1440,
  };

  assert.equal(
    selectExistingVendorBillForMatchedPurchaseOrders([bill], [purchaseOrder], parsedInvoice()),
    bill,
  );
});

test('uses a matching vendor bill total even when the invoice number is unreadable', () => {
  assert.equal(
    vendorBillMatchesParsedInvoice(
      {
        id: 901,
        name: 'BILL/2026/00901',
        ref: null,
        state: 'posted',
        invoice_origin: 'P00695',
        amount_total: 1440,
      },
      parsedInvoice({ invoiceNumber: null, grandTotal: 1440 }),
    ),
    true,
  );
});

test('does not recover a cancelled bill as a successful match', () => {
  const bill = {
    id: 901,
    name: 'BILL/2026/00901',
    ref: null,
    state: 'cancel',
    invoice_origin: 'P00695',
    amount_total: 1440,
  };

  assert.equal(
    selectExistingVendorBillForMatchedPurchaseOrders([bill], [purchaseOrder], parsedInvoice()),
    null,
  );
});

test('recovers the single Odoo-linked bill when the invoice number and total are unreadable', () => {
  const bill = {
    id: 901,
    name: 'BILL/2026/00901',
    ref: null,
    state: 'posted',
    invoice_origin: 'P00695',
    amount_total: null,
  };

  assert.equal(
    selectExistingVendorBillForMatchedPurchaseOrders(
      [bill],
      [purchaseOrder],
      parsedInvoice({ invoiceNumber: null, grandTotal: null }),
    ),
    bill,
  );
});

test('recognizes a completed PO activity note as a prior bill signature', () => {
  const note = [
    'Invoice PDF: P-- RECEIPT SARADHY ENTER_2026-05-12_085209349.pdf',
    'Vendor bill: 2698',
    'No follow-up pending.',
  ].join('\n');

  assert.equal(
    isCompletedPoBillActivityNote(note, 'P-- RECEIPT SARADHY ENTER_2026-05-12_085209349.pdf'),
    true,
  );
  assert.equal(
    isCompletedPoBillActivityNote(note.replace('No follow-up pending.', 'Follow-up: receipt missing.'), 'P-- RECEIPT SARADHY ENTER_2026-05-12_085209349.pdf'),
    false,
  );
});

test('classifies a standalone delivery note without invoice signals', () => {
  assert.equal(
    isStandaloneDeliveryNoteDocument({
      attachmentName: 'SARADHY DELIVERY NOTE.pdf',
      rawText: 'SARADHY ENTERPRISES LTD\nDELIVERY\nNOTE\nD/N No. 393\n18mm Marine board',
    }),
    true,
  );
});

test('does not classify a delivery note that is accompanied by an invoice', () => {
  assert.equal(
    isStandaloneDeliveryNoteDocument({
      attachmentName: 'SARADHY DELIVERY NOTE AND INVOICE.pdf',
      rawText: 'DELIVERY NOTE No. 393\nINVOICE No. 302\nTOTAL 4,200',
    }),
    false,
  );
});

test('reads RFQ approval chatter from the Odoo subtype when the body is empty', () => {
  assert.equal(isPurchaseOrderApprovalMessage('', 'RFQ Approved'), true);
  assert.equal(isPurchaseOrderApprovalMessage('<p>RFQ -&gt; To Approve</p>', ''), true);
  assert.equal(isPurchaseOrderApprovalMessage('', 'RFQ Confirmed'), false);
});

test('distinguishes white 3mm MDF from black 18mm MDF and checks quantity', () => {
  const invoiceItems = [{
    description: 'PRE-LAM MDF 3MM WHITE 1/S',
    quantity: 3,
    unitPrice: 1293.1,
    amount: 3879.31,
  }];
  const po590Lines: PurchaseOrderLine[] = [{
    id: 1051,
    name: 'Backer White MDF 3mm',
    product_id: [294, 'Backer White MDF 3mm'],
    product_qty: 3,
    qty_received: 3,
    price_subtotal: 4500,
    price_total: 4500,
  }];
  const po784Lines: PurchaseOrderLine[] = [{
    id: 1369,
    name: 'Black MDF 18mm',
    product_id: [889, 'Black MDF 18mm'],
    product_qty: 1,
    qty_received: 1,
    price_subtotal: 3250,
    price_total: 3250,
  }];

  assert.equal(computeItemScore(invoiceItems, po590Lines).score, 10);
  assert.equal(computeItemScore(invoiceItems, po784Lines).score, 0);
});

test('does not treat a wrong-total low-score candidate as reliable', () => {
  assert.equal(isReliablePoBillCandidate({
    purchaseOrder: { id: 784, name: 'P00784', state: 'purchase' },
    score: 58,
    vendorScore: 40,
    totalScore: 0,
    dateScore: 0,
    itemScore: 10,
    receiptScore: 8,
    reasons: [],
  }), false);
  assert.equal(isReliablePoBillCandidate({
    purchaseOrder: { id: 590, name: 'P00590', state: 'purchase' },
    score: 110,
    vendorScore: 40,
    totalScore: 40,
    dateScore: 12,
    itemScore: 10,
    receiptScore: 8,
    reasons: [],
  }), true);
});

test('ranks the closer approval date before a higher PO id when score bands tie', () => {
  const olderAndCloser = {
    purchaseOrder: { id: 590, name: 'P00590', create_date: '2026-05-26 06:51:29' },
    score: 110,
    vendorScore: 40,
    totalScore: 40,
    dateScore: 12,
    itemScore: 10,
    receiptScore: 8,
    matchingDate: '2026-05-29 12:25:47',
    dateDistanceDays: 3,
    creationDateDistanceDays: 0,
    reasons: [],
  };
  const newerAndFurther = {
    purchaseOrder: { id: 574, name: 'P00574', create_date: '2026-05-20 06:45:45' },
    score: 110,
    vendorScore: 40,
    totalScore: 40,
    dateScore: 12,
    itemScore: 10,
    receiptScore: 8,
    matchingDate: '2026-05-21 13:55:15',
    dateDistanceDays: 5,
    creationDateDistanceDays: 6,
    reasons: [],
  };

  assert.ok(comparePoBillCandidates(olderAndCloser, newerAndFurther) < 0);
  assert.ok(comparePoBillCandidates(newerAndFurther, olderAndCloser) > 0);
});

test('uses PO creation-date proximity when approval-date distances tie', () => {
  const createdOnInvoiceDate = {
    purchaseOrder: { id: 590, name: 'P00590' },
    score: 110,
    vendorScore: 40,
    totalScore: 40,
    dateScore: 12,
    itemScore: 10,
    receiptScore: 8,
    dateDistanceDays: 3,
    creationDateDistanceDays: 0,
    reasons: [],
  };
  const createdLater = {
    purchaseOrder: { id: 700, name: 'P00700' },
    score: 110,
    vendorScore: 40,
    totalScore: 40,
    dateScore: 12,
    itemScore: 10,
    receiptScore: 8,
    dateDistanceDays: 3,
    creationDateDistanceDays: 8,
    reasons: [],
  };

  assert.ok(comparePoBillCandidates(createdOnInvoiceDate, createdLater) < 0);
});

test('builds scheduler broad and eligible PO candidates from a single PO search', async () => {
  const calls: Array<{ model: string; options: any }> = [];
  const client = {
    searchReadRecords: async (model: string, options: any) => {
      calls.push({ model, options });
      if (model === 'res.partner') {
        return [{ id: 10, name: 'Tiptop Woods Limited' }];
      }
      if (model === 'purchase.order') {
        return [
          {
            id: 101,
            name: 'P00101',
            state: 'purchase',
            date_order: '2026-04-30 08:00:00',
            amount_total: 1440,
            amount_untaxed: 1440,
            partner_id: [10, 'Tiptop Woods Limited'],
            invoice_status: 'invoiced',
          },
          {
            id: 102,
            name: 'P00102',
            state: 'purchase',
            date_order: '2026-04-30 09:00:00',
            amount_total: 1440,
            amount_untaxed: 1440,
            partner_id: [10, 'Tiptop Woods Limited'],
            invoice_status: 'no',
          },
        ];
      }
      if (model === 'mail.message') {
        return [];
      }
      if (model === 'purchase.order.line') {
        return [];
      }
      return [];
    },
    searchCountRecords: async () => {
      throw new Error('scheduler candidate search should not use search_count');
    },
  };

  const result = await findPurchaseOrderCandidatesForScheduler(client as any, parsedInvoice({
    vendorName: 'Tiptop Woods Ltd',
    filenameVendorHint: 'tiptop woods receipt',
    invoiceDate: '2026-04-30',
    grandTotal: 1440,
    untaxedTotal: 1440,
  }));

  assert.equal(calls.filter((call) => call.model === 'res.partner').length, 1);
  assert.equal(calls.filter((call) => call.model === 'purchase.order').length, 1);
  assert.equal(calls.filter((call) => call.model === 'purchase.order.line').length, 1);
  assert.deepEqual(result.broadCandidates.map((candidate) => candidate.purchaseOrder.id), [102, 101]);
  assert.deepEqual(result.eligibleCandidates.map((candidate) => candidate.purchaseOrder.id), [102]);
});

test('matches spaced, compound, and short-word vendor names without false positives', () => {
  assert.equal(vendorNamesMatch('Tiptop Woods Co. Ltd', 'TIP TOP'), true);
  assert.equal(vendorNamesMatch('TIP TOP', 'Tiptop Woods Co. Ltd'), true);
  assert.equal(vendorNamesMatch('RAI MDF', 'RAI MDF LIMITED'), true);
  assert.equal(vendorNamesMatch('RAI MDF KENYA', 'RAI MDF LIMITED'), true);
  assert.equal(vendorNamesMatch('Lakeland Logistics', 'LAKE LAND CARGO'), true);
  assert.equal(vendorNamesMatch('Quickmart', 'QUICK MART LTD'), true);
  assert.equal(vendorNamesMatch('Fly Angel', 'FLYANGEL ENTERPRISES'), true);
  assert.equal(vendorNamesMatch('Junny Tech', 'JUNNYTECH ENTERPRISES'), true);
  assert.equal(vendorNamesMatch('Sabeliwood', 'Sabeli wood LTD Kisumu'), true);
  assert.equal(vendorNamesMatch('saradh', 'SARADHY ENTERPRISES LTD'), true);
  assert.equal(vendorNamesMatch('P.G. Bison', 'PG Bison Kenya Ltd'), true);
  assert.equal(vendorNamesMatch('Fulchand Shah', 'Fulchand Keshavji Shah'), true);

  // Must never cross-match unrelated vendors or generic-only terms
  assert.equal(vendorNamesMatch('Tiptop Woods Co. Ltd', 'Timsales Limited'), false);
  assert.equal(vendorNamesMatch('Brubo Hardware', 'Pabari Hardware'), false);
  assert.equal(vendorNamesMatch('Emirates Enterprises', 'Junnytech Enterprises'), false);
  assert.equal(vendorNamesMatch('Urban Vibe Interior Design Limited', 'TIP TOP'), false);
  assert.equal(vendorNamesMatch('Tiptop Woods Co. Ltd', 'Top'), false);
  assert.equal(vendorNamesMatch('Kenya Hardware Ltd', 'Nairobi Hardware Ltd'), false);
});

test('resolves spaced Odoo supplier TIP TOP for Tiptop Woods Co. Ltd invoice', async () => {
  const client = {
    searchReadRecords: async (model: string, options: any) => {
      if (model === 'res.partner') {
        const domainStr = JSON.stringify(options.domain || []);
        if (domainStr.includes('supplier_rank')) {
          return [
            { id: 44, name: 'TIP TOP' },
            { id: 61, name: 'QUICK MART LTD' },
          ];
        }
        return [];
      }
      if (model === 'purchase.order') {
        return [
          {
            id: 1315,
            name: 'P01316',
            state: 'purchase',
            date_order: '2026-11-02 08:13:29',
            amount_total: 10950,
            amount_untaxed: 9439.66,
            partner_id: [44, 'TIP TOP'],
            invoice_status: 'to invoice',
          },
        ];
      }
      if (model === 'mail.message' || model === 'purchase.order.line') {
        return [];
      }
      return [];
    },
    searchCountRecords: async () => 0,
  };

  const result = await findPurchaseOrderCandidatesForScheduler(client as any, parsedInvoice({
    vendorName: 'Tiptop Woods Co. Ltd',
    filenameVendorHint: null,
    invoiceDate: '2026-11-02',
    invoiceNumber: 'KRACU0100069554/2445',
    grandTotal: 10950,
    untaxedTotal: null,
    items: [],
    itemCount: 0,
  }));

  assert.equal(result.eligibleCandidates.length, 1);
  assert.equal(result.eligibleCandidates[0].purchaseOrder.name, 'P01316');
  assert.equal(result.eligibleCandidates[0].vendorScore, 40);
  assert.equal(result.eligibleCandidates[0].totalScore, 40);
  assert.equal(isReliablePoBillCandidate(result.eligibleCandidates[0]), true);
});

test('does not block auto-proceed when invoice line items are missing', () => {
  const missingItems = evaluatePoBillExtractionQuality({
    items: [],
    logs: ['No invoice line items were extracted.'],
  });
  assert.equal(missingItems.passed, true);
  assert.equal(missingItems.status, 'warn');

  const withItems = evaluatePoBillExtractionQuality({
    items: [{ description: '18mm MDF White', quantity: 3, unitPrice: 1400, amount: 4200 }],
    logs: [],
  });
  assert.equal(withItems.passed, true);
  assert.equal(withItems.status, 'pass');

  const malformedAi = evaluatePoBillExtractionQuality({
    items: [{ description: '18mm MDF White', quantity: 3, unitPrice: 1400, amount: 4200 }],
    logs: ['AI response contained malformed JSON and could not be trusted.'],
  });
  assert.equal(malformedAi.passed, false);
  assert.equal(malformedAi.status, 'fail');
});

test('excludes Company 3 (URBAN VIBE 2) POs from candidate matching and explicit PO lookup', async () => {
  const poDomains: unknown[][] = [];
  const client = {
    getTargetCompanyIdValue: async () => 1,
    searchReadRecords: async (model: string, options: any) => {
      if (model === 'res.partner') {
        return [{ id: 100, name: 'SARADHY ENTERPRISES LTD' }];
      }
      if (model === 'purchase.order') {
        poDomains.push(options.domain || []);
        return [
          {
            id: 1486,
            name: 'P01487',
            state: 'purchase',
            date_order: '2026-11-23 14:34:36',
            amount_total: 1920,
            amount_untaxed: 1655.17,
            partner_id: [100, 'SARADHY ENTERPRISES LTD'],
            company_id: [3, 'URBAN VIBE 2'],
            invoice_status: 'to invoice',
          },
          {
            id: 1490,
            name: 'P01490',
            state: 'purchase',
            date_order: '2026-11-23 15:00:00',
            amount_total: 1920,
            amount_untaxed: 1655.17,
            partner_id: [100, 'SARADHY ENTERPRISES LTD'],
            company_id: [1, 'URBAN VIBE INTERIOR DESIGN COMPANY LTD'],
            invoice_status: 'to invoice',
          },
        ];
      }
      return [];
    },
    searchCountRecords: async () => 0,
  };

  const candidates = await findPurchaseOrderCandidatesForScheduler(client as any, parsedInvoice({
    vendorName: 'SARADHY ENTERPRISES LTD',
    invoiceDate: '2026-11-23',
    grandTotal: 1920,
  }));

  assert.equal(
    poDomains.some((domain) => JSON.stringify(domain).includes('["company_id","=",1]')),
    true,
  );
  assert.deepEqual(candidates.eligibleCandidates.map((c) => c.purchaseOrder.name), ['P01490']);

  const explicitCompany3Client = {
    getTargetCompanyIdValue: async () => 1,
    searchReadRecords: async (_model: string, options: any) => {
      assert.equal(JSON.stringify(options.domain).includes('["company_id","=",1]'), true);
      return [
        {
          id: 1486,
          name: 'P01487',
          company_id: [3, 'URBAN VIBE 2'],
        },
      ];
    },
  };
  const found = await findPurchaseOrder(explicitCompany3Client as any, 'P01487');
  assert.equal(found, null);
});

test('combined PO match requires exact total tolerance and rejects loose 2% sums', () => {
  const candidates = [
    {
      purchaseOrder: { id: 1456, name: 'P01456', state: 'purchase', amount_total: 55200 },
      score: 60,
      vendorScore: 40,
      totalScore: 0,
      dateScore: 12,
      itemScore: 0,
      receiptScore: 8,
      reasons: [],
    },
    {
      purchaseOrder: { id: 1436, name: 'P01436', state: 'purchase', amount_total: 141450 },
      score: 60,
      vendorScore: 40,
      totalScore: 0,
      dateScore: 12,
      itemScore: 0,
      receiptScore: 8,
      reasons: [],
    },
  ];

  // 55,200 + 141,450 = 196,650 is off by 3,450.13 from 200,100.13 and must NOT match
  assert.equal(
    findCombinedPurchaseOrderMatch(candidates, parsedInvoice({ grandTotal: 200100.13 })),
    null,
  );

  // Exact sum within KES 1 tolerance still matches
  const exact = findCombinedPurchaseOrderMatch(candidates, parsedInvoice({ grandTotal: 196650.5 }));
  assert.ok(exact);
  assert.deepEqual(exact.purchaseOrders.map((po) => po.name), ['P01456', 'P01436']);
});
