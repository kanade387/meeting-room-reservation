CREATE TABLE rooms_replacement (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    room_number TEXT NOT NULL,
    capacity INTEGER NOT NULL CHECK (capacity > 0),
    area REAL NOT NULL CHECK (area > 0),
    purpose TEXT NOT NULL,
    deleted_at TEXT
) STRICT;

INSERT INTO rooms_replacement (id, name, room_number, capacity, area, purpose, deleted_at)
SELECT id, name, room_number, capacity, area, purpose, deleted_at FROM rooms;

DROP TABLE rooms;
ALTER TABLE rooms_replacement RENAME TO rooms;

CREATE UNIQUE INDEX rooms_active_number ON rooms (room_number) WHERE deleted_at IS NULL;
