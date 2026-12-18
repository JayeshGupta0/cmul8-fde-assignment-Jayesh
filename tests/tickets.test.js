import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';

import { initializeDatabase, resetDbCache } from '../lib/db.js';
import { createAppServer } from '../server.mjs';
import ticketsHandler from '../api/tickets.js';
import claimHandler from '../api/claim.js';
import resolveHandler from '../api/resolve.js';

const tempDir = mkdtempSync(join(tmpdir(), 'campus-helpdesk-test-'));
let dbCounter = 0;

function nextDbPath() {
  dbCounter += 1;
  return join(tempDir, `desk-${dbCounter}.sqlite`);
}

async function startTestServer() {
  resetDbCache();
  process.env.SQLITE_DB_PATH = nextDbPath();
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;

  const db = await initializeDatabase();
  const server = createAppServer(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    db,
    baseUrl,
    dbPath: process.env.SQLITE_DB_PATH,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function requestJson(baseUrl, path, method = 'GET', body = undefined) {
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, options);
  const data = await res.json();
  return { status: res.status, data };
}

function invokeVercelHandler(handler, { method = 'GET', body = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    if (body !== undefined) {
      req.body = body;
    }

    const headers = {};
    let statusCode = 200;
    const res = {
      setHeader(name, value) {
        headers[name.toLowerCase()] = value;
      },
      writeHead(code, hdrs = {}) {
        statusCode = code;
        for (const [k, v] of Object.entries(hdrs)) {
          headers[k.toLowerCase()] = v;
        }
      },
      end(chunk = '') {
        try {
          resolve({
            status: statusCode,
            headers,
            data: chunk ? JSON.parse(chunk) : null,
          });
        } catch (err) {
          reject(err);
        }
      },
    };

    Promise.resolve(handler(req, res)).catch(reject);
  });
}

