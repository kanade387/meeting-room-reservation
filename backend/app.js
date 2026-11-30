import { readFileSync } from 'node:fs';
import { createApiHandler } from './api.js';
import { HttpError, sendError } from './http.js';

const frontend = new URL('../frontend/', import.meta.url);
const pages = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/api.js', ['api.js', 'text/javascript']],
  ['/demo.js', ['demo.js', 'text/javascript']],
]);

export function createRequestHandler(db) {
  const api = createApiHandler(db);
  return async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        return await api(request, response, url);
      }
      const page = pages.get(url.pathname);
      if (!page) throw new HttpError(404, 'NOT_FOUND', '页面不存在。');
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.setHeader('Allow', 'GET, HEAD');
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不可用。');
      }
      const [filename, contentType] = page;
      const content = readFileSync(new URL(filename, frontend));
      response.writeHead(200, { 'Content-Type': `${contentType}; charset=utf-8` });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch (error) {
      request.resume();
      if (response.headersSent) response.destroy();
      else sendError(response, error);
    }
  };
}
