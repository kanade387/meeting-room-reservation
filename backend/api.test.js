import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initializeDatabase, openDatabase } from '../database/connection.js';
import { seedDemoData } from '../database/demo-data.js';
import { liveApi } from '../frontend/api.js';
import { createRequestHandler } from './app.js';

const sameOrigin = 'http://localhost';
const accounts = {
  user: { username: 'demo-user', password: 'demo123', role: 'user' },
  admin: { username: 'demo-admin', password: 'demo123', role: 'admin' },
};

function createClient(address) {
  let cookie;
  return (path, { method = 'GET', body, headers = {} } = {}) => new Promise((resolve, reject) => {
    const transport = typeof address === 'string'
      ? { socketPath: address }
      : { host: address.address, port: address.port };
    const req = request({
      ...transport, path, method,
      headers: {
        Host: 'localhost',
        ...(method === 'GET' ? {} : { Origin: sameOrigin }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
    }, (response) => {
      const setCookie = response.headers['set-cookie']?.[0];
      if (setCookie) cookie = setCookie.split(';', 1)[0];
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({
        status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString(),
      }));
    });
    req.setTimeout(4000, () => req.destroy(new Error('HTTP request timed out')));
    req.on('error', reject);
    req.end(body);
  });
}

test('frontend API client completes approval, rejection and cancellation over HTTP with SQLite', { timeout: 12000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'meeting-room-http-'));
  const databasePath = join(directory, 'test.sqlite');
  const db = openDatabase(databasePath);
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(databasePath, { force: true });
    rmdirSync(directory);
  });
  initializeDatabase(db);
  seedDemoData(db);

  server = createServer(createRequestHandler(db));
  const address = process.platform === 'win32' ? `\\\\.\\pipe\\meeting-room-test-${randomUUID()}`
    : { host: '127.0.0.1', port: 0 };
  server.listen(address);
  await once(server, 'listening');

  const user = createClient(server.address());
  const admin = createClient(server.address());
  const visitor = createClient(server.address());
  const context = new AsyncLocalStorage();
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    const reply = await context.getStore()(path, options);
    return new Response(reply.status === 204 ? null : reply.text, { status: reply.status });
  });
  const asUser = (action) => context.run(user, action);
  const asAdmin = (action) => context.run(admin, action);

  assert.equal((await visitor('/')).status, 200);
  for (const asset of ['/styles.css', '/app.js', '/api.js', '/demo.js']) {
    assert.equal((await visitor(asset)).status, 200);
  }
  assert.equal(JSON.parse((await visitor('/api/health')).text).data.status, 'ok');
  assert.equal((await visitor('/api/rooms')).status, 401);
  assert.equal((await visitor('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  })).status, 400);
  assert.equal((await visitor('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oversized: 'x'.repeat(20000) }),
  })).status, 413);
  assert.equal((await visitor('/api/auth/login', {
    method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' },
    body: JSON.stringify(accounts.user),
  })).status, 403);
  await assert.rejects(asUser(() => liveApi.login({ ...accounts.user, role: 'admin' })), /登录入口/);
  const member = await asUser(() => liveApi.login(accounts.user));
  assert.equal(member.role, 'user');
  assert.equal('passwordHash' in member, false);
  const login = await admin('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(accounts.admin),
  });
  assert.equal(login.status, 200);
  assert.match(login.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  const manager = JSON.parse(login.text).data;

  const slot = { meetingDate: '2099-12-01', startHour: 9, endHour: 11, attendeeCount: 10 };
  const rooms = await asUser(() => liveApi.available(slot));
  assert.deepEqual(rooms.map((room) => room.roomNumber), ['B201']);
  assert.equal((await user('/api/rooms/available?meetingDate=2099-12-01&startHour=&endHour=11&attendeeCount=10')).status, 422);
  const body = { ...slot, roomId: rooms[0].id, subject: '接口联调会议', userId: manager.id };
  const item = await asUser(() => liveApi.book(body));
  assert.equal(item.userId, member.id);
  assert.equal(item.status, 'pending');
  const duplicate = await user('/api/reservations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(duplicate.status, 409);
  assert.equal(JSON.parse(duplicate.text).error.code, 'TIME_CONFLICT');
  assert.equal((await user('/api/reservations?scope=all')).status, 403);
  assert.equal((await user(`/api/reservations/${item.id}/review`, { method: 'POST' })).status, 403);
  assert.equal((await asAdmin(() => liveApi.reservations({ scope: 'all', status: 'pending' })))
    .some((entry) => entry.id === item.id), true);
  const approved = await asAdmin(() => liveApi.review(item.id, { decision: 'approved' }));
  assert.equal(approved.status, 'approved');
  assert.equal((await admin(`/api/reservations/${item.id}/cancel`, { method: 'POST' })).status, 403);
  const cancelled = await asUser(() => liveApi.cancel(item.id));
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.reviewedAt, approved.reviewedAt);
  assert.equal((await asUser(() => liveApi.available(slot))).length, 1);

  const second = await asUser(() => liveApi.book(body));
  await assert.rejects(asAdmin(() => liveApi.review(second.id, { decision: 'rejected' })), /驳回理由/);
  await asAdmin(() => liveApi.review(second.id, { decision: 'rejected', rejectionReason: '另行安排' }));
  const rejected = await asUser(() => liveApi.reservation(second.id));
  assert.equal(rejected.rejectionReason, '另行安排');
  assert.equal((await asUser(() => liveApi.reservations({ scope: 'mine', status: 'rejected' })))
    .some((entry) => entry.id === second.id), true);

  const roomBody = { name: '新增会议室', roomNumber: 'C301', capacity: 20, area: 45, purpose: '联调' };
  await assert.rejects(asUser(() => liveApi.saveRoom(null, roomBody)), /仅管理员/);
  const created = await asAdmin(() => liveApi.saveRoom(null, roomBody));
  assert.equal((await asAdmin(() => liveApi.saveRoom(created.id, { capacity: 22 }))).capacity, 22);
  await asAdmin(() => liveApi.deleteRoom(created.id));
  assert.equal((await asUser(() => liveApi.rooms())).some((room) => room.id === created.id), false);
  const replacement = await asAdmin(() => liveApi.saveRoom(null, roomBody));
  assert.notEqual(replacement.id, created.id);
  await assert.rejects(asAdmin(() => liveApi.saveRoom(null, roomBody)), /房号已存在/);
  assert.equal((await user('/api/rooms/history')).status, 403);
  const history = (await asAdmin(() => liveApi.roomHistory())).filter(({ roomNumber }) => roomNumber === roomBody.roomNumber);
  assert.deepEqual(history.map(({ id }) => id), [replacement.id, created.id]);
  assert.ok(history.every(({ createdAt }) => createdAt));
  assert.equal(history[0].deletedAt, null);
  assert.ok(history[1].deletedAt);
  const used = await asAdmin(() => liveApi.reservations({ scope: 'all', usageStatus: 'used' }));
  assert.equal((await asAdmin(() => liveApi.usage(used[0].id, { usageStatus: 'unused' }))).usageStatus, 'unused');
  const persisted = openDatabase(databasePath);
  try {
    assert.equal(persisted.prepare('SELECT status FROM reservations WHERE id = ?').get(item.id).status, 'cancelled');
    assert.equal(persisted.prepare('SELECT rejection_reason FROM reservations WHERE id = ?').get(second.id).rejection_reason,
      '另行安排');
  } finally {
    persisted.close();
  }
  await asUser(() => liveApi.logout());
  assert.equal((await user('/api/rooms')).status, 401);
});
