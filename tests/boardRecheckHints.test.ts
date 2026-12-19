import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBoardRecheckHints } from '../src/services/boardProductClassifier';

test('Flags Recheck Type when client expects Light Grey MDF 18mm but operator logs Light Grey Particle 18mm', () => {
  const res = computeBoardRecheckHints({
    expectedRequirements: [
      { key: 'mo1:p1', partnerId: 10, clientName: 'Client A', productId: 101, productName: 'Light Grey MDF 18mm' },
    ],
    loggedBoards: [
      { id: 'log1', partnerId: 10, clientName: 'Client A', productId: 202, productName: 'Light Grey Particle 18mm' },
    ],
  });

  assert.equal(res.byExpectedKey['mo1:p1']?.badge, 'Recheck Type');
  assert.equal(res.byLogId['log1']?.badge, 'Recheck Type');
});

test('Flags Recheck Color when client expects Light Grey MDF 18mm but operator logs White MDF 18mm', () => {
  const res = computeBoardRecheckHints({
    expectedRequirements: [
      { key: 'mo1:p1', partnerId: 10, clientName: 'Client A', productId: 101, productName: 'Light Grey MDF 18mm' },
    ],
    loggedBoards: [
      { id: 'log2', partnerId: 10, clientName: 'Client A', productId: 303, productName: 'White MDF 18mm' },
    ],
  });

  assert.equal(res.byExpectedKey['mo1:p1']?.badge, 'Recheck Color');
  assert.equal(res.byLogId['log2']?.badge, 'Recheck Color');
});

test('Does NOT flag when BOTH boards are expected for that client', () => {
  const res = computeBoardRecheckHints({
    expectedRequirements: [
      { key: 'mo1:p1', partnerId: 10, clientName: 'Client A', productId: 101, productName: 'Light Grey MDF 18mm' },
      { key: 'mo1:p2', partnerId: 10, clientName: 'Client A', productId: 202, productName: 'Light Grey Particle 18mm' },
    ],
    loggedBoards: [
      { id: 'log1', partnerId: 10, clientName: 'Client A', productId: 202, productName: 'Light Grey Particle 18mm' },
    ],
  });

  assert.equal(res.byExpectedKey['mo1:p1'], undefined);
  assert.equal(res.byLogId['log1'], undefined);
});
