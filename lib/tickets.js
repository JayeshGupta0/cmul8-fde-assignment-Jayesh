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

function validateTextField(value, { requiredMessage, maxLength, fieldName }) {
  if (typeof value !== 'string') {
    return { error: requiredMessage };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { error: requiredMessage };
  }
  if (trimmed.length > maxLength) {
    return { error: `${fieldName} must be ${maxLength} characters or fewer.` };
  }
  return { value: trimmed };
}

export async function listTickets(db) {
  const rows = await db.queryAll('SELECT * FROM tickets ORDER BY id ASC');
  return {
    status: 200,
    body: rows.map(formatTicket),
  };
}

export async function createTicket(db, input) {
  const titleCheck = validateTextField(input?.title, {
    requiredMessage: 'Title and room are required.',
    maxLength: MAX_TITLE_LENGTH,
    fieldName: 'Title',
  });
  if (titleCheck.error) {
    return { status: 400, body: { error: titleCheck.error } };
  }

  const roomCheck = validateTextField(input?.room, {
    requiredMessage: 'Title and room are required.',
    maxLength: MAX_ROOM_LENGTH,
    fieldName: 'Room',
  });
  if (roomCheck.error) {
    return { status: 400, body: { error: roomCheck.error } };
  }

  const insertResult = await db.run(
    "INSERT INTO tickets (title, room, status, owner) VALUES (?, ?, 'open', NULL)",
    [titleCheck.value, roomCheck.value],
  );
  const created = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [insertResult.lastInsertRowid]);

  return {
    status: 201,
    body: { ticket: formatTicket(created) },
  };
}

export async function claimTicket(db, input) {
  const ticketId = parseTicketId(input?.ticketId);
  if (!ticketId) {
    return { status: 400, body: { error: 'A valid ticket ID is required.' } };
  }

  const volunteerCheck = validateTextField(input?.volunteer, {
    requiredMessage: 'A volunteer name is required.',
    maxLength: MAX_VOLUNTEER_LENGTH,
    fieldName: 'Volunteer name',
  });
  if (volunteerCheck.error) {
    return { status: 400, body: { error: volunteerCheck.error } };
  }

  const updateResult = await db.run(
    `UPDATE tickets
     SET owner = ?, status = 'in_progress'
     WHERE id = ?
       AND status = 'open'
       AND owner IS NULL`,
    [volunteerCheck.value, ticketId],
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

export async function resolveTicket(db, input) {
  const ticketId = parseTicketId(input?.ticketId);
  if (!ticketId) {
    return { status: 400, body: { error: 'A valid ticket ID is required.' } };
  }

  const noteCheck = validateTextField(input?.resolutionNote, {
    requiredMessage: 'A resolution note is required.',
    maxLength: MAX_RESOLUTION_LENGTH,
    fieldName: 'Resolution note',
  });
  if (noteCheck.error) {
    return { status: 400, body: { error: noteCheck.error } };
  }

  const updateResult = await db.run(
    `UPDATE tickets
     SET status = 'resolved',
         resolution_note = ?,
         resolved_at = CURRENT_TIMESTAMP
     WHERE id = ?
       AND status = 'in_progress'`,
    [noteCheck.value, ticketId],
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
    body: { error: 'Only an in-progress ticket can be resolved.' },
  };
}
