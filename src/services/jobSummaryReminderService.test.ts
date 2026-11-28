import test from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../models/db';
import {
  CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY,
  ensureMissingJobSummaryReminder,
  closeOpenJobSummaryReminderActivities,
  evaluateMissingJobSummaryReminderEligibility,
  postSingleMissingJobSummarySaleOrderNote,
  resetDailyMissingJobSummarySweepState,
  resetMissingJobSummaryDedupeCaches,
  runDailyMissingJobSummaryReminderSweep,
  shouldRunDailyMissingJobSummarySweep,
  JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY,
  MISSING_JOB_SUMMARY_GRACE_MINUTES,
} from './jobSummaryReminderService';
import {
  auditPurchaseOrderAgainstJobSummary,
  CHARLES_FOLLOWUP_EMAIL_LOG_MESSAGE,
  CHARLES_WAIT_EMAIL_LOG_MESSAGE,
  DEFAULT_CHARLES_EMAIL,
  isImmediatePoConfirmation,
  PO_JOB_SUMMARY_MISSING_ACTIVITY_SUMMARY,
  resetCharlesAwaitJobSummaryEmailCache,
  resetConfirmedPoAuditSweepState,
  runConfirmedPoAuditSweep,
  type CharlesAwaitEmailPayload,
} from './poJobSummaryAuditService';
import { isRoutineSalesOrderOutcome } from './schedulerService';
import { extractOdooWebhookPoId } from '../routes/jobs';
import type { SalesOrderSummary } from '../models/types';

async function clearSyntheticCharlesEmailLogs() {
  resetCharlesAwaitJobSummaryEmailCache();
  await execute(
    `DELETE FROM logs
     WHERE message IN (?, ?)
       AND (context_json LIKE '%"poId":801%' OR context_json LIKE '%"poId":802%' OR context_json LIKE '%"poId":803%' OR context_json LIKE '%"poId":1502%')`,
    [CHARLES_WAIT_EMAIL_LOG_MESSAGE, CHARLES_FOLLOWUP_EMAIL_LOG_MESSAGE],
  ).catch(() => undefined);
}

