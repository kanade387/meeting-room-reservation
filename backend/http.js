import { DataError } from '../database/errors.js';

const bodyLimit = 16 * 1024;
const dataStatuses = {
  CAPACITY_EXCEEDED: 422,
  FORBIDDEN: 403,
  INVALID_RESERVATION_STATE: 409,
  RESERVATION_NOT_FOUND: 404,
  ROOM_NOT_FOUND: 404,
  ROOM_NUMBER_EXISTS: 409,
  TIME_CONFLICT: 409,
  USERNAME_EXISTS: 409,
};

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

export function sendError(response, error) {
  if (error instanceof HttpError || error instanceof DataError) {
    return sendJson(response, error.status ?? dataStatuses[error.code] ?? 422, {
      error: { code: error.code, message: error.message },
    });
  }
  console.error(error);
  return sendJson(response, 500, { error: { code: 'INTERNAL_ERROR', message: '服务器暂时无法处理请求。' } });
}

export async function readJson(request) {
  if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'JSON_REQUIRED', '请求正文必须使用 JSON 格式。');
  }
  if (Number(request.headers['content-length']) > bodyLimit) {
    throw new HttpError(413, 'BODY_TOO_LARGE', '请求正文过大。');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > bodyLimit) throw new HttpError(413, 'BODY_TOO_LARGE', '请求正文过大。');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body !== null && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // Report malformed JSON and non-object values using the same API error.
  }
  throw new HttpError(400, 'INVALID_JSON', '请求正文必须为有效的 JSON 对象。');
}

export function requireSameOrigin(request) {
  const { origin, host } = request.headers;
  if (!origin && request.headers['sec-fetch-site'] !== 'cross-site') return;
  const scheme = request.socket.encrypted ? 'https' : 'http';
  if (origin !== `${scheme}://${host}`) {
    throw new HttpError(403, 'INVALID_ORIGIN', '该请求必须从本站页面发起。');
  }
}
