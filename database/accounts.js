import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DataError } from './errors.js';

const keyLength = 64;

export function hashPassword(password) {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, keyLength);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export function verifyPassword(password, hash) {
  if (typeof password !== 'string' || typeof hash !== 'string') return false;
  const match = /^scrypt\$([\da-f]{32})\$([\da-f]{128})$/.exec(hash);
  if (!match) return false;
  const [, salt, key] = match;
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, 'hex'), keyLength), Buffer.from(key, 'hex'));
}

export function findAccount(db, username) {
  return db.prepare(`
    SELECT id, username, role, password_hash AS passwordHash FROM users WHERE username = ?
  `).get(username);
}

export function createAccount(db, { username, password, role }) {
  if (typeof username !== 'string' || !username.trim() ||
      typeof password !== 'string' || !password || !['user', 'admin'].includes(role)) {
    throw new DataError('INVALID_ACCOUNT', '请填写用户名、密码和有效的账号角色。');
  }
  const account = db.prepare(`
    INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)
    ON CONFLICT (username) DO NOTHING RETURNING id, username, role
  `).get(username.trim(), hashPassword(password), role);
  if (!account) throw new DataError('USERNAME_EXISTS', '该用户名已存在。');
  return account;
}
