import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const page = new URL('./index.html', import.meta.url);
const db = new DatabaseSync(fileURLToPath(new URL('./desk.sqlite', import.meta.url)));
db.exec(`
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    owner TEXT
  );
  INSERT OR IGNORE INTO tickets (id, title, owner) VALUES
    (1, 'Printer offline', NULL),
    (2, 'Projector flickers', 'Mira'),
    (3, 'Printer offline', NULL),
    (4, 'Wi-Fi drops in Room 6', NULL);
`);

function json(res, status, data) {
  res.writeHead(status, {'Content-Type': 'application/json'});
  res.end(JSON.stringify(data));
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

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      return res.end(readFileSync(page));
    }
    if (req.method === 'GET' && path === '/tickets') {
      return json(res, 200, db.prepare('SELECT * FROM tickets ORDER BY id').all());
    }
    if (req.method === 'POST' && path === '/claim') {
      let input;
      try {
        input = await readBody(req);
      } catch {
        return json(res, 400, {error: 'Invalid request body'});
      }
      // TODO: Validate input, save the claim and return a useful response.
      return json(res, 501, {error: 'Claim is not implemented yet'});
    }
    json(res, 404, {error: 'Unknown route'});
  } catch (error) {
    console.error(error);
    json(res, 500, {error: 'Server error'});
  }
}).listen(3030, '127.0.0.1', () => console.log('Open http://127.0.0.1:3030'));
