export const MAX_TITLE_LENGTH = 160;
export const MAX_ROOM_LENGTH = 160;
export const MAX_VOLUNTEER_LENGTH = 80;
export const MAX_RESOLUTION_LENGTH = 500;

export function formatTicket(row) {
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

export async function listTickets(db) {
  const rows = await db.queryAll('SELECT * FROM tickets ORDER BY id ASC');
  return {
    status: 200,
    body: rows.map(formatTicket),
  };
}

export function parseTicketId(rawId) {
  if (typeof rawId === 'number') {
    return Number.isSafeInteger(rawId) && rawId > 0 ? rawId : null;
  }
  if (typeof rawId === 'string' && /^\d+$/.test(rawId.trim())) {
    const parsed = Number(rawId.trim());
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export async function claimTicket(db, input) {
  const ticketId = parseTicketId(input?.ticketId);
  if (!ticketId) {
    return { status: 400, body: { error: 'A valid ticket ID is required.' } };
  }

  if (typeof input?.volunteer !== 'string') {
    return { status: 400, body: { error: 'A volunteer name is required.' } };
  }

  const volunteer = input.volunteer.trim();
  if (!volunteer) {
    return { status: 400, body: { error: 'A volunteer name is required.' } };
  }
  if (volunteer.length > MAX_VOLUNTEER_LENGTH) {
    return { status: 400, body: { error: `Volunteer name must be ${MAX_VOLUNTEER_LENGTH} characters or fewer.` } };
  }

  const updateResult = await db.run(
    `UPDATE tickets
     SET owner = ?, status = 'in_progress'
     WHERE id = ?
       AND status = 'open'
       AND owner IS NULL`,
    [volunteer, ticketId],
  );

  if (updateResult.rowsAffected === 1) {
    const updated = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
    return { status: 200, body: { ticket: formatTicket(updated) } };
  }

  const existing = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
  if (!existing) {
    return { status: 404, body: { error: 'Ticket not found.' } };
  }
  if (existing.status === 'resolved') {
    return { status: 409, body: { error: 'This ticket has already been resolved.' } };
  }

  return {
    status: 409,
    body: {
      error: existing.owner
        ? `This ticket has already been claimed by ${existing.owner}.`
        : 'This ticket has already been claimed by another volunteer.',
    },
  };
}

export async function createTicket(db, input) {
  if (typeof input?.title !== 'string' || typeof input?.room !== 'string') {
    return { status: 400, body: { error: 'Title and room are required.' } };
  }

  const title = input.title.trim();
  const room = input.room.trim();

  if (!title || !room) {
    return { status: 400, body: { error: 'Title and room are required.' } };
  }
  if (title.length > MAX_TITLE_LENGTH) {
    return { status: 400, body: { error: `Title must be ${MAX_TITLE_LENGTH} characters or fewer.` } };
  }
  if (room.length > MAX_ROOM_LENGTH) {
    return { status: 400, body: { error: `Room must be ${MAX_ROOM_LENGTH} characters or fewer.` } };
  }

  const insertResult = await db.run(
    "INSERT INTO tickets (title, room, status, owner) VALUES (?, ?, 'open', NULL)",
    [title, room],
  );
  const created = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [insertResult.lastInsertRowid]);

  return {
    status: 201,
    body: { ticket: formatTicket(created) },
  };
}
