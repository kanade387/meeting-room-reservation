import { DataError } from './errors.js';
import { writeTransaction } from './connection.js';

export const roomColumns = 'r.id, r.name, r.room_number AS roomNumber, r.capacity, r.area, r.purpose';

export function listRooms(db) {
  return db.prepare(`
    SELECT ${roomColumns} FROM rooms AS r WHERE r.deleted_at IS NULL ORDER BY r.room_number
  `).all();
}

export function listRoomHistory(db) {
  return db.prepare(`
    SELECT ${roomColumns}, r.created_at AS createdAt, r.deleted_at AS deletedAt
    FROM rooms AS r
    ORDER BY r.created_at DESC, r.id DESC
  `).all();
}

export function getRoom(db, id) {
  return db.prepare(`SELECT ${roomColumns} FROM rooms AS r WHERE r.id = ? AND r.deleted_at IS NULL`).get(id);
}

function roomFields({ name, roomNumber, capacity, area, purpose }) {
  if (![name, roomNumber, purpose].every((value) => typeof value === 'string' && value.trim()) ||
      !Number.isSafeInteger(capacity) || capacity < 1 || !Number.isFinite(area) || area <= 0) {
    throw new DataError('INVALID_ROOM', '请填写会议室名称、房号、用途、人数与面积。');
  }
  return [name.trim(), roomNumber.trim(), capacity, area, purpose.trim()];
}

function mapDuplicateRoom(error) {
  if (error.errcode === 2067) throw new DataError('ROOM_NUMBER_EXISTS', '该房号已存在。');
  throw error;
}

export function createRoom(db, body) {
  const fields = roomFields(body);
  try {
    return db.prepare(`
      INSERT INTO rooms (name, room_number, capacity, area, purpose, created_at)
      VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      RETURNING id, name, room_number AS roomNumber, capacity, area, purpose
    `).get(...fields);
  } catch (error) {
    return mapDuplicateRoom(error);
  }
}

export function updateRoom(db, id, patch) {
  try {
    return writeTransaction(db, () => {
      const current = getRoom(db, id);
      if (!current) throw new DataError('ROOM_NOT_FOUND', '会议室不存在。');
      const fields = roomFields({ ...current, ...patch });
      return db.prepare(`
        UPDATE rooms SET name = ?, room_number = ?, capacity = ?, area = ?, purpose = ?
        WHERE id = ?
        RETURNING id, name, room_number AS roomNumber, capacity, area, purpose
      `).get(...fields, id);
    });
  } catch (error) {
    return mapDuplicateRoom(error);
  }
}

export function deleteRoom(db, id) {
  const result = db.prepare(`
    UPDATE rooms SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND deleted_at IS NULL
  `).run(id);
  if (!result.changes) throw new DataError('ROOM_NOT_FOUND', '会议室不存在。');
}
