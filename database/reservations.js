import { writeTransaction } from './connection.js';
import { DataError } from './errors.js';
import { getRoom, roomColumns } from './rooms.js';

const reservationQuery = `
  SELECT b.id, b.user_id AS userId, b.room_id AS roomId, r.name AS roomName,
    b.meeting_date AS meetingDate, b.start_hour AS startHour, b.end_hour AS endHour,
    b.attendee_count AS attendeeCount, b.subject, b.status,
    b.created_at AS createdAt, b.reviewed_at AS reviewedAt,
    b.rejection_reason AS rejectionReason, b.cancelled_at AS cancelledAt, b.usage_status AS usageStatus
  FROM reservations AS b JOIN rooms AS r ON r.id = b.room_id
`;
const overlap = `
  b.meeting_date = ? AND b.status IN ('pending', 'approved')
  AND b.start_hour < ? AND b.end_hour > ?
`;
const utcNow = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const meetingClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', hourCycle: 'h23',
});

function slotValues({ meetingDate, startHour, endHour, attendeeCount }) {
  const date = typeof meetingDate === 'string' ? new Date(`${meetingDate}T00:00:00Z`) : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate) || !date || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== meetingDate ||
      !Number.isInteger(startHour) || !Number.isInteger(endHour) ||
      startHour < 0 || startHour >= endHour || endHour > 24 ||
      !Number.isSafeInteger(attendeeCount) || attendeeCount < 1) {
    throw new DataError('INVALID_SLOT', '请选择有效日期、连续整小时时段和正整数人数。');
  }
  return [meetingDate, endHour, startHour];
}

function accountRole(db, userId) {
  const user = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
  if (!user) throw new DataError('FORBIDDEN', '当前账号没有该权限。');
  return user.role;
}

function requireAdmin(db, userId) {
  if (accountRole(db, userId) !== 'admin') {
    throw new DataError('FORBIDDEN', '仅管理员可执行该操作。');
  }
}

function fetchReservation(db, id) {
  const item = db.prepare(`${reservationQuery} WHERE b.id = ?`).get(id);
  if (!item) throw new DataError('RESERVATION_NOT_FOUND', '预约记录不存在。');
  return item;
}

function invalidState(message) {
  return new DataError('INVALID_RESERVATION_STATE', message);
}

function requireRoomCapacity(db, roomId, attendeeCount) {
  const room = getRoom(db, roomId);
  if (!room) throw new DataError('ROOM_NOT_FOUND', '会议室不存在。');
  if (attendeeCount > room.capacity) {
    throw new DataError('CAPACITY_EXCEEDED', '会议人数超过该会议室容量。');
  }
  return room;
}

export function listAvailableRooms(db, slot) {
  const values = slotValues(slot);
  return db.prepare(`
    SELECT ${roomColumns} FROM rooms AS r
    WHERE r.deleted_at IS NULL AND r.capacity >= ?
      AND NOT EXISTS (SELECT 1 FROM reservations AS b WHERE b.room_id = r.id AND ${overlap})
    ORDER BY r.room_number
  `).all(slot.attendeeCount, ...values);
}

export function createReservation(db, userId, body) {
  const values = slotValues(body);
  if (typeof body.subject !== 'string' || !body.subject.trim()) {
    throw new DataError('INVALID_SUBJECT', '请输入会议主题。');
  }
  return writeTransaction(db, () => {
    accountRole(db, userId);
    const room = requireRoomCapacity(db, body.roomId, body.attendeeCount);
    const conflict = db.prepare(`
      SELECT 1 FROM reservations AS b WHERE b.room_id = ? AND ${overlap} LIMIT 1
    `).get(room.id, ...values);
    if (conflict) throw new DataError('TIME_CONFLICT', '所选会议室在该时段已被占用。');
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO reservations (user_id, room_id, meeting_date, start_hour, end_hour, attendee_count, subject)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(userId, room.id, body.meetingDate, body.startHour, body.endHour, body.attendeeCount, body.subject.trim());
    return fetchReservation(db, lastInsertRowid);
  });
}

