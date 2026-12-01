import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClientBoardBalanceReport,
  computeBoardsUsedForProcess,
  BoardIntakeLedgerRow,
  BoardUsageLedgerRow,
} from '../src/services/clientBoardBalanceService';
import {
  createBoardBalancePinToken,
  verifyBoardBalancePinToken,
} from '../src/routes/boardBalances';

test('computeBoardsUsedForProcess handles closed, loaded, partial, and no-backorder MOs', () => {
  assert.equal(
    computeBoardsUsedForProcess({
      qty_needed: 10,
      qty_reserved: 0,
      qty_missing: 10,
      status: 'loaded',
      is_mo_closed: 1,
      no_backorder_closed: 0,
    }),
    10,
  );
  assert.equal(
    computeBoardsUsedForProcess({
      qty_needed: 10,
      qty_reserved: 4,
      qty_missing: 6,
      status: 'pending',
      is_mo_closed: 0,
      no_backorder_closed: 0,
    }),
    4,
  );
  assert.equal(
    computeBoardsUsedForProcess({
      qty_needed: 10,
      qty_reserved: 7,
      qty_missing: 3,
      status: 'loaded',
      is_mo_closed: 1,
      no_backorder_closed: 1,
    }),
    7,
  );
});

test('buildClientBoardBalanceReport computes per-client & per-board balances with Sales Order history', () => {
  const intakeRows: BoardIntakeLedgerRow[] = [
    {
      id: 'in-1',
      product_id: 101,
      product_name: 'White Particle 18mm',
      partner_id: 50,
      customer_name: 'Acme Interiors',
      quantity: 20,
      actor_name: 'Gate Clerk',
      vehicle_registration: 'KDA 123A',
      arrival_date: '2026-11-28',
      arrival_time: '09:30',
      gate: 'Main Gate',
      is_purchase: 0,
      purchase_order_reference: null,
      status: 'synced',
      reverted_at: null,
      created_at: '2026-11-28 06:30:00',
      synced_at: '2026-11-28 06:31:00',
    },
    {
      id: 'in-reverted',
      product_id: 101,
      product_name: 'White Particle 18mm',
      partner_id: 50,
      customer_name: 'Acme Interiors',
      quantity: 99,
      actor_name: 'Gate Clerk',
      vehicle_registration: null,
      arrival_date: '2026-11-28',
      arrival_time: '10:00',
      gate: null,
      is_purchase: 0,
      purchase_order_reference: null,
      status: 'reverted',
      reverted_at: '2026-11-28 07:05:00',
      created_at: '2026-11-28 07:00:00',
      synced_at: null,
    },
    {
      id: 'in-pending-match',
      product_id: 101,
      product_name: 'White Particle 18mm',
      partner_id: 0,
      customer_name: 'Pending Client Matching',
      quantity: 10,
      actor_name: 'Gate Clerk',
      vehicle_registration: null,
      arrival_date: '2026-11-28',
      arrival_time: '11:00',
      gate: null,
      is_purchase: 0,
      purchase_order_reference: null,
      status: 'pending',
      reverted_at: null,
      created_at: '2026-11-28 08:00:00',
      synced_at: null,
    },
  ];

  const usageRows: BoardUsageLedgerRow[] = [
    {
      id: 'u-1',
      mo_id: 9001,
      mo_name: 'WH/MO/06801',
      origin: 'S01234',
      partner_id: 50,
      partner_name: 'Acme Interiors',
      product_id: 101,
      product_name: 'White Particle 18mm',
      qty_needed: 12,
      qty_reserved: 12,
      qty_missing: 0,
      status: 'loaded',
      loaded_at: '2026-11-29 09:00:00',
      loaded_by: 'Operator A',
      is_mo_closed: 1,
      no_backorder_closed: 0,
      created_at: '2026-11-28 08:00:00',
      updated_at: '2026-11-29 09:00:00',
    },
    {
      id: 'u-2',
      mo_id: 9002,
      mo_name: 'WH/MO/06802',
      origin: 'S01299',
      partner_id: 60,
      partner_name: 'Beta Builders',
      product_id: 202,
      product_name: 'Dark Grey Particle 18mm',
      qty_needed: 5,
      qty_reserved: 5,
      qty_missing: 0,
      status: 'loaded',
      loaded_at: '2026-11-30 10:00:00',
      loaded_by: 'Operator B',
      is_mo_closed: 0,
      no_backorder_closed: 0,
      created_at: '2026-11-30 09:00:00',
      updated_at: '2026-11-30 10:00:00',
    },
  ];

  const report = buildClientBoardBalanceReport(intakeRows, usageRows, '2026-12-01T12:00:00Z');
  assert.equal(report.summary.totalClients, 2);
  assert.equal(report.summary.totalBoardsIn, 20);
  assert.equal(report.summary.totalBoardsUsed, 17);
  assert.equal(report.summary.netBalance, 3);
  assert.equal(report.summary.clientsWithPositiveBalance, 1);
  assert.equal(report.summary.clientsWithDeficit, 1);

  const acme = report.clients.find((c) => c.partnerId === 50);
  assert.ok(acme);
  assert.equal(acme.totalIn, 20);
  assert.equal(acme.totalUsed, 12);
  assert.equal(acme.balance, 8);
  assert.deepEqual(acme.salesOrderNames, ['S01234']);
  assert.equal(acme.salesOrderHistory[0].moName, 'WH/MO/06801');
  assert.equal(acme.products[0].balance, 8);

  const beta = report.clients.find((c) => c.partnerId === 60);
  assert.ok(beta);
  assert.equal(beta.balance, -5);
  assert.deepEqual(beta.salesOrderNames, ['S01299']);
});

test('Board balance PIN session tokens verify valid tokens and reject tampered or expired tokens', () => {
  const now = Date.parse('2026-12-01T21:00:00Z');
  const token = createBoardBalancePinToken({ id: 42, name: 'Jane Doe', workEmail: 'jane@urbanvibeinteriordesign.co.ke' }, now);

  const verified = verifyBoardBalancePinToken(token, now + 5 * 60 * 1000);
  assert.ok(verified);
  assert.equal(verified.operatorId, 42);
  assert.equal(verified.operatorName, 'Jane Doe');

  // Tampered signature rejected
  assert.equal(verifyBoardBalancePinToken(`${token}x`, now + 1000), null);

  // Expired after 30 minutes rejected
  assert.equal(verifyBoardBalancePinToken(token, now + 31 * 60 * 1000), null);
});
