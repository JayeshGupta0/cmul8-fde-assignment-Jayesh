import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeDatabase } from './lib/db.js';
import { HttpError, readJsonBody, sendJson } from './lib/http.js';
import { claimTicket, createTicket, listTickets, resolveTicket } from './lib/tickets.js';

const page = new URL('./index.html', import.meta.url);

export function createAppServer(db) {
  return createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    try {
      if (req.method === 'GET' && path === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(readFileSync(page));
      }
      if (req.method === 'GET' && (path === '/tickets' || path === '/api/tickets')) {
        const result = await listTickets(db);
        return sendJson(res, result.status, result.body);
      }
      if (req.method === 'POST' && (path === '/tickets' || path === '/api/tickets')) {
        const input = await readJsonBody(req);
        const result = await createTicket(db, input);
        return sendJson(res, result.status, result.body);
      }
      if (req.method === 'POST' && (path === '/claim' || path === '/api/claim')) {
        const input = await readJsonBody(req);
        const result = await claimTicket(db, input);
        return sendJson(res, result.status, result.body);
      }
      if (req.method === 'POST' && (path === '/resolve' || path === '/api/resolve')) {
        const input = await readJsonBody(req);
        const result = await resolveTicket(db, input);
        return sendJson(res, result.status, result.body);
      }
      return sendJson(res, 404, { error: 'Unknown route' });
    } catch (error) {
      if (error instanceof HttpError) {
        return sendJson(res, error.status, { error: error.message });
      }
      console.error(error);
      return sendJson(res, 500, { error: 'Server error' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const db = await initializeDatabase();
  const port = Number(process.env.PORT || 3030);
  const host = process.env.HOST || '127.0.0.1';
  createAppServer(db).listen(port, host, () => console.log(`Open http://${host}:${port}`));
}
