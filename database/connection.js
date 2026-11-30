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

export function writeTransaction(db, operation) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function initializeDatabase(db) {
  migrateDatabase(db);
  writeTransaction(db, () => {
    for (const filename of ['schema.sql', 'seed.sql']) {
      db.exec(readFileSync(new URL(filename, import.meta.url), 'utf8'));
    }
  });
}

export function migrateDatabase(db) {
  migrateRoomNumbers(db);
  const missingCreationTime = db.prepare(`
    SELECT 1
    WHERE EXISTS (SELECT 1 FROM pragma_table_info('rooms'))
      AND NOT EXISTS (SELECT 1 FROM pragma_table_info('rooms') WHERE name = 'created_at')
  `);
  if (missingCreationTime.get()) {
    writeTransaction(db, () => {
      if (missingCreationTime.get()) db.exec('ALTER TABLE rooms ADD COLUMN created_at TEXT');
    });
  }
}

function hasLegacyRoomNumberConstraint(db) {
  return db.prepare(`
    SELECT 1 FROM pragma_index_list('rooms') AS idx
    JOIN pragma_index_info(idx.name) AS col
    WHERE idx.origin = 'u'
    GROUP BY idx.name
    HAVING count(*) = 1 AND min(col.name) = 'room_number'
  `).get() !== undefined;
}

export function migrateRoomNumbers(db) {
  if (!hasLegacyRoomNumberConstraint(db)) return;
  const { foreign_keys: foreignKeys } = db.prepare('PRAGMA foreign_keys').get();
  // Rebuild the parent table without changing the room IDs used by reservations.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    writeTransaction(db, () => {
      if (!hasLegacyRoomNumberConstraint(db)) return;
      db.exec(readFileSync(new URL('./migrate-room-numbers.sql', import.meta.url), 'utf8'));
      if (db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('会议室迁移后的外键校验失败。');
      }
    });
  } finally {
    db.exec(`PRAGMA foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`);
  }
}
