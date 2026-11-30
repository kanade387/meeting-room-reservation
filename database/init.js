import { initializeDatabase, openDatabase } from './connection.js';
import { seedDemoData } from './demo-data.js';

const db = openDatabase();
try {
  initializeDatabase(db);
  if (process.argv.includes('--demo')) seedDemoData(db);
  console.log('数据库初始化完成。');
} finally {
  db.close();
}
