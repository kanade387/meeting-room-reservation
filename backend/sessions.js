import { randomBytes } from 'node:crypto';
import { HttpError } from './http.js';

const cookieName = 'meeting_room_session';
const maxAge = 8 * 60 * 60;

function readToken(request) {
  return request.headers.cookie?.match(/(?:^|;\s*)meeting_room_session=([a-f0-9]{64})(?=;|$)/)?.[1];
}

function setCookie(request, response, token, age) {
  const secure = request.socket.encrypted ? '; Secure' : '';
  response.setHeader('Set-Cookie', `${cookieName}=${token}; Max-Age=${age}; Path=/api; HttpOnly; SameSite=Strict${secure}`);
}

export function createSessions(clock = Date.now) {
  const sessions = new Map();
  return {
    issue(request, response, identity) {
      const now = clock();
      for (const [token, session] of sessions) {
        if (session.expiresAt <= now) sessions.delete(token);
      }
      sessions.delete(readToken(request));
      const token = randomBytes(32).toString('hex');
      sessions.set(token, { identity, expiresAt: now + maxAge * 1000 });
      setCookie(request, response, token, maxAge);
    },
    require(request, role) {
      const token = readToken(request);
      const session = sessions.get(token);
      if (!session || session.expiresAt <= clock()) {
        sessions.delete(token);
        throw new HttpError(401, 'LOGIN_REQUIRED', '请先登录。');
      }
      if (role && session.identity.role !== role) {
        throw new HttpError(403, 'FORBIDDEN', '仅管理员可执行该操作。');
      }
      return session.identity;
    },
    revoke(request, response) {
      sessions.delete(readToken(request));
      setCookie(request, response, '', 0);
    },
  };
}
