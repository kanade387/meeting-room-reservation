import { findAccount, hashPassword, verifyPassword } from '../database/accounts.js';
import { createRoom, deleteRoom, listRoomHistory, updateRoom } from '../database/rooms.js';
import {
  cancelReservation, createReservation, getReservation, listAvailableRooms,
  listReservations, recordUsage, reviewReservation,
} from '../database/reservations.js';
import { HttpError, readJson, requireSameOrigin, sendJson } from './http.js';
import { listRooms } from './rooms.js';
import { createSessions } from './sessions.js';

function positiveId(raw) {
  const id = typeof raw === 'string' && /^[1-9]\d*$/.test(raw) ? Number(raw) : raw;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new HttpError(422, 'INVALID_ID', '记录编号必须为正整数。');
  }
  return id;
}

function queryInteger(query, key) {
  const value = query.get(key);
  return value !== null && /^\d+$/.test(value) ? Number(value) : NaN;
}

export function createApiHandler(db) {
  const sessions = createSessions();
  const unknownAccountHash = hashPassword('invalid-account');

  const endpoints = [
    {
      path: /^\/api\/health$/,
      methods: {
        GET: { public: true, run: () => {
          db.prepare('SELECT 1').get();
          return { status: 'ok' };
        } },
      },
    },
    {
      path: /^\/api\/auth\/login$/,
      methods: {
        POST: { public: true, json: true, run: ({ request, response, body }) => {
          const { username, password, role } = body;
          if (typeof username !== 'string' || !username.trim() || username.length > 128 ||
              typeof password !== 'string' || !password || password.length > 1024 ||
              !['user', 'admin'].includes(role)) {
            throw new HttpError(422, 'INVALID_LOGIN', '请填写用户名、密码和登录角色。');
          }
          const account = findAccount(db, username.trim());
          const matches = verifyPassword(password, account?.passwordHash ?? unknownAccountHash);
          if (!matches || account?.role !== role) {
            throw new HttpError(401, 'INVALID_CREDENTIALS', '用户名、密码或登录入口不正确。');
          }
          const identity = { id: account.id, username: account.username, role: account.role };
          sessions.issue(request, response, identity);
          return identity;
        } },
      },
    },
    {
      path: /^\/api\/auth\/logout$/,
      methods: {
        POST: { public: true, status: 204, run: ({ request, response }) => sessions.revoke(request, response) },
      },
    },
    {
      path: /^\/api\/rooms$/,
      methods: {
        GET: { run: () => listRooms(db) },
        POST: { role: 'admin', json: true, status: 201, run: ({ body }) => createRoom(db, body) },
      },
    },
    {
      path: /^\/api\/rooms\/history$/,
      methods: {
        GET: { role: 'admin', run: () => listRoomHistory(db) },
      },
    },
    {
      path: /^\/api\/rooms\/available$/,
      methods: {
        GET: { run: ({ query }) => listAvailableRooms(db, {
          meetingDate: query.get('meetingDate'),
          startHour: queryInteger(query, 'startHour'),
          endHour: queryInteger(query, 'endHour'),
          attendeeCount: queryInteger(query, 'attendeeCount'),
        }) },
      },
    },
    {
      path: /^\/api\/rooms\/(\d+)$/,
      methods: {
        PATCH: { role: 'admin', json: true, run: ({ id, body }) => updateRoom(db, id, body) },
        DELETE: { role: 'admin', status: 204, run: ({ id }) => deleteRoom(db, id) },
      },
    },
    {
      path: /^\/api\/reservations$/,
      methods: {
        GET: { run: ({ user, query }) => listReservations(db, user.id, {
          scope: query.get('scope') ?? 'mine',
          status: query.get('status'),
          usageStatus: query.get('usageStatus'),
        }) },
        POST: { json: true, status: 201, run: ({ user, body }) => createReservation(db, user.id, {
          ...body, roomId: positiveId(body.roomId),
        }) },
      },
    },
    {
      path: /^\/api\/reservations\/(\d+)$/,
      methods: {
        GET: { run: ({ id, user }) => getReservation(db, user.id, id) },
      },
    },
    {
      path: /^\/api\/reservations\/(\d+)\/review$/,
      methods: {
        POST: { role: 'admin', json: true, run: ({ id, user, body }) => reviewReservation(db, user.id, id, body) },
      },
    },
    {
      path: /^\/api\/reservations\/(\d+)\/cancel$/,
      methods: {
        POST: { run: ({ id, user }) => cancelReservation(db, user.id, id) },
      },
    },
    {
      path: /^\/api\/reservations\/(\d+)\/usage$/,
      methods: {
        PATCH: { role: 'admin', json: true, run: ({ id, user, body }) => recordUsage(db, user.id, id, body) },
      },
    },
  ];

  return async (request, response, url) => {
    response.setHeader('Cache-Control', 'no-store');
    for (const { path, methods } of endpoints) {
      const match = path.exec(url.pathname);
      if (!match) continue;
      const endpoint = Object.hasOwn(methods, request.method) ? methods[request.method] : null;
      if (!endpoint) {
        response.setHeader('Allow', Object.keys(methods).join(', '));
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不可用。');
      }
      if (request.method !== 'GET') requireSameOrigin(request);
      const user = endpoint.public ? null : sessions.require(request, endpoint.role);
      const id = match[1] === undefined ? undefined : positiveId(match[1]);
      const body = endpoint.json ? await readJson(request) : undefined;
      const data = endpoint.run({ request, response, user, id, body, query: url.searchParams });
      if (endpoint.status === 204) {
        response.writeHead(204).end();
        return;
      }
      sendJson(response, endpoint.status ?? 200, { data });
      return;
    }
    throw new HttpError(404, 'NOT_FOUND', '接口不存在。');
  };
}
