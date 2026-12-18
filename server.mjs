import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { initializeDatabase } from './lib/db.js';

const page = new URL('./index.html', import.meta.url);
const db = await initializeDatabase();

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function formatTicket(row) {
  return {
    id: Number(row.id),
    title: row.title,
    room: row.room && String(row.room).trim() ? row.room : 'Room not provided',
    status: row.status || (row.owner ? 'in_progress' : 'open'),
    owner: row.owner ?? null,
    resolution_note: row.resolution_note ?? null,
    created_at: row.created_at ?? null,
    resolved_at: row.resolved_at ?? null,
  };
}

async function readBody(req) {
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 8192) throw new Error('Body too large');
  }
  return JSON.parse(body);
}

const port = Number(process.env.PORT || 3030);
const host = process.env.HOST || '127.0.0.1';

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(readFileSync(page));
    }
    if (req.method === 'GET' && (path === '/tickets' || path === '/api/tickets')) {
      const rows = await db.queryAll('SELECT * FROM tickets ORDER BY id ASC');
      return json(res, 200, rows.map(formatTicket));
    }
    if (req.method === 'POST' && (path === '/claim' || path === '/api/claim')) {
      try {
        await readBody(req);
      } catch {
        return json(res, 400, { error: 'Invalid request body' });
      }
      return json(res, 501, { error: 'Claim is not implemented yet' });
    }
    return json(res, 404, { error: 'Unknown route' });
  } catch (error) {
    console.error(error);
    return json(res, 500, { error: 'Server error' });
  }
}).listen(port, host, () => console.log(`Open http://${host}:${port}`));
