import { readFileSync } from 'node:fs';
import { listRooms } from './rooms.js';

const frontend = new URL('../frontend/', import.meta.url);
const pages = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/api.js', ['api.js', 'text/javascript']],
  ['/demo.js', ['demo.js', 'text/javascript']],
]);

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

export function createRequestHandler(db) {
  return (request, response) => {
    try {
      const { pathname } = new URL(request.url, 'http://localhost');
      if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET');
        return json(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: '请求方法不可用' } });
      }
      if (pathname === '/api/health') {
        db.prepare('SELECT 1').get();
        return json(response, 200, { data: { status: 'ok' } });
      }
      if (pathname === '/api/rooms') {
        return json(response, 200, { data: listRooms(db) });
      }
      const page = pages.get(pathname);
      if (page) {
        const [filename, contentType] = page;
        const content = readFileSync(new URL(filename, frontend));
        response.writeHead(200, { 'Content-Type': `${contentType}; charset=utf-8` });
        return response.end(content);
      }
      return json(response, 404, { error: { code: 'NOT_FOUND', message: '页面或接口不存在' } });
    } catch (error) {
      console.error(error);
      json(response, 500, { error: { code: 'INTERNAL_ERROR', message: '服务器暂时无法处理请求' } });
    }
  };
}
