import test from 'node:test';
import assert from 'node:assert/strict';
import { groupWorkOrdersByAreaAndClient } from '../src/routes/shopFloor';

test('groupWorkOrdersByAreaAndClient arranges 2+ Sales Orders for a client into JOB A and JOB B', () => {
  const workOrders = [
    { id: 1, name: 'WH/MO/001', origin: 'S01289', client: 'Aggrey Alusiola', area: 'Table Saw Area', state: 'ready', stockStatus: 'ready', qty: 5 },
    { id: 2, name: 'WH/MO/002', origin: 'S01234', client: 'Aggrey Alusiola', area: 'Table Saw Area', state: 'progress', stockStatus: 'ready', qty: 8 },
    { id: 3, name: 'WH/MO/003', origin: 'S01289', client: 'Aggrey Alusiola', area: 'Table Saw Area', state: 'paused', stockStatus: 'ready', qty: 4 },
    { id: 4, name: 'WH/MO/004', origin: 'S01234', client: 'Aggrey Alusiola', area: 'Table Saw Area', state: 'ready', stockStatus: 'ready', qty: 2 },
    { id: 5, name: 'WH/MO/005', origin: 'S01500', client: 'Single SO Client', area: 'Table Saw Area', state: 'ready', stockStatus: 'ready', qty: 6 },
  ];

  const areas = groupWorkOrdersByAreaAndClient(workOrders);
  const tableSaw = areas.find((a) => a.areaName === 'Table Saw Area');
  assert.ok(tableSaw);

  const multi = tableSaw.clientGroups.find((cg) => cg.clientName === 'Aggrey Alusiola');
  assert.ok(multi);
  assert.equal(multi.hasMultipleJobs, true);
  assert.equal(multi.jobGroups.length, 2);

  // Sorted ascending by SO: S01234 -> JOB A, S01289 -> JOB B
  assert.equal(multi.jobGroups[0].jobLabel, 'JOB A');
  assert.equal(multi.jobGroups[0].salesOrder, 'S01234');
  assert.equal(multi.jobGroups[0].totalOrders, 2);
  assert.equal(multi.jobGroups[0].totalQuantity, 10);

  assert.equal(multi.jobGroups[1].jobLabel, 'JOB B');
  assert.equal(multi.jobGroups[1].salesOrder, 'S01289');
  assert.equal(multi.jobGroups[1].totalOrders, 2);
  assert.equal(multi.jobGroups[1].totalQuantity, 9);

  // Flattened workOrders are arranged JOB A first, then JOB B
  assert.deepEqual(
    multi.workOrders.map((w) => w.jobLabel),
    ['JOB A', 'JOB A', 'JOB B', 'JOB B'],
  );

  // Single Sales Order client has no JOB A/B clutter
  const single = tableSaw.clientGroups.find((cg) => cg.clientName === 'Single SO Client');
  assert.ok(single);
  assert.equal(single.hasMultipleJobs, false);
  assert.equal(single.jobGroups.length, 1);
  assert.equal(single.jobGroups[0].jobLabel, null);
});
