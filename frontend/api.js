import { createDemoApi } from './demo.js';

async function request(path, method = 'GET', body) {
  const response = await fetch('/api' + path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || `请求失败（${response.status}）`);
  return result.data;
}

function query(path, params) {
  return `${path}?${new URLSearchParams(params)}`;
}

export const liveApi = {
  login: (body) => request('/auth/login', 'POST', body),
  logout: () => request('/auth/logout', 'POST'),
  rooms: () => request('/rooms'),
  roomHistory: () => request('/rooms/history'),
  available: (params) => request(query('/rooms/available', params)),
  saveRoom: (id, body) => id == null ? request('/rooms', 'POST', body) : request(`/rooms/${id}`, 'PATCH', body),
  deleteRoom: (id) => request(`/rooms/${id}`, 'DELETE'),
  reservations: (params) => request(query('/reservations', params)),
  reservation: (id) => request(`/reservations/${id}`),
  book: (body) => request('/reservations', 'POST', body),
  review: (id, body) => request(`/reservations/${id}/review`, 'POST', body),
  cancel: (id) => request(`/reservations/${id}/cancel`, 'POST'),
  usage: (id, body) => request(`/reservations/${id}/usage`, 'PATCH', body),
};

export function makeApi(demo, storage) {
  return demo ? createDemoApi(storage) : liveApi;
}