after(() => {
  resetDbCache();
  delete process.env.SQLITE_DB_PATH;
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Campus Help Desk API', () => {
  let ctx;

  beforeEach(async () => {
    if (ctx) await ctx.close();
    ctx = await startTestServer();
  });

  after(async () => {
    if (ctx) await ctx.close();
    resetDbCache();
  });

  it('seeds the 4 starter tickets with preserved IDs and Mira in progress', async () => {
    const { status, data } = await requestJson(ctx.baseUrl, '/tickets');
    assert.equal(status, 200);
    assert.equal(data.length, 4);
    assert.deepEqual(
      data.map((t) => ({ id: t.id, title: t.title, room: t.room, status: t.status, owner: t.owner })),
      [
        { id: 1, title: 'Printer offline', room: 'Room not provided', status: 'open', owner: null },
        { id: 2, title: 'Projector flickers', room: 'Room not provided', status: 'in_progress', owner: 'Mira' },
        { id: 3, title: 'Printer offline', room: 'Room not provided', status: 'open', owner: null },
        { id: 4, title: 'Wi-Fi drops in Room 6', room: 'Room not provided', status: 'open', owner: null },
      ],
    );

    // Re-running initialization must not duplicate or overwrite tickets.
    await initializeDatabase();
    const afterReinit = await requestJson(ctx.baseUrl, '/api/tickets');
    assert.equal(afterReinit.data.length, 4);
  });

  it('validates ticket creation and assigns unique IDs to identical titles', async () => {
    const emptyTitle = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', { title: '   ', room: 'Lab 3' });
    assert.equal(emptyTitle.status, 400);
    assert.equal(emptyTitle.data.error, 'Title and room are required.');

    const emptyRoom = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', { title: 'Printer offline', room: '  ' });
    assert.equal(emptyRoom.status, 400);
    assert.equal(emptyRoom.data.error, 'Title and room are required.');

    const badJson = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', '{bad json');
    assert.equal(badJson.status, 400);

    const first = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: '  Printer offline  ',
      room: '  Lab 3  ',
    });
    const second = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Printer offline',
      room: 'Room 104',
    });

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(first.data.ticket.id, 5);
    assert.equal(second.data.ticket.id, 6);
    assert.equal(first.data.ticket.title, 'Printer offline');
    assert.equal(first.data.ticket.room, 'Lab 3');
    assert.equal(first.data.ticket.status, 'open');
  });

  it('handles atomic ticket claiming and rejects competing claims', async () => {
    const blankVolunteer = await requestJson(ctx.baseUrl, '/api/claim', 'POST', {
      ticketId: 1,
      volunteer: '   ',
    });
    assert.equal(blankVolunteer.status, 400);
    assert.equal(blankVolunteer.data.error, 'A volunteer name is required.');

    const [claimA, claimB] = await Promise.all([
      requestJson(ctx.baseUrl, '/api/claim', 'POST', { ticketId: 1, volunteer: 'Jayesh' }),
      requestJson(ctx.baseUrl, '/api/claim', 'POST', { ticketId: 1, volunteer: 'Aarav' }),
    ]);

    const successes = [claimA, claimB].filter((r) => r.status === 200);
    const conflicts = [claimA, claimB].filter((r) => r.status === 409);

    assert.equal(successes.length, 1);
    assert.equal(conflicts.length, 1);

    const winner = successes[0].data.ticket.owner;
    assert.equal(successes[0].data.ticket.status, 'in_progress');
    assert.equal(conflicts[0].data.error, `This ticket has already been claimed by ${winner}.`);

    const missing = await requestJson(ctx.baseUrl, '/api/claim', 'POST', { ticketId: 999, volunteer: 'Jayesh' });
    assert.equal(missing.status, 404);
  });

  it('enforces resolution rules and prevents repeat claims or resolutions', async () => {
    // Open ticket cannot be resolved.
    const resolveOpen = await requestJson(ctx.baseUrl, '/api/resolve', 'POST', {
      ticketId: 1,
      resolutionNote: 'Tried fixing it',
    });
    assert.equal(resolveOpen.status, 409);
    assert.equal(resolveOpen.data.error, 'Only an in-progress ticket can be resolved.');

    // Blank resolution note fails.
    const blankNote = await requestJson(ctx.baseUrl, '/api/resolve', 'POST', {
      ticketId: 2,
      volunteer: 'Mira',
      resolutionNote: '   ',
    });
    assert.equal(blankNote.status, 400);
    assert.equal(blankNote.data.error, 'A resolution note is required.');

    // Valid resolution succeeds.
    const resolved = await requestJson(ctx.baseUrl, '/api/resolve', 'POST', {
      ticketId: 2,
      volunteer: 'Mira',
      resolutionNote: '  Replaced projector HDMI cable.  ',
    });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.data.ticket.status, 'resolved');
    assert.equal(resolved.data.ticket.owner, 'Mira');
    assert.equal(resolved.data.ticket.resolution_note, 'Replaced projector HDMI cable.');
    assert.ok(resolved.data.ticket.resolved_at);

    // Resolved ticket cannot be claimed or resolved again.
    const claimResolved = await requestJson(ctx.baseUrl, '/api/claim', 'POST', {
      ticketId: 2,
      volunteer: 'Jayesh',
    });
    assert.equal(claimResolved.status, 409);
    assert.equal(claimResolved.data.error, 'This ticket has already been resolved.');

    const resolveAgain = await requestJson(ctx.baseUrl, '/api/resolve', 'POST', {
      ticketId: 2,
      resolutionNote: 'Duplicate note',
    });
    assert.equal(resolveAgain.status, 409);
    assert.equal(resolveAgain.data.error, 'This ticket has already been resolved.');
  });

  it('persists tickets across server restarts and works via Vercel serverless handlers', async () => {
    const created = await invokeVercelHandler(ticketsHandler, {
      method: 'POST',
      body: { title: 'Paper jam', room: 'Library 2F' },
    });
    assert.equal(created.status, 201);
    const createdId = created.data.ticket.id;

    const claimed = await invokeVercelHandler(claimHandler, {
      method: 'POST',
      body: { ticketId: createdId, volunteer: 'Jayesh' },
    });
    assert.equal(claimed.status, 200);

    const resolved = await invokeVercelHandler(resolveHandler, {
      method: 'POST',
      body: { ticketId: createdId, volunteer: 'Jayesh', resolutionNote: 'Cleared tray roller.' },
    });
    assert.equal(resolved.status, 200);

    // Simulate server restart against the same database file.
    await ctx.close();
    resetDbCache();
    process.env.SQLITE_DB_PATH = ctx.dbPath;
    const db = await initializeDatabase();
    const restarted = createAppServer(db);
    await new Promise((resolve) => restarted.listen(0, '127.0.0.1', resolve));
    const restartedUrl = `http://127.0.0.1:${restarted.address().port}`;

    try {
      const list = await requestJson(restartedUrl, '/api/tickets');
      const saved = list.data.find((t) => t.id === createdId);
      assert.ok(saved);
      assert.equal(saved.owner, 'Jayesh');
      assert.equal(saved.status, 'resolved');
      assert.equal(saved.resolution_note, 'Cleared tray roller.');
    } finally {
      await new Promise((resolve) => restarted.close(resolve));
      ctx = null;
    }
  });
});
