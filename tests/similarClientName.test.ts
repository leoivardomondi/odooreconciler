import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findSimilarClientPartners,
  normalizePhoneticToken,
} from '../src/services/similarClientNameService';

test('normalizePhoneticToken collapses Alphonse / Alphonce / Alfonce and common variants', () => {
  assert.equal(normalizePhoneticToken('Alphonse'), normalizePhoneticToken('Alphonce'));
  assert.equal(normalizePhoneticToken('Alphonse'), normalizePhoneticToken('Alfonce'));
  assert.equal(normalizePhoneticToken('Catherine'), normalizePhoneticToken('Katherine'));
  assert.equal(normalizePhoneticToken('Brian'), normalizePhoneticToken('Bryan'));
  assert.equal(normalizePhoneticToken('Philip'), normalizePhoneticToken('Phillip'));
});

test('findSimilarClientPartners catches similar names like Alphonse vs Alphonce / Alfonce and ignores unrelated clients', () => {
  const catalog = [
    { partnerId: 1, name: 'Alphonse Ochieng', phone: '0700111111' },
    { partnerId: 2, name: 'Alphonce Otieno', phone: '0700222222' },
    { partnerId: 3, name: 'Alfonce Mwangi', phone: '0700333333' },
    { partnerId: 4, name: 'ARTEC INTERIORS', phone: '0700444444' },
    { partnerId: 5, name: 'Urban Interiors Ltd', phone: '0700555555' },
  ];

  const similar = findSimilarClientPartners({ partnerId: 1, name: 'Alphonse Ochieng' }, catalog);
  const matchedIds = similar.map((m) => m.partnerId).sort((a, b) => a - b);
  assert.deepEqual(matchedIds, [2, 3]);

  // Stopword-only overlap ("Interiors") must NOT trigger false positive
  const artecSimilar = findSimilarClientPartners({ partnerId: 4, name: 'ARTEC INTERIORS' }, catalog);
  assert.equal(artecSimilar.length, 0);
});
