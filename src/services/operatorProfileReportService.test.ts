import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectOperatorDeliveryAndMoLogMetrics,
  computeOperatorMasteryScores,
  renderOperatorProfilePdf,
  type OperatorProfileMetrics,
} from './operatorProfileReportService';

test('computeOperatorMasteryScores incorporates MO start/stop and deliveries into Master vs Needs Coaching tiers', () => {
  const master = computeOperatorMasteryScores({
    sessionsCount: 10,
    moStartsCount: 10,
    moStopsCount: 10,
    workOrdersWorkedCount: 6,
    workOrdersCompletedCount: 6,
    totalProductionHours: 14,
    openTimersCount: 0,
    workcenterCount: 2,
    deliveriesValidated: 4,
    totalLogs: 6,
    syncedLogs: 6,
    revertedLogs: 0,
    clientMatchedLogs: 6,
    matchedClientActions: 2,
    completeMetadataLogs: 6,
    attendanceRate: 100,
  });

  assert.equal(master.timerDisciplineRate, 100);
  assert.equal(master.shopFloorMasteryScore, 100);
  assert.equal(master.deliveriesMasteryScore, 100);
  assert.equal(master.boardLogMasteryScore, 100);
  assert.equal(master.overallMasteryScore, 100);
  assert.equal(master.masteryTier, 'Master');

  const needsCoaching = computeOperatorMasteryScores({
    sessionsCount: 0,
    moStartsCount: 0,
    moStopsCount: 0,
    workOrdersWorkedCount: 0,
    workOrdersCompletedCount: 0,
    totalProductionHours: 0,
    openTimersCount: 0,
    workcenterCount: 0,
    deliveriesValidated: 0,
    totalLogs: 1,
    syncedLogs: 0,
    revertedLogs: 1,
    clientMatchedLogs: 0,
    matchedClientActions: 0,
    completeMetadataLogs: 0,
    attendanceRate: 50,
  });

  assert.equal(needsCoaching.shopFloorMasteryScore, 0);
  assert.equal(needsCoaching.deliveriesMasteryScore, 0);
  assert.ok(needsCoaching.overallMasteryScore < 50);
  assert.equal(needsCoaching.masteryTier, 'Needs Coaching');
});

test('collectOperatorDeliveryAndMoLogMetrics deduplicates deliveries across jobs, logs, and Odoo and counts MO start/stop', () => {
  const map = collectOperatorDeliveryAndMoLogMetrics({
    operators: [
      { id: 6, name: 'Onyango Bitcher Akulo', email: 'onyangoakulo@gmail.com' },
      { id: 5, name: 'Joel Ochango', email: 'joelochango22@gmail.com' },
    ],
    deliveryJobs: [
      { picking_id: 501, actor_name: 'Onyango Bitcher Akulo', actor_email: 'onyangoakulo@gmail.com', completed_at: '2026-11-26 10:00:00' },
    ],
    actionLogs: [
      // Same picking 501 logged by FIFO worker -> must NOT double-count
      { message: 'Odoo delivery validated in background FIFO', context_json: JSON.stringify({ pickingId: 501, actor: 'Onyango Bitcher Akulo', actorEmail: 'onyangoakulo@gmail.com' }), created_at: '2026-11-26 10:00:01' },
      // Distinct direct delivery 502
      { message: 'Odoo delivery validated', context_json: JSON.stringify({ pickingId: 502, actor: 'Onyango Bitcher Akulo', actorEmail: 'onyangoakulo@gmail.com' }), created_at: '2026-11-27 11:00:00' },
      // MO start, pause, finish events
      { message: 'Public Shop Floor: work order start', context_json: JSON.stringify({ moId: 901, operatorId: 6, operatorName: 'Onyango Bitcher Akulo' }), created_at: '2026-11-27 09:00:00' },
      { message: 'Public Shop Floor: work order pause', context_json: JSON.stringify({ moId: 901, operatorId: 6, operatorName: 'Onyango Bitcher Akulo' }), created_at: '2026-11-27 10:00:00' },
      { message: 'Shop Floor: work order start', context_json: JSON.stringify({ moId: 902, operatorId: 5, operatorName: 'Joel Ochango' }), created_at: '2026-11-27 10:15:00' },
      { message: 'Shop Floor: work order finish', context_json: JSON.stringify({ moId: 902, operatorId: 5, operatorName: 'Joel Ochango' }), created_at: '2026-11-27 12:15:00' },
    ],
    odooDeliveries: [
      { id: 501, name: 'WH/OUT/01001', origin: 'S04010', partnerName: 'Client A', dateDone: '2026-11-26 10:00:00', operatorOnline: 'Onyango Bitcher Akulo', userName: 'Admin', writeUserName: 'Admin' },
      // Picking 503 only attributed via Odoo operatorOnline field
      { id: 503, name: 'WH/OUT/01003', origin: 'S04012', partnerName: 'Client B', dateDone: '2026-11-27 14:00:00', operatorOnline: 'Joel Ochango', userName: 'Admin', writeUserName: 'Admin' },
    ],
  });

  const bitcher = map.get(6)!;
  assert.equal(bitcher.deliveriesValidated, 2); // 501 (deduped) + 502
  assert.equal(bitcher.appMoStarts, 1);
  assert.equal(bitcher.appMoPauses, 1);
  assert.equal(bitcher.appMoStops, 1);

  const joel = map.get(5)!;
  assert.equal(joel.deliveriesValidated, 1); // 503 from Odoo operatorOnline
  assert.equal(joel.appMoStarts, 1);
  assert.equal(joel.appMoFinishes, 1);
  assert.equal(joel.appMoStops, 1);
});

