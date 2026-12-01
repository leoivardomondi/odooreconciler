import test from 'node:test';
import assert from 'node:assert/strict';
import { getEatScheduledPriority, isEatWorkHours } from '../src/services/odooClient';
import { getBoardIntakeEntryPriority } from '../src/services/boardIntakeSyncService';

const EAT = 'Africa/Nairobi';

test('EAT work hours: Mon-Fri 08:00-16:59 EAT are work hours', () => {
  // Wednesday 2026-12-02 08:00 EAT = 05:00 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-02T05:00:00Z'), EAT), true);
  // Wednesday 2026-12-02 10:30 EAT = 07:30 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-02T07:30:00Z'), EAT), true);
  // Wednesday 2026-12-02 16:59 EAT = 13:59 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-02T13:59:00Z'), EAT), true);
});

test('EAT night hours: Mon-Fri before 08:00 and from 17:00 EAT are off-hours', () => {
  // Wednesday 2026-12-02 07:59 EAT = 04:59 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-02T04:59:00Z'), EAT), false);
  // Wednesday 2026-12-02 17:00 EAT = 14:00 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-02T14:00:00Z'), EAT), false);
  // Thursday 2026-12-03 02:00 EAT = 2026-12-02 23:00 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-02T23:00:00Z'), EAT), false);
});

test('EAT weekend hours: Sat 08:00-14:59 EAT are work hours; Sat >=15:00 & Sun are off-hours', () => {
  // Saturday 2026-12-05 07:59 EAT = 04:59 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-05T04:59:00Z'), EAT), false);
  // Saturday 2026-12-05 11:00 EAT = 08:00 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-05T08:00:00Z'), EAT), true);
  // Saturday 2026-12-05 15:00 EAT = 12:00 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-05T12:00:00Z'), EAT), false);
  // Sunday 2026-12-06 11:00 EAT = 08:00 UTC
  assert.equal(isEatWorkHours(new Date('2026-12-06T08:00:00Z'), EAT), false);
});

test('EAT scheduled priorities flip cleanly between work hours and night', () => {
  const workdayNoonEat = new Date('2026-12-02T09:00:00Z'); // Wed 12:00 EAT
  const nightEat = new Date('2026-12-02T19:00:00Z'); // Wed 22:00 EAT

  // Work hours EAT: Confirmed PO / Job Summary is HIGH, PO Bill scheduler is BACKGROUND
  assert.equal(getEatScheduledPriority('work_hours_high', workdayNoonEat, EAT), 'high');
  assert.equal(getEatScheduledPriority('night_high', workdayNoonEat, EAT), 'background');

  // Night EAT: PO Bill scheduler is HIGH, periodic Job Summary polling is BACKGROUND
  assert.equal(getEatScheduledPriority('work_hours_high', nightEat, EAT), 'background');
  assert.equal(getEatScheduledPriority('night_high', nightEat, EAT), 'high');
});

test('Board intake logs run high for pending/stale and escalate failed retries at 5 mins', () => {
  const now = Date.parse('2026-12-02T10:10:00Z');

  // Fresh pending log -> high immediately
  assert.equal(
    getBoardIntakeEntryPriority(
      { status: 'pending', retry_count: 0, created_at: '2026-12-02 10:09:30', matched_at: null },
      now,
    ),
    'high',
  );

  // First retry within 2 minutes -> background (doesn't interrupt active PO/JS work)
  assert.equal(
    getBoardIntakeEntryPriority(
      { status: 'failed', retry_count: 1, created_at: '2026-12-02 10:08:00', matched_at: null },
      now,
    ),
    'background',
  );

  // Waiting >= 5 minutes -> escalates to high so it never starves past 5-30m SLA
  assert.equal(
    getBoardIntakeEntryPriority(
      { status: 'failed', retry_count: 1, created_at: '2026-12-02 10:05:00', matched_at: null },
      now,
    ),
    'high',
  );

  // Second retry -> escalates to high immediately
  assert.equal(
    getBoardIntakeEntryPriority(
      { status: 'failed', retry_count: 2, created_at: '2026-12-02 10:08:30', matched_at: null },
      now,
    ),
    'high',
  );
});
