import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const defaultDatabasePath = fileURLToPath(
  new URL('./meeting-room.sqlite', import.meta.url),
);

export function openDatabase(path = process.env.MEETING_ROOM_DB ?? defaultDatabasePath) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  return db;
}

export function initializeDatabase(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const filename of ['schema.sql', 'seed.sql']) {
      db.exec(readFileSync(new URL(filename, import.meta.url), 'utf8'));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
