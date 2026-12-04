import test from 'node:test';
import assert from 'node:assert/strict';
import { getForceCloseOverdueOrders, isOverdueOrOldWorkOrder } from '../src/routes/shopFloor';

test('isOverdueOrOldWorkOrder detects overdue and >48h unfinished MOs and ignores done/fresh MOs', () => {
  const now = Date.parse('2026-12-04T19:00:00Z');

  // Explicitly overdue unfinished MO -> true
  assert.equal(
    isOverdueOrOldWorkOrder({ id: 1, state: 'ready', isOverdue: true, dateStart: '2026-12-04 12:00:00' }, now),
    true,
  );

  // Older than 48 hours and unfinished -> true
  assert.equal(
    isOverdueOrOldWorkOrder({ id: 2, state: 'progress', isOverdue: false, dateStart: '2026-12-01 10:00:00' }, now),
    true,
  );

  // Fresh today and not overdue -> false
  assert.equal(
    isOverdueOrOldWorkOrder({ id: 3, state: 'ready', isOverdue: false, dateStart: '2026-12-04 15:00:00' }, now),
    false,
  );

  // Completed MO (even if old) -> false
  assert.equal(
    isOverdueOrOldWorkOrder({ id: 4, state: 'done', isOverdue: true, dateStart: '2026-11-20 08:00:00' }, now),
    false,
  );
});

test('getForceCloseOverdueOrders returns oldest overdue/old MOs first', () => {
  const now = Date.parse('2026-12-04T19:00:00Z');
  const orders = [
    { id: 10, name: 'WH/MO/010', state: 'ready', isOverdue: false, dateStart: '2026-12-04 14:00:00' },
    { id: 11, name: 'WH/MO/011', state: 'progress', isOverdue: true, dateStart: '2026-12-02 09:00:00' },
    { id: 12, name: 'WH/MO/012', state: 'ready', isOverdue: false, dateStart: '2026-11-28 08:00:00' },
    { id: 13, name: 'WH/MO/013', state: 'done', isOverdue: true, dateStart: '2026-11-25 08:00:00' },
  ];

  const overdue = getForceCloseOverdueOrders(orders, now);
  assert.deepEqual(overdue.map((o) => o.id), [12, 11]);
});
