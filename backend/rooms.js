export function listRooms(db) {
  return db.prepare(`
    SELECT id, name, room_number AS roomNumber, capacity, area, purpose
    FROM rooms
    WHERE deleted_at IS NULL
    ORDER BY room_number
  `).all();
}
