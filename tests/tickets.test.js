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

  const db = await initializeDatabase({ seed: false });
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

function invokeVercelHandler(handler, { method = 'GET', url = '/api/tickets', body = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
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

  it('starts with an empty queue when initialized without hardcoded tickets', async () => {
    const { status, data } = await requestJson(ctx.baseUrl, '/tickets');
    assert.equal(status, 200);
    assert.deepEqual(data, []);

    await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Printer offline',
      room: 'Lab 1',
    });
    await initializeDatabase({ seed: false });
    const afterReinit = await requestJson(ctx.baseUrl, '/api/tickets');
    assert.equal(afterReinit.data.length, 1);
  });

  it('requires title and room, allows optional description, and tags 2nd+ duplicates with same title and room', async () => {
    const emptyTitle = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: '   ',
      room: 'Lab 3',
      description: 'Paper jam',
    });
    assert.equal(emptyTitle.status, 400);
    assert.equal(emptyTitle.data.error, 'Title and room are required.');

    const emptyRoom = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Printer offline',
      room: '  ',
      description: 'Paper jam',
    });
    assert.equal(emptyRoom.status, 400);
    assert.equal(emptyRoom.data.error, 'Title and room are required.');

    const badJson = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', '{bad json');
    assert.equal(badJson.status, 400);

    // 1st ticket in Lab 3 (with description)
    const first = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: '  Printer offline  ',
      room: '  Lab 3  ',
      description: '  Shows error code E3 on screen.  ',
    });
    // Same title in a DIFFERENT room is NOT a duplicate; optional description omitted
    const differentRoom = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Printer offline',
      room: 'Room 104',
    });
    // 2nd ticket with SAME title and SAME room (case-insensitive) gets duplicate tag; whitespace description defaults
    const secondSame = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'printer offline',
      room: 'lab 3',
      description: '   ',
    });
    // 3rd ticket with SAME title and SAME room also gets duplicate tag pointing to 1st
    const thirdSame = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Printer offline',
      room: 'Lab 3',
      description: 'Reported again before class.',
    });

    assert.equal(first.status, 201);
    assert.equal(first.data.ticket.id, 1);
    assert.equal(first.data.ticket.title, 'Printer offline');
    assert.equal(first.data.ticket.room, 'Lab 3');
    assert.equal(first.data.ticket.description, 'Shows error code E3 on screen.');
    assert.equal(first.data.ticket.duplicate_of, null);

    assert.equal(differentRoom.status, 201);
    assert.equal(differentRoom.data.ticket.id, 2);
    assert.equal(differentRoom.data.ticket.description, 'No description provided');
    assert.equal(differentRoom.data.ticket.duplicate_of, null);

    assert.equal(secondSame.status, 201);
    assert.equal(secondSame.data.ticket.id, 3);
    assert.equal(secondSame.data.ticket.description, 'No description provided');
    assert.equal(secondSame.data.ticket.duplicate_of, 1);

    assert.equal(thirdSame.status, 201);
    assert.equal(thirdSame.data.ticket.id, 4);
    assert.equal(thirdSame.data.ticket.duplicate_of, 1);
  });

  it('handles atomic ticket claiming and rejects competing claims', async () => {
    const created = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Printer offline',
      room: 'Lab 3',
    });
    const ticketId = created.data.ticket.id;

    const blankVolunteer = await requestJson(ctx.baseUrl, '/api/claim', 'POST', {
      ticketId,
      volunteer: '   ',
    });
    assert.equal(blankVolunteer.status, 400);
    assert.equal(blankVolunteer.data.error, 'A volunteer name is required.');

    const [claimA, claimB] = await Promise.all([
      requestJson(ctx.baseUrl, '/api/claim', 'POST', { ticketId, volunteer: 'Jayesh' }),
      requestJson(ctx.baseUrl, '/api/claim', 'POST', { ticketId, volunteer: 'Aarav' }),
    ]);

    const successes = [claimA, claimB].filter((r) => r.status === 200);
    const conflicts = [claimA, claimB].filter((r) => r.status === 409);

    assert.equal(successes.length, 1);
    assert.equal(conflicts.length, 1);

    const winner = successes[0].data.ticket.owner;
    assert.equal(successes[0].data.ticket.status, 'in_progress');
    assert.equal(conflicts[0].data.error, `This ticket has already been claimed by ${winner}.`);
  });

  it('enforces resolution rules and prevents repeat claims or resolutions', async () => {
    const openTicket = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Printer offline',
      room: 'Lab 1',
    });
    const inProgressTicket = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Projector flickers',
      room: 'Room 201',
    });
    await requestJson(ctx.baseUrl, '/api/claim', 'POST', {
      ticketId: inProgressTicket.data.ticket.id,
      volunteer: 'Mira',
    });

    const resolveOpen = await requestJson(ctx.baseUrl, '/api/resolve', 'POST', {
      ticketId: openTicket.data.ticket.id,
      volunteer: 'Mira',
      resolutionNote: 'Tried fixing it',
    });
    assert.equal(resolveOpen.status, 409);
    assert.equal(resolveOpen.data.error, 'Only an in-progress ticket can be resolved.');

    const blankNote = await requestJson(ctx.baseUrl, '/api/resolve', 'POST', {
      ticketId: inProgressTicket.data.ticket.id,
      volunteer: 'Mira',
      resolutionNote: '   ',
    });
    assert.equal(blankNote.status, 400);
    assert.equal(blankNote.data.error, 'A resolution note is required.');

    const wrongVolunteer = await requestJson(ctx.baseUrl, '/api/resolve', 'POST', {
      ticketId: inProgressTicket.data.ticket.id,
      volunteer: 'Aarav',
      resolutionNote: 'Replaced projector HDMI cable.',
    });
    assert.equal(wrongVolunteer.status, 409);
    assert.equal(wrongVolunteer.data.error, 'Only the assigned volunteer can resolve this ticket.');

    const resolved = await requestJson(ctx.baseUrl, '/api/resolve', 'POST', {
      ticketId: inProgressTicket.data.ticket.id,
      volunteer: 'Mira',
      resolutionNote: '  Replaced projector HDMI cable.  ',
    });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.data.ticket.status, 'resolved');
    assert.equal(resolved.data.ticket.owner, 'Mira');
    assert.equal(resolved.data.ticket.resolution_note, 'Replaced projector HDMI cable.');
    assert.ok(resolved.data.ticket.resolved_at);

    const claimResolved = await requestJson(ctx.baseUrl, '/api/claim', 'POST', {
      ticketId: inProgressTicket.data.ticket.id,
      volunteer: 'Jayesh',
    });
    assert.equal(claimResolved.status, 409);
    assert.equal(claimResolved.data.error, 'This ticket has already been resolved.');
  });

  it('updates and deletes tickets while keeping duplicate tags consistent', async () => {
    const first = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Monitor dark',
      room: 'Lab 2',
      description: 'Screen stays black after boot.',
    });
    const second = await requestJson(ctx.baseUrl, '/api/tickets', 'POST', {
      title: 'Monitor dark',
      room: 'Lab 2',
      description: 'Second report for Lab 2.',
    });
    assert.equal(first.data.ticket.duplicate_of, null);
    assert.equal(second.data.ticket.duplicate_of, first.data.ticket.id);

    // Reject blank room on update
    const invalidUpdate = await requestJson(ctx.baseUrl, '/api/tickets', 'PATCH', {
      ticketId: second.data.ticket.id,
      title: 'Monitor dark',
      room: '   ',
      description: 'Updated note',
    });
    assert.equal(invalidUpdate.status, 400);
    assert.equal(invalidUpdate.data.error, 'Title and room are required.');

    // Updating second ticket to a different room removes its duplicate tag
    const movedRoom = await requestJson(ctx.baseUrl, '/api/tickets', 'PATCH', {
      ticketId: second.data.ticket.id,
      title: 'Monitor dark',
      room: 'Lab 5',
      description: 'Actually in Lab 5, power strip was off.',
    });
    assert.equal(movedRoom.status, 200);
    assert.equal(movedRoom.data.ticket.room, 'Lab 5');
    assert.equal(movedRoom.data.ticket.duplicate_of, null);

    // Move it back to Lab 2 -> duplicate tag returns; then delete first -> tag clears
    await requestJson(ctx.baseUrl, '/api/tickets', 'PATCH', {
      ticketId: second.data.ticket.id,
      title: 'Monitor dark',
      room: 'Lab 2',
      description: 'Confirmed Lab 2.',
    });
    const deleted = await requestJson(ctx.baseUrl, '/api/tickets', 'DELETE', {
      ticketId: first.data.ticket.id,
    });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.data.deletedId, first.data.ticket.id);

    const listAfterDelete = await requestJson(ctx.baseUrl, '/api/tickets');
    assert.equal(listAfterDelete.data.find((t) => t.id === first.data.ticket.id), undefined);
    const remaining = listAfterDelete.data.find((t) => t.id === second.data.ticket.id);
    assert.equal(remaining.duplicate_of, null);

    const deleteMissing = await requestJson(ctx.baseUrl, '/api/tickets', 'DELETE', { ticketId: 999 });
    assert.equal(deleteMissing.status, 404);

    // Resolved tickets cannot be deleted
    await requestJson(ctx.baseUrl, '/api/claim', 'POST', {
      ticketId: second.data.ticket.id,
      volunteer: 'Jayesh',
    });
    await requestJson(ctx.baseUrl, '/api/resolve', 'POST', {
      ticketId: second.data.ticket.id,
      volunteer: 'Jayesh',
      resolutionNote: 'Replaced power cable.',
    });
    const deleteResolved = await requestJson(
      ctx.baseUrl,
      `/api/tickets?id=${second.data.ticket.id}`,
      'DELETE',
    );
    assert.equal(deleteResolved.status, 409);
    assert.equal(deleteResolved.data.error, 'Resolved tickets cannot be deleted.');

    const listAfterResolvedDelete = await requestJson(ctx.baseUrl, '/api/tickets');
    assert.ok(listAfterResolvedDelete.data.find((t) => t.id === second.data.ticket.id));
  });

  it('persists tickets across server restarts and works via Vercel serverless handlers', async () => {
    const created = await invokeVercelHandler(ticketsHandler, {
      method: 'POST',
      body: { title: 'Paper jam', room: 'Library 2F', description: 'Tray 2 jammed.' },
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

    const updatedResolved = await invokeVercelHandler(ticketsHandler, {
      method: 'PATCH',
      body: {
        ticketId: createdId,
        title: 'Paper jam',
        room: 'Library 2F',
        description: 'Tray 2 jammed with torn sheet.',
        resolutionNote: 'Cleared tray roller and tested 5 pages.',
      },
    });
    assert.equal(updatedResolved.status, 200);
    assert.equal(updatedResolved.data.ticket.resolution_note, 'Cleared tray roller and tested 5 pages.');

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
      assert.equal(saved.description, 'Tray 2 jammed with torn sheet.');
      assert.equal(saved.resolution_note, 'Cleared tray roller and tested 5 pages.');
    } finally {
      await new Promise((resolve) => restarted.close(resolve));
      ctx = null;
    }
  });
});
