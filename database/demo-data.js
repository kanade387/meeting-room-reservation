import { createAccount, findAccount } from './accounts.js';
import { writeTransaction } from './connection.js';
import { listRooms } from './rooms.js';

export function seedDemoData(db) {
  writeTransaction(db, () => {
    const existingUser = findAccount(db, 'demo-user');
    const existingAdmin = findAccount(db, 'demo-admin');
    const user = existingUser ?? createAccount(db, { username: 'demo-user', password: 'demo123', role: 'user' });
    const admin = existingAdmin ?? createAccount(db, { username: 'demo-admin', password: 'demo123', role: 'admin' });
    // A second run keeps existing passwords, edited rooms and reservation states.
    if (existingUser || admin.role !== 'admin') return;
    const room = listRooms(db).find((item) => item.capacity >= 4);
    if (!room) return;
    const insert = db.prepare(`
      INSERT INTO reservations (
        user_id, room_id, meeting_date, start_hour, end_hour, attendee_count, subject, status,
        reviewed_by, reviewed_at, rejection_reason, cancelled_at, usage_status, created_at
      )
      SELECT ?, ?, date('now', ?), 9, 10, 4, ?, ?, ?,
        CASE WHEN ? IS NOT NULL THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-8 days') END,
        ?, CASE WHEN ? = 'cancelled' THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days') END, ?,
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-9 days')
      WHERE NOT EXISTS (
        SELECT 1 FROM reservations
        WHERE room_id = ? AND meeting_date = date('now', ?)
          AND status IN ('pending', 'approved') AND start_hour < 10 AND end_hour > 9
      )
    `);
    const samples = [
      ['+7 days', '项目评审', 'pending', null, null],
      ['-5 days', '小组例会', 'approved', null, 'used'],
      ['-4 days', '交流讨论', 'approved', null, 'unused'],
      ['-3 days', '进度讨论', 'rejected', '会议主题需要进一步明确。', null],
      ['-2 days', '需求讨论', 'cancelled', null, null],
    ];
    for (const [offset, subject, status, reason, usage] of samples) {
      const reviewer = status === 'pending' ? null : admin.id;
      insert.run(user.id, room.id, offset, subject, status, reviewer, reviewer, reason, status, usage, room.id, offset);
    }
  });
}
