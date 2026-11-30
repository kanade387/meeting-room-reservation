import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { createAccount, findAccount, verifyPassword } from './accounts.js';
import { initializeDatabase, openDatabase } from './connection.js';
import { seedDemoData } from './demo-data.js';
import { createRoom, deleteRoom, listRoomHistory, listRooms, updateRoom } from './rooms.js';
import {
  cancelReservation, createReservation, getReservation, listAvailableRooms,
  listReservations, recordUsage, reviewReservation,
} from './reservations.js';

function setup(path = ':memory:') {
  const db = openDatabase(path);
  initializeDatabase(db);
  const user = createAccount(db, { username: 'test-user', password: 'test-only', role: 'user' });
  const admin = createAccount(db, { username: 'test-admin', password: 'test-only', role: 'admin' });
  return { db, user, admin };
}

const slot = { roomId: 2, meetingDate: '2099-11-30', startHour: 9, endHour: 11, attendeeCount: 10, subject: '测试会议' };

test('seed data is repeatable and account reads never store plaintext passwords', () => {
  const db = openDatabase(':memory:');
  try {
    initializeDatabase(db);
    assert.equal(db.prepare('SELECT count(*) AS count FROM users').get().count, 0);
    seedDemoData(db);
    const user = findAccount(db, 'demo-user');
    const admin = findAccount(db, 'demo-admin');
    assert.equal(verifyPassword('demo123', user.passwordHash), true);
    assert.equal(verifyPassword('wrong', user.passwordHash), false);
    assert.notEqual(user.passwordHash, admin.passwordHash);
    assert.throws(() => db.prepare('DELETE FROM users WHERE id = ?').run(user.id), /FOREIGN KEY/);
    const pending = listReservations(db, user.id, { status: 'pending' })[0];
    reviewReservation(db, admin.id, pending.id, { decision: 'approved' });
    initializeDatabase(db);
    seedDemoData(db);
    assert.equal(findAccount(db, 'demo-user').passwordHash, user.passwordHash);
    assert.equal(listReservations(db, admin.id, { scope: 'all' }).length, 5);
    assert.equal(listReservations(db, admin.id, { scope: 'all', usageStatus: 'used' }).length, 1);
    assert.equal(getReservation(db, user.id, pending.id).status, 'approved');
  } finally {
    db.close();
  }
});

test('capacity, half-open slots, permission and reservation transitions stay consistent', () => {
  const { db, user, admin } = setup();
  try {
    assert.deepEqual(listAvailableRooms(db, slot).map((room) => room.id), [2]);
    assert.throws(() => listAvailableRooms(db, { ...slot, meetingDate: '2099-02-30' }), { code: 'INVALID_SLOT' });
    assert.throws(() => createReservation(db, user.id, { ...slot, roomId: 1 }), { code: 'CAPACITY_EXCEEDED' });
    const pending = createReservation(db, user.id, slot);
    assert.equal(pending.status, 'pending');
    assert.equal(listAvailableRooms(db, slot).length, 0);
    assert.equal(listAvailableRooms(db, { ...slot, startHour: 11, endHour: 12 }).length, 1);
    assert.throws(() => listReservations(db, user.id, { scope: 'all' }), { code: 'FORBIDDEN' });
    assert.throws(() => reviewReservation(db, user.id, pending.id, { decision: 'approved' }), { code: 'FORBIDDEN' });
    assert.throws(() => reviewReservation(db, admin.id, pending.id, { decision: 'rejected' }), { code: 'REJECTION_REASON_REQUIRED' });
    const approved = reviewReservation(db, admin.id, pending.id, { decision: 'approved' });
    assert.throws(() => cancelReservation(db, admin.id, pending.id), { code: 'FORBIDDEN' });
    assert.throws(() => recordUsage(db, admin.id, pending.id, { usageStatus: 'used' },
      new Date('2099-11-30T02:59:00Z')), { code: 'INVALID_RESERVATION_STATE' });
    const cancelled = cancelReservation(db, user.id, pending.id);
    assert.equal(cancelled.reviewedAt, approved.reviewedAt);
    assert.ok(cancelled.cancelledAt);
    assert.equal(listAvailableRooms(db, slot).length, 1);
    const second = createReservation(db, admin.id, slot);
    assert.throws(() => getReservation(db, user.id, second.id), { code: 'FORBIDDEN' });
    const rejected = reviewReservation(db, admin.id, second.id, { decision: 'rejected', rejectionReason: ' 不符合用途 ' });
    assert.equal(rejected.rejectionReason, '不符合用途');
    assert.equal(listAvailableRooms(db, slot).length, 1);
    const third = createReservation(db, user.id, slot);
    reviewReservation(db, admin.id, third.id, { decision: 'approved' });
    assert.equal(recordUsage(db, admin.id, third.id, { usageStatus: 'used' },
      new Date('2099-11-30T03:00:00Z')).usageStatus, 'used');
    assert.throws(() => cancelReservation(db, user.id, third.id), { code: 'INVALID_RESERVATION_STATE' });

    const body = { name: '测试室', roomNumber: 'T1', purpose: '测试', capacity: 20, area: 25 };
    const room = createRoom(db, body);
    assert.throws(() => createRoom(db, body), { code: 'ROOM_NUMBER_EXISTS' });
    assert.equal(updateRoom(db, room.id, { capacity: 30 }).name, body.name);
    assert.equal(listRooms(db).find(({ id }) => id === room.id).capacity, 30);
    deleteRoom(db, room.id);
    deleteRoom(db, slot.roomId);
    assert.equal(listRooms(db).some(({ id }) => id === room.id || id === slot.roomId), false);
    assert.ok(getReservation(db, user.id, pending.id).roomName);
  } finally {
    db.close();
  }
});

