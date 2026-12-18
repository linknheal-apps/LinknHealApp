import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldSkipRoadmap } from './lab.mjs';

test('shouldSkipRoadmap returns true for exit codes 4 and 5', () => {
  assert.equal(shouldSkipRoadmap(4), true);
  assert.equal(shouldSkipRoadmap(5), true);
});

test('shouldSkipRoadmap returns false for 0, 1, 2, 3, and undefined', () => {
  for (const code of [0, 1, 2, 3, undefined]) {
    assert.equal(shouldSkipRoadmap(code), false);
  }
});
