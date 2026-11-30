import { createServer } from 'node:http';
import { migrateRoomNumbers, openDatabase } from '../database/connection.js';
import { createRequestHandler } from './app.js';

const db = openDatabase();
try {
  db.prepare('SELECT id FROM rooms LIMIT 0').all();
} catch {
  db.close();
  console.error('数据库尚未初始化，请先运行 npm run db:init。');
  process.exit(1);
}

try {
  migrateRoomNumbers(db);
} catch (error) {
  db.close();
  console.error('会议室房号规则升级失败：', error.message);
  process.exit(1);
}

const server = createServer(createRequestHandler(db));
server.on('close', () => db.close());
server.listen(Number(process.env.PORT ?? 3000), '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${server.address().port}`);
});