test('deleted room numbers can be reused after upgrading an existing database', () => {
  const db = openDatabase(':memory:');
  try {
    const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
      .replace('room_number TEXT NOT NULL,', 'room_number TEXT NOT NULL UNIQUE,')
      .replace('    created_at TEXT,\n', '')
      .replace(/CREATE UNIQUE INDEX IF NOT EXISTS rooms_active_number[^;]+;/, '');
    db.exec(schema);
    db.exec(`
      INSERT INTO rooms (name, room_number, capacity, area, purpose)
      VALUES ('旧会议室 A', 'A101', 8, 24, '测试'), ('旧会议室 B', 'B201', 16, 48, '测试');
    `);
    const user = createAccount(db, { username: 'legacy-user', password: 'test-only', role: 'user' });
    const old = listRooms(db).find(({ roomNumber }) => roomNumber === 'B201');
    const original = createReservation(db, user.id, { ...slot, roomId: old.id });
    deleteRoom(db, old.id);
    initializeDatabase(db);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal(listRooms(db).some(({ id }) => id === old.id), false);
    const replacement = createRoom(db, { ...old, name: '新会议室' });
    assert.notEqual(replacement.id, old.id);
    assert.throws(() => createRoom(db, old), { code: 'ROOM_NUMBER_EXISTS' });
    assert.throws(() => updateRoom(db, replacement.id, { roomNumber: 'A101' }), { code: 'ROOM_NUMBER_EXISTS' });
    initializeDatabase(db);
    assert.equal(listRooms(db).filter(({ roomNumber }) => roomNumber === old.roomNumber).length, 1);
    const historical = getReservation(db, user.id, original.id);
    assert.equal(historical.roomId, old.id);
    assert.equal(historical.roomName, old.name);
    const history = listRoomHistory(db).filter(({ roomNumber }) => roomNumber === old.roomNumber);
    assert.deepEqual(history.map(({ id }) => id), [replacement.id, old.id]);
    assert.ok(history[0].createdAt);
    assert.equal(history[0].deletedAt, null);
    assert.equal(history[1].createdAt, null);
    assert.ok(history[1].deletedAt);
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
  } finally {
    db.close();
  }
});

test('two independent SQLite connections cannot both book an overlapping slot', { timeout: 10000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'meeting-room-db-'));
  const path = join(directory, 'test.sqlite');
  const workers = [];
  try {
    const { db, user } = setup(path);
    db.close();
    const gate = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    const moduleRoot = new URL('./', import.meta.url).href;
    for (let index = 0; index < 2; index += 1) {
      workers.push(new Worker(`
        const { parentPort, workerData } = require('node:worker_threads');
        async function book() {
          const { openDatabase } = await import(workerData.moduleRoot + 'connection.js');
          const { createReservation } = await import(workerData.moduleRoot + 'reservations.js');
          const connection = openDatabase(workerData.path);
          try {
            parentPort.postMessage('ready');
            Atomics.wait(new Int32Array(workerData.gate), 0, 0, 5000);
            createReservation(connection, workerData.userId, workerData.slot);
            parentPort.postMessage('created');
          } catch (error) {
            parentPort.postMessage(error.code ?? error.message);
          } finally {
            connection.close();
          }
        }
        book().catch((error) => { throw error; });
      `, { eval: true, workerData: { path, gate, moduleRoot, userId: user.id, slot } }));
    }
    const ready = await Promise.all(workers.map((worker) => once(worker, 'message')));
    assert.deepEqual(ready.flat(), ['ready', 'ready']);
    const outcomes = Promise.all(workers.map((worker) => once(worker, 'message')));
    Atomics.store(new Int32Array(gate), 0, 1);
    Atomics.notify(new Int32Array(gate), 0);
    assert.deepEqual((await outcomes).flat().sort(), ['TIME_CONFLICT', 'created']);
    const persisted = openDatabase(path);
    try {
      assert.equal(listReservations(persisted, user.id).length, 1);
    } finally {
      persisted.close();
    }
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
    rmSync(path, { force: true });
    rmdirSync(directory);
  }
});
