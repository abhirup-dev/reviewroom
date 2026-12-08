import { expect, mock, test } from 'bun:test';
import { Hono } from 'hono';
import { reviewRoutes } from './proxy.ts';

const id = '0123456789ab';
const route = '/r/' + id;

test('the review zone redirects to its canonical path and only looks up valid routes', async () => {
  const review = mock(async (_id: string) => null);
  const app = new Hono().route('/', reviewRoutes(review));
  const redirect = await app.request(route + '?walkthrough');
  expect([redirect.status, redirect.headers.get('location')]).toEqual([302, route + '/?walkthrough']);
  expect((await app.request('/r/invalid/api/state')).status).toBe(404);
  expect((await app.request('/r/%30' + id.slice(1) + '/api/state')).status).toBe(404);
  expect(review).not.toHaveBeenCalled();
  expect((await app.request(route + '/api/state')).status).toBe(404);
  expect(review).toHaveBeenCalledWith(id);
});
