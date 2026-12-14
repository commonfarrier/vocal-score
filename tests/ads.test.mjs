import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldShowInterstitial } from '../js/ads.js';

test('a full-screen ad shows on every 3rd recording, never for ad-free users', () => {
  const shown = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => shouldShowInterstitial(n, false));
  assert.deepEqual(shown, [3, 6, 9]);
  assert.equal(shouldShowInterstitial(3, true), false);
  assert.equal(shouldShowInterstitial(0, false), false);
});
