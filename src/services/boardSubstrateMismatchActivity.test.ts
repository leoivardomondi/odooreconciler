import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findSubstrateMismatchCandidatesForClient,
  doesSaleOrderLinesMatchSubstrateMismatch,
} from './boardIntakeSyncService';

test('findSubstrateMismatchCandidatesForClient detects Beech Particle expected vs Beech MDF logged on that exact SO', () => {
  const candidates = findSubstrateMismatchCandidatesForClient({
    loggedBoardName: 'Beech MDF 18mm',
    pendingProcesses: [
      { origin: 'S04250', mo_name: 'WH/MO/07300', product_name: 'Beech Particle 18mm', qty_needed: 6, qty_missing: 6 },
    ],
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].soName, 'S04250');
  assert.equal(candidates[0].expectedBoard, 'Beech Particle 18mm');
  assert.equal(candidates[0].loggedBoard, 'Beech MDF 18mm');
  assert.equal(candidates[0].qtyNeeded, 6);
});

test('findSubstrateMismatchCandidatesForClient skips when the SO expects BOTH Beech Particle and Beech MDF, or when colors differ', () => {
  const bothExpected = findSubstrateMismatchCandidatesForClient({
    loggedBoardName: 'Beech MDF 18mm',
    pendingProcesses: [
      { origin: 'S04250', mo_name: 'WH/MO/07300', product_name: 'Beech Particle 18mm', qty_needed: 6, qty_missing: 6 },
      { origin: 'S04250', mo_name: 'WH/MO/07301', product_name: 'Beech MDF 18mm', qty_needed: 4, qty_missing: 4 },
    ],
  });
  assert.equal(bothExpected.length, 0);

  const differentColor = findSubstrateMismatchCandidatesForClient({
    loggedBoardName: 'White MDF 18mm',
    pendingProcesses: [
      { origin: 'S04250', mo_name: 'WH/MO/07300', product_name: 'Beech Particle 18mm', qty_needed: 6, qty_missing: 6 },
    ],
  });
  assert.equal(differentColor.length, 0);
});

test('doesSaleOrderLinesMatchSubstrateMismatch verifies the SO order lines match Beech Particle and do not already have Beech MDF', () => {
  assert.equal(
    doesSaleOrderLinesMatchSubstrateMismatch(
      [
        { product_id: [101, 'Cutting Beech Particle 18mm'], name: 'Cutting Beech Particle 18mm', display_type: false },
        { product_id: [102, 'Edge Banding Service Beech 1mm'], name: 'Edge Banding Service Beech 1mm', display_type: false },
      ],
      'Beech Particle 18mm',
      'Beech MDF 18mm',
    ),
    true,
  );

  // Already edited to Beech MDF -> do not alert
  assert.equal(
    doesSaleOrderLinesMatchSubstrateMismatch(
      [
        { product_id: [101, 'Cutting Beech Particle 18mm'], name: 'Cutting Beech Particle 18mm', display_type: false },
        { product_id: [103, 'Cutting Beech MDF 18mm'], name: 'Cutting Beech MDF 18mm', display_type: false },
      ],
      'Beech Particle 18mm',
      'Beech MDF 18mm',
    ),
    false,
  );
});