export function listReservations(db, userId, { scope = 'mine', status, usageStatus } = {}) {
  const role = accountRole(db, userId);
  if (scope === 'all' && role !== 'admin') throw new DataError('FORBIDDEN', '仅管理员可查看全部预约。');
  if (!['mine', 'all'].includes(scope) ||
      (status && !['pending', 'approved', 'rejected', 'cancelled'].includes(status)) ||
      (usageStatus && !['used', 'unused'].includes(usageStatus))) {
    throw new DataError('INVALID_FILTER', '预约筛选条件无效。');
  }
  const filters = [];
  const values = [];
  if (scope === 'mine') { filters.push('b.user_id = ?'); values.push(userId); }
  if (status) { filters.push('b.status = ?'); values.push(status); }
  if (usageStatus) { filters.push('b.usage_status = ?'); values.push(usageStatus); }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  return db.prepare(`${reservationQuery} ${where} ORDER BY b.created_at DESC, b.id DESC`).all(...values);
}

export function getReservation(db, userId, id) {
  const role = accountRole(db, userId);
  const item = fetchReservation(db, id);
  if (role !== 'admin' && item.userId !== userId) {
    throw new DataError('FORBIDDEN', '只能查看自己的预约。');
  }
  return item;
}

export function reviewReservation(db, adminId, id, { decision, rejectionReason }) {
  if (!['approved', 'rejected'].includes(decision)) throw new DataError('INVALID_DECISION', '请选择审批结果。');
  const reason = typeof rejectionReason === 'string' ? rejectionReason.trim() : '';
  if (decision === 'rejected' && !reason) throw new DataError('REJECTION_REASON_REQUIRED', '请输入驳回理由。');
  return writeTransaction(db, () => {
    requireAdmin(db, adminId);
    const item = fetchReservation(db, id);
    if (item.status !== 'pending') throw invalidState('只有待审批的预约可以审批。');
    if (decision === 'approved') requireRoomCapacity(db, item.roomId, item.attendeeCount);
    db.prepare(`
      UPDATE reservations SET status = ?, reviewed_by = ?, reviewed_at = ${utcNow}, rejection_reason = ?
      WHERE id = ?
    `).run(decision, adminId, decision === 'rejected' ? reason : null, id);
    return fetchReservation(db, id);
  });
}

export function cancelReservation(db, userId, id) {
  return writeTransaction(db, () => {
    const item = fetchReservation(db, id);
    if (item.userId !== userId) throw new DataError('FORBIDDEN', '仅预约人可以取消预约。');
    if (item.status !== 'approved' || item.usageStatus) throw invalidState('该预约当前无法取消。');
    db.prepare(`UPDATE reservations SET status = 'cancelled', cancelled_at = ${utcNow} WHERE id = ?`).run(id);
    return fetchReservation(db, id);
  });
}

export function recordUsage(db, adminId, id, { usageStatus }, now = new Date()) {
  if (!['used', 'unused'].includes(usageStatus)) throw new DataError('INVALID_USAGE', '请选择使用情况。');
  const clock = Object.fromEntries(meetingClock.formatToParts(now).map(({ type, value }) => [type, value]));
  const today = `${clock.year}-${clock.month}-${clock.day}`;
  return writeTransaction(db, () => {
    requireAdmin(db, adminId);
    const item = fetchReservation(db, id);
    if (item.status !== 'approved' || item.meetingDate > today ||
        (item.meetingDate === today && item.endHour > Number(clock.hour))) {
      throw invalidState('仅可登记已结束的通过预约。');
    }
    db.prepare('UPDATE reservations SET usage_status = ? WHERE id = ?').run(usageStatus, id);
    return fetchReservation(db, id);
  });
}
