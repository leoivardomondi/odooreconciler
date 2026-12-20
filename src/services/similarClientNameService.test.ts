import test from 'node:test';
import assert from 'node:assert/strict';
import { findSimilarClientPartners } from './similarClientNameService';

test('findSimilarClientPartners requires 2+ close name tokens OR a first-name phonetic/spelling variant (never matches on surname alone)', () => {
  const catalog = [
    { partnerId: 1, name: 'ALFONCE OKOTH' },
    { partnerId: 2, name: 'ALPHONCE OKOTH' },
    { partnerId: 3, name: 'ALPHONSE OKOT' },
    { partnerId: 10, name: 'ALPHONCE OTIENO' },
    { partnerId: 4, name: '[STAFF ONBOARDING] Michael Ochieng Okoth' },
    { partnerId: 5, name: 'JAMES OKOTH' },
    { partnerId: 6, name: 'Michael Ochieng Okoth' },
    { partnerId: 7, name: 'MIKE OKOTH' },
    { partnerId: 8, name: 'PETER OKOTH' },
    { partnerId: 9, name: 'TEDDY OKOTH' },
  ];

  const matches = findSimilarClientPartners({ partnerId: 1, name: 'ALFONCE OKOTH' }, catalog);
  const matchedNames = matches.map((m) => m.name);

  assert.deepEqual(matchedNames, ['ALPHONCE OKOTH', 'ALPHONSE OKOT', 'ALPHONCE OTIENO']);
});

test('findSimilarClientPartners still matches single-token names when phonetically or fuzzily close', () => {
  const catalog = [
    { partnerId: 10, name: 'ALFONCE' },
    { partnerId: 11, name: 'ALPHONCE' },
    { partnerId: 12, name: 'JAMES OKOTH' },
  ];

  const matches = findSimilarClientPartners({ partnerId: 10, name: 'ALFONCE' }, catalog);
  assert.deepEqual(matches.map((m) => m.name), ['ALPHONCE']);
});