test('renderOperatorProfilePdf generates a valid PDF buffer and filename with MO start/stop and deliveries', async () => {
  const sampleProfile: OperatorProfileMetrics = {
    operator: { id: 6, name: 'Onyango Bitcher Akulo', jobTitle: 'Senior Operator', workEmail: 'onyangoakulo@gmail.com' },
    period: { start: '2026-11-12', end: '2026-11-18', expectedWorkdays: 6 },
    shopFloor: {
      sessionsCount: 8,
      moStartsCount: 8,
      moStopsCount: 8,
      moPausesCount: 3,
      moFinishesCount: 5,
      distinctMosWorkedCount: 5,
      workOrdersWorkedCount: 5,
      workOrdersCompletedCount: 4,
      totalProductionHours: 11.5,
      openTimersCount: 0,
      timerDisciplineRate: 100,
      workcenters: [
        { workcenterName: 'Table Saw Area', sessions: 5, hours: 7.5 },
        { workcenterName: 'Edge Banding Area', sessions: 3, hours: 4.0 },
      ],
      masteryScore: 89,
    },
    deliveries: {
      validatedCount: 3,
      recentDeliveries: [
        { date: '2026-11-18', pickingName: 'WH/OUT/01001', origin: 'S04010', customerName: 'ABONGO' },
      ],
      masteryScore: 75,
    },
    boardLog: {
      totalLogs: 5,
      totalSheets: 28,
      syncedLogs: 5,
      revertedLogs: 0,
      failedLogs: 0,
      clientMatchedLogs: 5,
      matchedClientActions: 1,
      completeMetadataLogs: 4,
      accuracyRate: 100,
      clientMatchRate: 100,
      metadataCompletenessRate: 80,
      masteryScore: 92,
      recentLogs: [
        { date: '2026-11-18', productName: '2700 * 1800 Particle 18mm', customerName: 'ABONGO', quantity: 5, status: 'synced' },
      ],
    },
    attendance: { daysAttended: 6, expectedWorkdays: 6, attendanceRate: 100, checkoutIntegrityRate: 100, overtimeHours: 1.5 },
    overallMasteryScore: 92,
    masteryTier: 'Master',
    strengths: ['Strong Shop Floor timer discipline (100%).'],
    recommendations: ['Maintain current Shop Floor and Board Log workflow standards.'],
  };

  const { pdf, filename } = await renderOperatorProfilePdf(sampleProfile);
  assert.ok(Buffer.isBuffer(pdf));
  assert.ok(pdf.length > 1000, 'PDF buffer should contain rendered content');
  assert.equal(pdf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.equal(filename, 'operator-profile-onyango-bitcher-akulo-2026-11-12-to-2026-11-18.pdf');
});
