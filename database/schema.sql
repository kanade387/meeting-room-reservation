CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'admin'))
) STRICT;

CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    room_number TEXT NOT NULL,
    capacity INTEGER NOT NULL CHECK (capacity > 0),
    area REAL NOT NULL CHECK (area > 0),
    purpose TEXT NOT NULL,
    created_at TEXT,
    deleted_at TEXT
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS rooms_active_number
    ON rooms (room_number) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS reservations (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    meeting_date TEXT NOT NULL,
    start_hour INTEGER NOT NULL CHECK (start_hour BETWEEN 0 AND 23),
    end_hour INTEGER NOT NULL CHECK (end_hour BETWEEN 1 AND 24 AND end_hour > start_hour),
    attendee_count INTEGER NOT NULL CHECK (attendee_count > 0),
    subject TEXT NOT NULL CHECK (length(trim(subject)) > 0),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    reviewed_by INTEGER REFERENCES users(id),
    reviewed_at TEXT,
    rejection_reason TEXT,
    cancelled_at TEXT,
    usage_status TEXT CHECK (usage_status IN ('used', 'unused')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL)),
    CHECK (status NOT IN ('approved', 'rejected') OR reviewed_at IS NOT NULL),
    CHECK (status <> 'rejected' OR length(trim(coalesce(rejection_reason, ''))) > 0),
    CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
    CHECK (usage_status IS NULL OR status = 'approved')
) STRICT;

CREATE INDEX IF NOT EXISTS reservations_room_date
    ON reservations (room_id, meeting_date, status, start_hour, end_hour);
CREATE INDEX IF NOT EXISTS reservations_user
    ON reservations (user_id, created_at);
CREATE INDEX IF NOT EXISTS reservations_status_created
    ON reservations (status, created_at);