function createStatefulMockOdooClient(options?: {
  linkedPos?: Array<{ id: number; name: string; origin: string; state: string; company_id?: [number, string]; user_id?: [number, string] }>;
  initialActivities?: Array<{ id: number; res_model: string; res_id: number; summary: string; user_id?: [number, string] }>;
  initialMessages?: Array<{ id: number; model: string; res_id: number; body: string }>;
}) {
  let nextActivityId = 1000;
  let nextMessageId = 5000;

  const activities: Array<{ id: number; res_model: string; res_id: number; summary: string; note?: string; user_id?: number }> = [
    ...(options?.initialActivities || []).map((a) => ({
      id: a.id,
      res_model: a.res_model,
      res_id: a.res_id,
      summary: a.summary,
      user_id: Array.isArray(a.user_id) ? a.user_id[0] : undefined,
    })),
  ];
  const messages: Array<{ id: number; model: string; res_id: number; body: string }> = [
    ...(options?.initialMessages || []),
  ];
  const closedActivityIds: number[] = [];

  const linkedPos = options?.linkedPos || [
    { id: 801, name: 'P01453', origin: 'S03950', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'] },
  ];

  const client = {
    getAttachments: async () => [],
    getSaleOrderLines: async () => [
      { id: 1, product_id: [50, 'Edge Banding Service Gloss White'], name: 'Edge Banding Service', price_total: 2500, price_subtotal: 2500, display_type: false },
    ],
    readRecords: async (model: string, ids: number[]) => {
      if (model === 'purchase.order') {
        return linkedPos.filter((p) => ids.includes(p.id));
      }
      return [];
    },
    searchReadRecords: async (model: string, opts: { domain?: unknown[] } = {}) => {
      const domain = opts.domain || [];
      if (model === 'ir.model') {
        return [{ id: 99, model: 'sale.order' }];
      }
      if (model === 'mail.activity.type') {
        return [{ id: 4, name: 'To Do' }];
      }
      if (model === 'res.users') {
        return [{ id: 2, name: 'Charles Onyango', login: 'charles', partner_id: [20, 'Charles Onyango'] }];
      }
      if (model === 'sale.order') {
        return [{ id: 4100, name: 'S03950', user_id: [13, 'Candy Venesa'], partner_id: [70, 'Client'] }];
      }
      if (model === 'purchase.order') {
        return linkedPos;
      }
      if (model === 'mail.activity') {
        const resModelCond = domain.find((c): c is [string, string, unknown] => Array.isArray(c) && c[0] === 'res_model');
        const resIdCond = domain.find((c): c is [string, string, unknown] => Array.isArray(c) && c[0] === 'res_id');
        return activities.filter((act) => {
          if (resModelCond && act.res_model !== resModelCond[2]) return false;
          if (resIdCond) {
            if (resIdCond[1] === '=' && act.res_id !== resIdCond[2]) return false;
            if (resIdCond[1] === 'in' && (!Array.isArray(resIdCond[2]) || !resIdCond[2].includes(act.res_id))) return false;
          }
          return true;
        });
      }
      if (model === 'mail.message') {
        const modelCond = domain.find((c): c is [string, string, unknown] => Array.isArray(c) && c[0] === 'model');
        const resIdCond = domain.find((c): c is [string, string, unknown] => Array.isArray(c) && c[0] === 'res_id');
        const bodyTerms = domain
          .filter((c): c is [string, string, unknown] => Array.isArray(c) && c[0] === 'body')
          .map((c) => String(c[2] || '').toLowerCase());
        return messages.filter((msg) => {
          if (modelCond && msg.model !== modelCond[2]) return false;
          if (resIdCond && msg.res_id !== resIdCond[2]) return false;
          if (bodyTerms.length > 0) {
            const lower = msg.body.toLowerCase();
            return bodyTerms.some((term) => lower.includes(term));
          }
          return true;
        });
      }
      return [];
    },
    createRecord: async (model: string, values: Record<string, unknown>) => {
      if (model === 'mail.activity') {
        const id = ++nextActivityId;
        activities.push({
          id,
          res_model: values.res_model_id ? (Number(values.res_id) === 801 ? 'purchase.order' : 'sale.order') : 'sale.order',
          res_id: Number(values.res_id),
          summary: String(values.summary || ''),
          note: String(values.note || ''),
          user_id: Number(values.user_id || 0),
        });
        return id;
      }
      return 1;
    },
    postModelChatterMessage: async (model: string, recordId: number, message: string) => {
      const id = ++nextMessageId;
      messages.push({ id, model, res_id: recordId, body: message });
      return id;
    },
    callRecordMethod: async (model: string, method: string, ids: number[]) => {
      if (model === 'mail.activity' && (method === 'action_feedback' || method === 'action_done')) {
        closedActivityIds.push(...ids);
        for (const id of ids) {
          const idx = activities.findIndex((a) => a.id === id);
          if (idx >= 0) activities.splice(idx, 1);
        }
      }
      return true;
    },
    // Allow auditLinked / resolveCombinedJobSummary fallback path to find no PDFs
    request: async () => [],
  };

  return { client: client as any, activities, messages, closedActivityIds };
}

const SAMPLE_SO: SalesOrderSummary = {
  id: 4100,
  name: 'S03950',
  state: 'sale',
  user_id: [13, 'Candy Venesa'],
  create_uid: [13, 'Candy Venesa'],
};

test('Missing Job Summary Reminder & Note Unification', async (t) => {
  await t.test('1. Repeated or concurrent Sales Background Scheduler calls create strictly 1 activity and 1 note', async () => {
    resetMissingJobSummaryDedupeCaches();
    const { client, activities, messages } = createStatefulMockOdooClient();

    const [r1, r2] = await Promise.all([
      ensureMissingJobSummaryReminder(client, SAMPLE_SO, 'job summary', []),
      ensureMissingJobSummaryReminder(client, SAMPLE_SO, 'job summary', []),
    ]);
    const r3 = await ensureMissingJobSummaryReminder(client, SAMPLE_SO, 'job summary', []);

    assert.equal(r1.status, 'created');
    assert.equal(r2.status, 'already_exists');
    assert.equal(r3.status, 'already_exists');
    assert.equal(activities.length, 1);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].model, 'sale.order');
    assert.match(messages[0].body, /Job Summary Required/i);
  });

  await t.test('2. PO confirmed without Job Summary emails Charles to wait and creates CHARLES IS WAITING FOR JOB SUMMARY for responsible salesperson', async () => {
    resetMissingJobSummaryDedupeCaches();
    await clearSyntheticCharlesEmailLogs();
    const sentEmails: CharlesAwaitEmailPayload[] = [];
    const emailSender = async (payload: CharlesAwaitEmailPayload) => {
      sentEmails.push(payload);
    };

    const { client, activities, messages } = createStatefulMockOdooClient({
      linkedPos: [
        { id: 801, name: 'P01453', origin: 'S03950', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'] },
      ],
    });

    const poRes = await auditPurchaseOrderAgainstJobSummary(
      client,
      801,
      { sheetMaterials: [], items: [] } as any,
      { emailSender, triggerSource: 'po_webhook' },
    );
    assert.equal(poRes.actionTaken, 'no_job_summary_found');

    // Charles emailed to wait for Job Summary
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, DEFAULT_CHARLES_EMAIL);
    assert.match(sentEmails[0].subject, /P01453.*S03950/);
    assert.match(sentEmails[0].text, /wait for the Job Summary/i);

    // Activity created on sale.order (4100) assigned to responsible salesperson Candy Venesa (user_id 13)
    assert.equal(activities.length, 1);
    assert.equal(activities[0].res_model, 'sale.order');
    assert.equal(activities[0].res_id, 4100);
    assert.equal(activities[0].user_id, 13);
    assert.ok(activities[0].summary.includes(CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY));

    // Only ONE chatter note posted — on sale.order with the "Job Summary Required for PO P01453" format
    assert.equal(messages.length, 1);
    assert.equal(messages[0].model, 'sale.order');
    assert.equal(messages[0].res_id, 4100);
    assert.match(messages[0].body, /Job Summary Required for PO P01453/);
    assert.ok(!messages.some((m) => m.body.includes('Job Summary Missing Alert')));

    // Re-running PO audit for the same PO must NOT duplicate the email or activity
    await auditPurchaseOrderAgainstJobSummary(
      client,
      801,
      { sheetMaterials: [], items: [] } as any,
      { emailSender, triggerSource: 'po_webhook' },
    );
    assert.equal(sentEmails.length, 1);
    assert.equal(activities.length, 1);

    // Sales Background Scheduler running afterwards sees CHARLES IS WAITING FOR JOB SUMMARY and does not duplicate
    resetMissingJobSummaryDedupeCaches();
    const schedRes = await ensureMissingJobSummaryReminder(client, SAMPLE_SO, 'job summary', []);
    assert.equal(schedRes.status, 'already_exists');
    assert.equal(schedRes.sourceModel, 'sale.order');
    assert.equal(activities.length, 1);
    assert.equal(messages.length, 1);
  });

  await t.test('3. Reverse order: Sales Scheduler creates UPLOAD JOB SUMMARY first, then immediate PO confirmation upgrades it to CHARLES IS WAITING FOR JOB SUMMARY and emails Charles', async () => {
    resetMissingJobSummaryDedupeCaches();
    await clearSyntheticCharlesEmailLogs();
    const sentEmails: CharlesAwaitEmailPayload[] = [];
    const { client, activities, messages, closedActivityIds } = createStatefulMockOdooClient();

    const schedRes = await ensureMissingJobSummaryReminder(client, SAMPLE_SO, 'job summary', []);
    assert.equal(schedRes.status, 'created');
    assert.equal(activities.length, 1);
    assert.ok(activities[0].summary.includes(JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY));
    assert.equal(messages.length, 1);

    // Now PO is immediately confirmed without Job Summary -> upgrades to CHARLES IS WAITING FOR JOB SUMMARY and emails Charles
    resetMissingJobSummaryDedupeCaches();
    const poRes = await auditPurchaseOrderAgainstJobSummary(
      client,
      801,
      { sheetMaterials: [], items: [] } as any,
      { emailSender: async (payload) => { sentEmails.push(payload); }, triggerSource: 'po_webhook' },
    );
    assert.equal(poRes.actionTaken, 'no_job_summary_found');
    assert.equal(sentEmails.length, 1);
    assert.equal(closedActivityIds.length, 1); // Generic UPLOAD JOB SUMMARY superseded cleanly
    assert.equal(activities.length, 1);
    assert.equal(activities[0].res_model, 'sale.order');
    assert.equal(activities[0].user_id, 13);
    assert.ok(activities[0].summary.includes(CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY));
    assert.equal(messages.length, 1);
  });

  await t.test('4. Multiple immediately confirmed POs on same SO produce strictly 1 CHARLES IS WAITING FOR JOB SUMMARY activity and 1 SO note total', async () => {
    resetMissingJobSummaryDedupeCaches();
    await clearSyntheticCharlesEmailLogs();
    const sentEmails: CharlesAwaitEmailPayload[] = [];
    const { client, activities, messages } = createStatefulMockOdooClient({
      linkedPos: [
        { id: 801, name: 'P01453', origin: 'S03950', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'] },
        { id: 802, name: 'P01454', origin: 'S03950', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'] },
      ],
    });

    await Promise.all([
      auditPurchaseOrderAgainstJobSummary(client, 801, { sheetMaterials: [], items: [] } as any, {
        emailSender: async (payload) => { sentEmails.push(payload); },
        triggerSource: 'po_webhook',
      }),
      auditPurchaseOrderAgainstJobSummary(client, 802, { sheetMaterials: [], items: [] } as any, {
        emailSender: async (payload) => { sentEmails.push(payload); },
        triggerSource: 'po_webhook',
      }),
    ]);

    assert.equal(activities.length, 1);
    assert.ok(activities[0].summary.includes(CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY));
    assert.equal(messages.length, 1);
    assert.equal(sentEmails.length, 2); // Charles emailed once for P01453 and once for P01454
  });

  await t.test('5. Legacy mirrored Job Summary Missing Alert on SO chatter prevents duplicate note', async () => {
    resetMissingJobSummaryDedupeCaches();
    const { client, messages } = createStatefulMockOdooClient({
      initialMessages: [
        { id: 4999, model: 'sale.order', res_id: 4100, body: '<p>⚠️ Job Summary Missing Alert (@Charles)</p>' },
      ],
    });

    const noteRes = await postSingleMissingJobSummarySaleOrderNote(client, {
      saleOrderId: 4100,
      poName: 'P01453',
    });
    assert.equal(noteRes.posted, false);
    assert.equal(noteRes.reason, 'already_exists');
    assert.equal(messages.length, 1);
  });

  await t.test('6. Uploading Job Summary closes open missing-JS activities on both SO and linked POs', async () => {
    resetMissingJobSummaryDedupeCaches();
    const { client, activities, closedActivityIds } = createStatefulMockOdooClient({
      initialActivities: [
        { id: 701, res_model: 'sale.order', res_id: 4100, summary: `${JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY} · 23 Nov 21:00` },
        { id: 702, res_model: 'purchase.order', res_id: 801, summary: `${PO_JOB_SUMMARY_MISSING_ACTIVITY_SUMMARY} · 23 Nov 20:57` },
      ],
    });

    const closeRes = await closeOpenJobSummaryReminderActivities(client, 4100, 'Job Summary PDF detected', 'S03950');
    assert.equal(closeRes.closedCount, 2);
    assert.deepEqual(closedActivityIds.sort(), [701, 702]);
    assert.equal(activities.length, 0);
  });

  await t.test('7. Confirmation grace window waits 90 minutes before creating reminder on automated passes', () => {
    const confirmedUtc = '2026-11-28 10:00:00'; // 13:00 EAT
    const at45Min = Date.parse('2026-11-28T10:45:00Z');
    const at90Min = Date.parse('2026-11-28T11:30:00Z');

    const tooEarly = evaluateMissingJobSummaryReminderEligibility(
      { date_order: confirmedUtc },
      { nowMs: at45Min },
    );
    assert.equal(tooEarly.eligible, false);
    assert.equal(tooEarly.orderAgeMinutes, 45);
    assert.equal(tooEarly.graceMinutes, MISSING_JOB_SUMMARY_GRACE_MINUTES);
    assert.equal(tooEarly.remainingMinutes, 45);

    const eligibleNow = evaluateMissingJobSummaryReminderEligibility(
      { date_order: confirmedUtc },
      { nowMs: at90Min },
    );
    assert.equal(eligibleNow.eligible, true);
    assert.equal(eligibleNow.orderAgeMinutes, 90);
    assert.equal(eligibleNow.remainingMinutes, 0);

    const manualOverride = evaluateMissingJobSummaryReminderEligibility(
      { date_order: confirmedUtc },
      { nowMs: at45Min, forceImmediate: true },
    );
    assert.equal(manualOverride.eligible, true);
    assert.equal(manualOverride.forcedImmediate, true);
  });

  await t.test('8. Daily catch-up sweep runs once per day at or after 16:40 EAT even if 16:40-16:50 was missed', () => {
    assert.equal(
      shouldRunDailyMissingJobSummarySweep({
        localDate: '2026-11-28',
        localMinute: 16 * 60 + 39,
        lastSweepDate: null,
      }),
      false,
    );
    assert.equal(
      shouldRunDailyMissingJobSummarySweep({
        localDate: '2026-11-28',
        localMinute: 16 * 60 + 40,
        lastSweepDate: null,
      }),
      true,
    );
    // Still triggers at 17:25 if 16:40-16:50 was missed due to lock contention
    assert.equal(
      shouldRunDailyMissingJobSummarySweep({
        localDate: '2026-11-28',
        localMinute: 17 * 60 + 25,
        lastSweepDate: '2026-11-27',
      }),
      true,
    );
    // Does not re-run on the same calendar day
    assert.equal(
      shouldRunDailyMissingJobSummarySweep({
        localDate: '2026-11-28',
        localMinute: 18 * 60 + 0,
        lastSweepDate: '2026-11-28',
      }),
      false,
    );
  });

  await t.test('9. Daily 7-day sweep checks all confirmed orders without Job Summary PDF beyond grace window', async () => {
    resetMissingJobSummaryDedupeCaches();
    resetDailyMissingJobSummarySweepState();

    const nowMs = Date.parse('2026-11-28T13:45:00Z'); // 16:45 EAT
    const { client, activities } = createStatefulMockOdooClient({ linkedPos: [] });

    const candidateOrders: SalesOrderSummary[] = [
      // S03993: confirmed 3 days ago, NO Job Summary PDF -> MUST get activity
      { id: 4179, name: 'S03993', state: 'sale', date_order: '2026-11-25 12:17:52', user_id: [2, 'Sharon Araka'] },
      // S04020: confirmed 2 days ago, HAS Job Summary PDF -> skipped
      { id: 4200, name: 'S04020', state: 'sale', date_order: '2026-11-26 09:00:00', user_id: [13, 'Candy Venesa'] },
      // S04030: confirmed 30 min ago, NO Job Summary PDF -> still within 90m grace window
      { id: 4210, name: 'S04030', state: 'sale', date_order: '2026-11-28 13:15:00', user_id: [13, 'Candy Venesa'] },
    ];

    const origSearchRead = client.searchReadRecords;
    client.getConfirmedSalesOrdersSince = async () => candidateOrders;
    client.searchReadRecords = async (model: string, opts: { domain?: unknown[] } = {}) => {
      if (model === 'ir.attachment') {
        return [
          {
            id: 9001,
            res_id: 4200,
            name: 'Job Summary - S04020.pdf',
            mimetype: 'application/pdf',
            create_date: '2026-11-26 10:00:00',
          },
        ];
      }
      return origSearchRead(model, opts);
    };

    const sweep = await runDailyMissingJobSummaryReminderSweep(client, {
      filenameKeyword: 'Job Summary',
      nowMs,
      localDate: '2026-11-28',
      skipLog: true,
    });

    assert.equal(sweep.ran, true);
    assert.equal(sweep.scannedOrders, 3);
    assert.equal(sweep.eligibleAgeOrders, 2);
    assert.equal(sweep.missingJobSummaryOrders, 1);
    assert.equal(sweep.createdCount, 1);
    assert.deepEqual(sweep.createdOrderNames, ['S03993']);
    assert.equal(activities.length, 1);
    assert.equal(activities[0].res_id, 4179);
  });

  await t.test('10. isRoutineSalesOrderOutcome never deprioritizes pending or failed reminder checks', () => {
    assert.equal(
      isRoutineSalesOrderOutcome({
        status: 'skipped',
        category: 'missing_job_summary',
        reminderOutcome: { status: 'outside_daily_window' },
      }),
      false,
    );
    assert.equal(
      isRoutineSalesOrderOutcome({
        status: 'skipped',
        category: 'missing_job_summary',
        reminderOutcome: { status: 'too_recent_for_reminder' },
      }),
      false,
    );
    assert.equal(
      isRoutineSalesOrderOutcome({
        status: 'skipped',
        category: 'missing_job_summary',
        reminderOutcome: { status: 'failed' },
      }),
      false,
    );
    assert.equal(
      isRoutineSalesOrderOutcome({
        status: 'skipped',
        category: 'missing_job_summary',
        reminderOutcome: { status: 'created' },
      }),
      true,
    );
    assert.equal(
      isRoutineSalesOrderOutcome({
        status: 'skipped',
        category: 'missing_job_summary',
        reminderOutcome: { status: 'already_exists' },
      }),
      true,
    );
    assert.equal(
      isRoutineSalesOrderOutcome({
        status: 'skipped',
        category: 'missing_job_summary',
        reminderOutcome: { status: 'below_threshold' },
      }),
      true,
    );
    assert.equal(
      isRoutineSalesOrderOutcome({
        status: 'skipped',
        category: 'already_reconciled',
      }),
      true,
    );
  });

  await t.test('11. Background confirmed-PO sweep uses CHARLES IS WAITING only for freshly confirmed POs and standard UPLOAD JOB SUMMARY for old POs', async () => {
    resetMissingJobSummaryDedupeCaches();
    await clearSyntheticCharlesEmailLogs();
    resetConfirmedPoAuditSweepState();

    const nowMs = Date.parse('2026-11-28T10:15:00Z');
    const sentEmails: CharlesAwaitEmailPayload[] = [];
    const { client, activities } = createStatefulMockOdooClient({ linkedPos: [] });

    const sweptPos: Array<any> = [
      // Freshly confirmed 5 minutes ago -> MUST email Charles & create CHARLES IS WAITING FOR JOB SUMMARY
      { id: 1502, name: 'P01502', origin: 'S03993', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'], date_approve: '2026-11-28 10:10:00', write_date: '2026-11-28 10:10:00' },
      // Old PO confirmed 3 days ago -> MUST NOT email Charles; MUST use standard UPLOAD JOB SUMMARY
      { id: 1503, name: 'P01503', origin: 'S03994', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'], date_approve: '2026-11-25 10:00:00', write_date: '2026-11-28 10:00:00' },
      // Excluded company VA/ PO -> skipped
      { id: 1599, name: 'VA/0012', origin: 'S03993', state: 'purchase', company_id: [3, 'URBAN VIBE 2'], user_id: [3, 'Buyer'], date_approve: '2026-11-28 10:10:00', write_date: '2026-11-28 10:10:00' },
      // PO with NO connected Sales Order -> skipped
      { id: 1600, name: 'P01600', origin: 'Manual Restock', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'], date_approve: '2026-11-28 10:10:00', write_date: '2026-11-28 10:10:00' },
    ];

    const origSearchRead = client.searchReadRecords;
    client.getTargetCompanyIdValue = async () => 1;
    client.searchReadRecords = async (model: string, opts: { domain?: unknown[] } = {}) => {
      if (model === 'purchase.order') {
        return sweptPos;
      }
      if (model === 'sale.order') {
        const nameCond = (opts.domain || []).find((c): c is [string, string, unknown] => Array.isArray(c) && c[0] === 'name');
        if (nameCond?.[2] === 'S03993') {
          return [{ id: 4179, name: 'S03993', user_id: [2, 'Sharon Araka'], partner_id: [88, 'Client S03993'] }];
        }
        if (nameCond?.[2] === 'S03994') {
          return [{ id: 4180, name: 'S03994', user_id: [13, 'Candy Venesa'], partner_id: [89, 'Client S03994'] }];
        }
        return [];
      }
      return origSearchRead(model, opts);
    };

    const pass1 = await runConfirmedPoAuditSweep(client, {
      lookbackHours: 48,
      nowMs,
      emailSender: async (payload) => { sentEmails.push(payload); },
    });

    assert.equal(pass1.ran, true);
    assert.equal(pass1.scannedPos, 4);
    assert.equal(pass1.eligiblePos, 2); // P01502 & P01503 only
    assert.equal(pass1.auditedPos, 2);
    assert.equal(pass1.noJobSummaryCount, 2);

    // Only freshly confirmed P01502 emailed Charles; old P01503 did NOT email Charles
    assert.equal(sentEmails.length, 1);
    assert.match(sentEmails[0].subject, /P01502.*S03993/);

    assert.equal(activities.length, 2);
    const freshSoAct = activities.find((a) => a.res_id === 4179)!;
    assert.equal(freshSoAct.res_model, 'sale.order');
    assert.equal(freshSoAct.user_id, 2); // Sharon Araka
    assert.ok(freshSoAct.summary.includes(CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY));

    const oldSoAct = activities.find((a) => a.res_id === 4180)!;
    assert.equal(oldSoAct.res_model, 'sale.order');
    assert.equal(oldSoAct.user_id, 13); // Candy Venesa
    assert.ok(oldSoAct.summary.includes(JOB_SUMMARY_REMINDER_ACTIVITY_SUMMARY));
    assert.ok(!oldSoAct.summary.includes(CHARLES_WAITING_JOB_SUMMARY_ACTIVITY_SUMMARY));

    // Second sweep with identical write_date -> 0 re-audits
    const pass2 = await runConfirmedPoAuditSweep(client, {
      lookbackHours: 48,
      nowMs,
      emailSender: async (payload) => { sentEmails.push(payload); },
    });
    assert.equal(pass2.auditedPos, 0);
    assert.equal(sentEmails.length, 1);

    // Verify isImmediatePoConfirmation rejects non-PO triggers and old POs
    assert.equal(
      isImmediatePoConfirmation({ date_approve: '2026-11-28 10:10:00' }, { triggerSource: 'manual', nowMs }),
      false,
    );
    assert.equal(
      isImmediatePoConfirmation({ date_approve: '2026-11-28 10:10:00' }, { triggerSource: 'so_job_summary', nowMs }),
      false,
    );
    assert.equal(
      isImmediatePoConfirmation({ date_approve: '2026-11-28 08:00:00' }, { triggerSource: 'po_webhook', nowMs }),
      false,
    );
    assert.equal(
      isImmediatePoConfirmation({ date_approve: '2026-11-28 10:05:00' }, { triggerSource: 'po_webhook', nowMs }),
      true,
    );

    await clearSyntheticCharlesEmailLogs();
  });

  await t.test('12. extractOdooWebhookPoId extracts Odoo native _id from purchase.order webhook payloads', () => {
    // Exact shape sent by Odoo ir.actions.server #1682 (no `id` in webhook_field_ids -> sends `_id` & `_model`)
    assert.equal(
      extractOdooWebhookPoId(
        {
          _action: 'Send Webhook Notification(#1682)',
          _id: 1502,
          _model: 'purchase.order',
          origin: 'S03993',
          state: 'purchase',
          company_id: 1,
        },
        { type: 'po' },
      ),
      1502,
    );

    // Works with query type=po even if _model omitted
    assert.equal(extractOdooWebhookPoId({ _id: 1503 }, { type: 'po' }), 1503);

    // Does not falsely treat account.move _id as a PO ID
    assert.equal(
      extractOdooWebhookPoId({ _id: 9999, _model: 'account.move' }, { type: 'po' }),
      null,
    );
  });

  await t.test('13. Charles receives follow-up email (verified or mismatch) ONLY for POs he was emailed to wait on', async () => {
    resetMissingJobSummaryDedupeCaches();
    await clearSyntheticCharlesEmailLogs();

    const sentEmails: CharlesAwaitEmailPayload[] = [];
    const emailSender = async (payload: CharlesAwaitEmailPayload) => {
      sentEmails.push(payload);
    };

    const { client, activities } = createStatefulMockOdooClient({
      linkedPos: [
        { id: 801, name: 'P01453', origin: 'S03950', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'] },
        { id: 802, name: 'P01454', origin: 'S03950', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'] },
        { id: 803, name: 'P01455', origin: 'S03950', state: 'purchase', company_id: [1, 'URBAN VIBE'], user_id: [3, 'Buyer'] },
      ],
    });

    // Step 1: P01453 and P01454 are confirmed BEFORE Job Summary -> Charles is emailed to wait on 801 & 802 (NOT 803)
    await auditPurchaseOrderAgainstJobSummary(client, 801, { sheetMaterials: [], items: [] } as any, {
      emailSender,
      triggerSource: 'po_webhook',
    });
    await auditPurchaseOrderAgainstJobSummary(client, 802, { sheetMaterials: [], items: [] } as any, {
      emailSender,
      triggerSource: 'po_webhook',
    });
    assert.equal(sentEmails.length, 2);
    assert.equal(activities.length, 1);

    // Step 2: Job Summary is now uploaded (10 White Particle 18mm sheets)
    const parsedJs = {
      sheetMaterials: [
        { name: 'White Particle 18mm', sheets: 10, thickness_mm: 18 },
      ],
      items: [],
    } as any;

    // 801 matches (10 sheets) -> Charles gets "Verified — OK to Approve" follow-up & CHARLES IS WAITING closes
    const res801 = await auditPurchaseOrderAgainstJobSummary(client, 801, parsedJs, {
      preloadedPoLines: [
        { id: 1, name: 'White Particle 18mm', product_id: [101, 'White Particle 18mm'], product_qty: 10, price_unit: 0, price_subtotal: 0, price_total: 0 },
      ],
      preloadedOtherPoLines: [],
      preloadedSoLines: [],
      skipWorkOrderReconciliation: true,
      emailSender,
      awaitFollowUpEmail: true,
      triggerSource: 'so_job_summary',
    });
    assert.equal(res801.actionTaken, 'verified_sufficient');
    assert.equal(activities.length, 0); // CHARLES IS WAITING FOR JOB SUMMARY closed!
    assert.equal(sentEmails.length, 3);
    assert.match(sentEmails[2].subject, /Verified.*OK to Approve.*P01453/i);

    // 802 mismatches (only 7 sheets vs 10 required) -> Charles gets "MISMATCH — Hold Approval" follow-up
    const res802 = await auditPurchaseOrderAgainstJobSummary(client, 802, parsedJs, {
      preloadedPoLines: [
        { id: 2, name: 'White Particle 18mm', product_id: [101, 'White Particle 18mm'], product_qty: 7, price_unit: 0, price_subtotal: 0, price_total: 0 },
      ],
      preloadedOtherPoLines: [],
      preloadedSoLines: [],
      skipWorkOrderReconciliation: true,
      emailSender,
      awaitFollowUpEmail: true,
      triggerSource: 'so_job_summary',
    });
    assert.equal(res802.actionTaken, 'shortfall_alert');
    assert.equal(sentEmails.length, 4);
    assert.match(sentEmails[3].subject, /MISMATCH.*P01454.*Hold Approval/i);

    // 803 was NEVER emailed to wait -> NO follow-up email sent to Charles
    const res803 = await auditPurchaseOrderAgainstJobSummary(client, 803, parsedJs, {
      preloadedPoLines: [
        { id: 3, name: 'White Particle 18mm', product_id: [101, 'White Particle 18mm'], product_qty: 10, price_unit: 0, price_subtotal: 0, price_total: 0 },
      ],
      preloadedOtherPoLines: [],
      preloadedSoLines: [],
      skipWorkOrderReconciliation: true,
      emailSender,
      awaitFollowUpEmail: true,
      triggerSource: 'so_job_summary',
    });
    assert.equal(res803.actionTaken, 'verified_sufficient');
    assert.equal(sentEmails.length, 4); // Still 4 — zero spam for 803!

    await clearSyntheticCharlesEmailLogs();
  });
});
