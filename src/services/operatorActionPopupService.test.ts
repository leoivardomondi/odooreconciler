import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOperatorActionPopupsFromData,
  isEligibleForOperatorPopups,
  selectNextOperatorActionPopup,
} from './operatorActionPopupService';

test('operatorActionPopupService - rotating one-at-a-time operator popups', async (t) => {
  await t.test('builds all 3 popup categories when unmatched logs, unlogged boards, and undone MOs exist', () => {
    const popups = buildOperatorActionPopupsFromData({
      surface: 'public',
      unmatchedLogs: [
        {
          id: 'log-1',
          product_name: 'White Particle 18mm',
          quantity: 6,
          customer_name: 'Pending Client Matching',
          arrival_date: '2026-11-27',
          created_at: '2026-11-27 10:00:00',
          actor_name: 'Joel Ochango',
          gate: 'Gate 1',
          vehicle_registration: 'KDA 123A',
        },
      ],
      pendingBoards: [
        {
          mo_id: 101,
          mo_name: 'WH/MO/06680',
          origin: 'S04010',
          partner_name: 'Client Alpha',
          product_name: 'Dark Grey MDF 18mm',
          qty_missing: 4,
          qty_needed: 4,
          is_mo_closed: 1,
          last_synced_at: '2026-11-26T08:00:00.000Z',
        },
      ],
      workOrders: [
        {
          moId: 201,
          moName: 'WH/MO/06675',
          clientName: 'Client Beta',
          productName: 'Cutting Beech 18mm',
          area: 'Table Saw Area',
          state: 'progress',
          isOverdue: true,
          overdueDays: 2,
        },
        {
          // Same MO second WO should be deduplicated
          moId: 201,
          moName: 'WH/MO/06675',
          clientName: 'Client Beta',
          productName: 'Edge Banding Beech 18mm',
          area: 'Edge Banding Area',
          state: 'ready',
          isOverdue: false,
        },
        {
          // Done MO must be ignored
          moId: 202,
          moName: 'WH/MO/06676',
          clientName: 'Client Done',
          productName: 'Cutting White 18mm',
          state: 'done',
        },
      ],
      nowMs: Date.parse('2026-11-28T12:00:00.000Z'),
    });

    assert.deepEqual(
      popups.map((p) => p.id),
      ['match_unmatched_boards', 'log_overdue_boards', 'undone_manufacturings'],
    );
    assert.equal(popups[0].actionUrl, '/public/board-logs?supply=pending');
    assert.equal(popups[1].urgentCount, 1);
    assert.equal(popups[1].actionUrl, '/shop-floor/boards');
    assert.equal(popups[2].count, 1); // deduplicated MO 201, excluded done MO 202
    assert.equal(popups[2].urgentCount, 1);
    assert.equal(popups[2].items[0].badge, '2d Overdue');
  });

  await t.test('rotates strictly one popup per access and wraps around cleanly', () => {
    const popups = buildOperatorActionPopupsFromData({
      surface: 'authenticated',
      unmatchedLogs: [
        { id: '1', product_name: 'White 18mm', quantity: 2, customer_name: 'Pending Client Matching', arrival_date: '2026-11-28', created_at: '2026-11-28 08:00:00', actor_name: 'Joel', gate: null, vehicle_registration: null },
      ],
      pendingBoards: [
        { mo_id: 10, mo_name: 'WH/MO/10', partner_name: 'Client A', product_name: 'MDF 18mm', qty_missing: 3, qty_needed: 3, is_mo_closed: 0, last_synced_at: '2026-11-28T07:00:00Z' },
      ],
      workOrders: [
        { moId: 20, moName: 'WH/MO/20', clientName: 'Client B', productName: 'Cutting 18mm', state: 'ready' },
      ],
    });

    const visit1 = selectNextOperatorActionPopup(popups, null);
    assert.equal(visit1.popup?.id, 'match_unmatched_boards');
    assert.equal(visit1.position, 1);
    assert.equal(visit1.total, 3);

    const visit2 = selectNextOperatorActionPopup(popups, visit1.popup!.id);
    assert.equal(visit2.popup?.id, 'log_overdue_boards');
    assert.equal(visit2.position, 2);

    const visit3 = selectNextOperatorActionPopup(popups, visit2.popup!.id);
    assert.equal(visit3.popup?.id, 'undone_manufacturings');
    assert.equal(visit3.position, 3);

    const visit4 = selectNextOperatorActionPopup(popups, visit3.popup!.id);
    assert.equal(visit4.popup?.id, 'match_unmatched_boards');
    assert.equal(visit4.position, 1);
  });

  await t.test('skips empty categories smoothly during rotation', () => {
    const popups = buildOperatorActionPopupsFromData({
      surface: 'authenticated',
      unmatchedLogs: [
        { id: '1', product_name: 'White 18mm', quantity: 2, customer_name: 'Pending Client Matching', arrival_date: '2026-11-28', created_at: '2026-11-28 08:00:00', actor_name: 'Joel', gate: null, vehicle_registration: null },
      ],
      pendingBoards: [], // empty -> should be skipped
      workOrders: [
        { moId: 20, moName: 'WH/MO/20', clientName: 'Client B', productName: 'Cutting 18mm', state: 'progress' },
      ],
    });

    const afterFirst = selectNextOperatorActionPopup(popups, 'match_unmatched_boards');
    assert.equal(afterFirst.popup?.id, 'undone_manufacturings');
    assert.equal(afterFirst.total, 2);

    const afterSecond = selectNextOperatorActionPopup(popups, 'undone_manufacturings');
    assert.equal(afterSecond.popup?.id, 'match_unmatched_boards');
  });

  await t.test('excludes board-log popups when excludeBoardLogs is true (e.g. Janet Awino Amollo)', () => {
    const popups = buildOperatorActionPopupsFromData({
      surface: 'authenticated',
      excludeBoardLogs: true,
      unmatchedLogs: [
        { id: '1', product_name: 'White 18mm', quantity: 2, customer_name: 'Pending Client Matching', arrival_date: '2026-11-28', created_at: '2026-11-28 08:00:00', actor_name: 'Joel', gate: null, vehicle_registration: null },
      ],
      pendingBoards: [
        { mo_id: 10, mo_name: 'WH/MO/10', partner_name: 'Client A', product_name: 'MDF 18mm', qty_missing: 3, qty_needed: 3 },
      ],
      workOrders: [
        { moId: 20, moName: 'WH/MO/20', clientName: 'Client B', productName: 'Cutting 18mm', state: 'progress' },
      ],
    });

    assert.deepEqual(popups.map((p) => p.id), ['undone_manufacturings']);
  });

  await t.test('isEligibleForOperatorPopups allows shop-floor operators and blocks finance/directors', () => {
    assert.equal(
      isEligibleForOperatorPopups({ email: 'joelochango22@gmail.com', role: 'user', apps: ['shop-floor'] } as any),
      true,
    );
    assert.equal(
      isEligibleForOperatorPopups({ email: 'charles@urbanvibeinteriordesign.co.ke', role: 'finance', apps: ['shop-floor'] } as any),
      false,
    );
    assert.equal(
      isEligibleForOperatorPopups({ email: 'raphael@urbanvibeinteriordesign.co.ke', role: 'admin', apps: ['shop-floor-admin'] } as any),
      false,
    );
  });
});
