import { test } from 'node:test';
import assert from 'node:assert/strict';
import globalSecurity from '../../src/middlewares/globalSecurity';

const strapi: any = { log: { info: () => {}, warn: () => {} } };

const runRequest = async (url: string, presetCacheControl?: string) => {
  const headers: Record<string, string> = {};
  const ctx: any = {
    request: { url },
    query: {},
    state: { accessControlExecuted: true },
    response: { status: 200, get: (name: string) => headers[name] ?? '' },
    set: (name: string, value: string) => {
      headers[name] = value;
    },
  };
  await globalSecurity({}, { strapi })(ctx, async () => {
    if (presetCacheControl) headers['Cache-Control'] = presetCacheControl;
  });
  return headers['Cache-Control'];
};

test('API answers are not cached', async () => {
  assert.equal(await runRequest('/api/operations'), 'no-store');
});

test('an endpoint that sets its own caching keeps it', async () => {
  assert.equal(await runRequest('/api/map-snapshots/1', 'private, max-age=86400'), 'private, max-age=86400');
});

test('requests outside the API are left alone', async () => {
  assert.equal(await runRequest('/uploads/logo.png'), undefined);
});
