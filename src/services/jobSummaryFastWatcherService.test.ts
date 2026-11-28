import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findUnprocessedJobSummaryAttachments,
  prioritizeSalesOrdersWithFreshJobSummaries,
} from './jobSummaryFastWatcherService';
import { SalesOrderSummary } from '../models/types';

test('jobSummaryFastWatcherService - immediate prioritization of newly uploaded Job Summaries', async (t) => {
  await t.test('findUnprocessedJobSummaryAttachments returns newest unprocessed Job Summary PDF per SO', () => {
    const result = findUnprocessedJobSummaryAttachments(
      [
        // Already processed earlier
        { id: 16900, res_id: 4201, name: 'Job Summary-old.pdf', create_date: '2026-11-28 06:00:00', mimetype: 'application/pdf' },
        // Non-job-summary quotation PDF -> ignored
        { id: 16953, res_id: 4209, name: 'Quotation - S04023.pdf', create_date: '2026-11-28 07:10:28', mimetype: 'application/pdf' },
        // Brand new Job Summary uploaded on S04023 (uppercase .Pdf extension as in Odoo!)
        { id: 16960, res_id: 4209, name: 'Job Summary3a1969a3-0ba4-4ee6-bc11-3e9097207c59.Pdf', create_date: '2026-11-28 08:07:36', mimetype: 'application/pdf' },
        // Older Job Summary on S04023 -> deduplicated behind 16960
        { id: 16955, res_id: 4209, name: 'Job Summary-v1.pdf', create_date: '2026-11-28 07:30:00', mimetype: 'application/pdf' },
        // Another new Job Summary uploaded slightly earlier on S04025
        { id: 16958, res_id: 4211, name: 'Job Summary-S04025.pdf', create_date: '2026-11-28 07:55:00', mimetype: 'application/pdf' },
      ],
      new Set([16900]),
      'Job Summary',
    );

    assert.equal(result.length, 2);
    assert.equal(result[0].id, 16960);
    assert.equal(result[0].res_id, 4209);
    assert.equal(result[1].id, 16958);
    assert.equal(result[1].res_id, 4211);
  });

  await t.test('prioritizeSalesOrdersWithFreshJobSummaries promotes previously missing_job_summary order strictly to index 0', () => {
    const mkOrder = (id: number, name: string): SalesOrderSummary => ({
      id,
      name,
      date_order: '2026-11-28 07:32:11',
      amount_total: 10000,
      state: 'sale',
    } as SalesOrderSummary);

    const candidates = [
      mkOrder(4218, 'S04030'),
      mkOrder(4215, 'S04029'),
      mkOrder(4214, 'S04028'),
      mkOrder(4211, 'S04025'),
      mkOrder(4209, 'S04023'), // Previously skipped as missing_job_summary!
    ];

    // S04023 was in recentlyRoutineOrderIds because it had no Job Summary 30 mins earlier
    const recentlyRoutineOrderIds = new Set([4209, 4218]);

    const { selectedOrders, urgentOrderIds } = prioritizeSalesOrdersWithFreshJobSummaries({
      candidateOrders: candidates,
      unprocessedAttachments: [
        { id: 16960, res_id: 4209, name: 'Job Summary3a1969a3.Pdf', create_date: '2026-11-28 08:07:36' },
      ],
      recentlyRoutineOrderIds,
      batchSize: 3,
    });

    assert.deepEqual(urgentOrderIds, [4209]);
    // S04023 MUST be #1 immediately instead of buried behind 20 routine runs!
    assert.equal(selectedOrders[0].id, 4209);
    assert.equal(selectedOrders.length, 3);
    assert.deepEqual(selectedOrders.map((o) => o.id), [4209, 4215, 4214]);
  });

  await t.test('expands batch size cleanly when a burst of >batchSize fresh Job Summaries arrives', () => {
    const candidates = [1, 2, 3, 4, 5, 6].map((id) => ({
      id,
      name: `S0400${id}`,
      date_order: '2026-11-28 08:00:00',
      amount_total: 5000,
      state: 'sale',
    } as SalesOrderSummary));

    const unprocessedAttachments = [6, 5, 4, 3, 2].map((res_id, idx) => ({
      id: 20000 - idx,
      res_id,
      name: `Job Summary-${res_id}.pdf`,
      create_date: `2026-11-28 09:0${5 - idx}:00`,
    }));

    const { selectedOrders } = prioritizeSalesOrdersWithFreshJobSummaries({
      candidateOrders: candidates,
      unprocessedAttachments,
      recentlyRoutineOrderIds: new Set([6, 5, 4]),
      batchSize: 3,
      maxUrgentBatchSize: 8,
    });

    assert.equal(selectedOrders.length, 5);
    assert.deepEqual(selectedOrders.map((o) => o.id), [6, 5, 4, 3, 2]);
  });
});
