import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBoardIntakeChatterHtml,
  computeCumulativeBoardIntakeStatus,
} from '../src/services/boardIntakeSyncService';

test('Partial intake (5 of 15) shows balance 10, then second intake (10 more) totals 15 and marks All Received', () => {
  // 1st delivery: 5 logged out of 15 expected
  const first = computeCumulativeBoardIntakeStatus({
    qtyNeeded: 15,
    qtyLoggedNow: 5,
    priorLoggedQty: 0,
    odooQtyReserved: 0,
  });
  assert.equal(first.priorSupplied, 0);
  assert.equal(first.totalSupplied, 5);
  assert.equal(first.balanceRemaining, 10);
  assert.equal(first.allReceived, false);

  const firstHtml = buildBoardIntakeChatterHtml({
    customerName: 'Test Client',
    productName: 'White Particle 18mm',
    quantity: 5,
    moName: 'WH/MO/07001',
    qtyNeeded: 15,
    previouslyLogged: first.priorSupplied > 0 ? first.priorSupplied : null,
    totalReceived: first.totalSupplied,
    balanceRemaining: first.balanceRemaining,
  });
  assert.match(firstHtml, /10 sheets needed/i);
  assert.match(firstHtml, /PARTIAL INTAKE/i);

  // 2nd delivery: 10 logged later (even if Odoo qtyReserved is still 0!)
  const second = computeCumulativeBoardIntakeStatus({
    qtyNeeded: 15,
    qtyLoggedNow: 10,
    priorLoggedQty: 5,
    odooQtyReserved: 0,
  });
  assert.equal(second.priorSupplied, 5);
  assert.equal(second.totalSupplied, 15);
  assert.equal(second.balanceRemaining, 0);
  assert.equal(second.allReceived, true);
  assert.equal(second.isCompletionOfPartial, true);

  const secondHtml = buildBoardIntakeChatterHtml({
    customerName: 'Test Client',
    productName: 'White Particle 18mm',
    quantity: 10,
    moName: 'WH/MO/07001',
    qtyNeeded: 15,
    previouslyLogged: second.priorSupplied,
    totalReceived: second.totalSupplied,
    balanceRemaining: second.balanceRemaining,
  });
  assert.match(secondHtml, /Previously Logged:.*5 sheets/i);
  assert.match(secondHtml, /Total Received So Far:.*15 \/ 15 sheets/i);
  assert.match(secondHtml, /0 sheets \(All Received\)/i);
  assert.match(secondHtml, /ALL RECEIVED \(COMPLETE INTAKE\)/i);
  assert.match(secondHtml, /5 previously logged \+ 10 logged now = 15 of 15 sheets received/i);
});
