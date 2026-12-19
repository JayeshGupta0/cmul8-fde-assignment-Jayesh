import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeDatabase } from './lib/db.js';
import { handleApiRoute, readJsonBody, sendJson } from './lib/http.js';
import {
  claimTicket,
  createTicket,
  deleteTicket,
  listTickets,
  resolveTicket,
  updateTicket,
} from './lib/tickets.js';

const page = new URL('./index.html', import.meta.url);

export function createAppServer(db) {
  return createServer((req, res) => handleRequest(req, res, db));
}

async function handleRequest(req, res, db) {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;

  if (req.method === 'GET' && path === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(readFileSync(page));
  }

  if (path === '/tickets' || path === '/api/tickets') {
    return handleApiRoute(req, res, {
      GET: () => listTickets(db),
      POST: async () => createTicket(db, await readJsonBody(req)),
      PATCH: async () => updateTicket(db, await readJsonBody(req)),
      DELETE: async () => {
        const queryId = url.searchParams.get('id');
        const input = queryId ? { ticketId: queryId } : await readJsonBody(req);
        return deleteTicket(db, input);
      },
    });
  }

  if (path === '/claim' || path === '/api/claim') {
    return handleApiRoute(req, res, {
      POST: async () => claimTicket(db, await readJsonBody(req)),
    });
  }

  if (path === '/resolve' || path === '/api/resolve') {
    return handleApiRoute(req, res, {
      POST: async () => resolveTicket(db, await readJsonBody(req)),
    });
  }

  return sendJson(res, 404, { error: 'Unknown route' });
}

export default async function handler(req, res) {
  const db = await initializeDatabase();
  return handleRequest(req, res, db);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const db = await initializeDatabase();
  const port = Number(process.env.PORT || 3030);
  const host = process.env.HOST || '127.0.0.1';
  createAppServer(db).listen(port, host, () => console.log(`Open http://${host}:${port}`));
}
