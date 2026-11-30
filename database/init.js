import { initializeDatabase, openDatabase } from './connection.js';

const db = openDatabase();
try {
  initializeDatabase(db);
  console.log('数据库初始化完成。');
} finally {
  db.close();
}
