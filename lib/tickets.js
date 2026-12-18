export const MAX_TITLE_LENGTH = 160;
export const MAX_ROOM_LENGTH = 160;
export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_VOLUNTEER_LENGTH = 80;
export const MAX_RESOLUTION_LENGTH = 500;

export function formatTicket(row) {
  return {
    id: Number(row.id),
    title: row.title,
    room: row.room && String(row.room).trim() ? row.room : 'Room not provided',
    description: row.description && String(row.description).trim()
      ? row.description
      : 'No description provided',
    status: row.status || (row.owner ? 'in_progress' : 'open'),
    owner: row.owner ?? null,
    resolution_note: row.resolution_note ?? null,
    duplicate_of: row.duplicate_of != null ? Number(row.duplicate_of) : null,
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

function validateOptionalTextField(value, { maxLength, fieldName, fallbackValue }) {
  if (value === undefined || value === null) {
    return { value: fallbackValue };
  }
  if (typeof value !== 'string') {
    return { error: `${fieldName} must be text.` };
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    return { error: `${fieldName} must be ${maxLength} characters or fewer.` };
  }
  return { value: trimmed || fallbackValue };
}

function validateTicketDetails(input) {
  const requiredMessage = 'Title and room are required.';
  const titleCheck = validateTextField(input?.title, {
    requiredMessage,
    maxLength: MAX_TITLE_LENGTH,
    fieldName: 'Title',
  });
  if (titleCheck.error) return titleCheck;

  const roomCheck = validateTextField(input?.room, {
    requiredMessage,
    maxLength: MAX_ROOM_LENGTH,
    fieldName: 'Room',
  });
  if (roomCheck.error) return roomCheck;

  const descriptionCheck = validateOptionalTextField(input?.description, {
    maxLength: MAX_DESCRIPTION_LENGTH,
    fieldName: 'Description',
    fallbackValue: 'No description provided',
  });
  if (descriptionCheck.error) return descriptionCheck;

  return {
    title: titleCheck.value,
    room: roomCheck.value,
    description: descriptionCheck.value,
  };
}

export async function syncDuplicateTags(db) {
  const rows = await db.queryAll('SELECT id, title, room, duplicate_of FROM tickets ORDER BY id ASC');
  const firstByKey = new Map();

  for (const row of rows) {
    const roomKey = String(row.room || '').trim().toLowerCase();
    const titleKey = String(row.title || '').trim().toLowerCase();
    const rowId = Number(row.id);

    let expectedDuplicateOf = null;
    if (roomKey && roomKey !== 'room not provided') {
      const key = `${titleKey}||${roomKey}`;
      if (firstByKey.has(key)) {
        expectedDuplicateOf = firstByKey.get(key);
      } else {
        firstByKey.set(key, rowId);
      }
    }

    const currentDuplicateOf = row.duplicate_of != null ? Number(row.duplicate_of) : null;
    if (currentDuplicateOf !== expectedDuplicateOf) {
      await db.run('UPDATE tickets SET duplicate_of = ? WHERE id = ?', [expectedDuplicateOf, rowId]);
    }
  }
}

export async function listTickets(db) {
  const rows = await db.queryAll('SELECT * FROM tickets ORDER BY id ASC');
  return {
    status: 200,
    body: rows.map(formatTicket),
  };
}

export async function createTicket(db, input) {
  const details = validateTicketDetails(input);
  if (details.error) {
    return { status: 400, body: { error: details.error } };
  }

  const insertResult = await db.run(
    "INSERT INTO tickets (title, room, description, status, owner) VALUES (?, ?, ?, 'open', NULL)",
    [details.title, details.room, details.description],
  );
  await syncDuplicateTags(db);

  const created = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [insertResult.lastInsertRowid]);
  return {
    status: 201,
    body: { ticket: formatTicket(created) },
  };
}

export async function updateTicket(db, input) {
  const ticketId = parseTicketId(input?.ticketId);
  if (!ticketId) {
    return { status: 400, body: { error: 'A valid ticket ID is required.' } };
  }

  const existing = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
  if (!existing) {
    return { status: 404, body: { error: 'Ticket not found.' } };
  }

  const details = validateTicketDetails(input);
  if (details.error) {
    return { status: 400, body: { error: details.error } };
  }

  let nextResolutionNote = existing.resolution_note ?? null;
  if (existing.status === 'resolved' && input?.resolutionNote !== undefined) {
    const noteCheck = validateTextField(input.resolutionNote, {
      requiredMessage: 'A resolution note is required.',
      maxLength: MAX_RESOLUTION_LENGTH,
      fieldName: 'Resolution note',
    });
    if (noteCheck.error) {
      return { status: 400, body: { error: noteCheck.error } };
    }
    nextResolutionNote = noteCheck.value;
  }

  await db.run(
    `UPDATE tickets
     SET title = ?, room = ?, description = ?, resolution_note = ?
     WHERE id = ?`,
    [details.title, details.room, details.description, nextResolutionNote, ticketId],
  );
  await syncDuplicateTags(db);

  const updated = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
  return {
    status: 200,
    body: { ticket: formatTicket(updated) },
  };
}

export async function deleteTicket(db, input) {
  const ticketId = parseTicketId(input?.ticketId);
  if (!ticketId) {
    return { status: 400, body: { error: 'A valid ticket ID is required.' } };
  }

  const result = await db.run(
    "DELETE FROM tickets WHERE id = ? AND status != 'resolved'",
    [ticketId],
  );
  if (result.rowsAffected === 0) {
    const existing = await db.queryOne('SELECT id, status FROM tickets WHERE id = ?', [ticketId]);
    if (!existing) {
      return { status: 404, body: { error: 'Ticket not found.' } };
    }
    if (existing.status === 'resolved') {
      return { status: 409, body: { error: 'Resolved tickets cannot be deleted.' } };
    }
    return { status: 409, body: { error: 'Ticket cannot be deleted.' } };
  }

  await syncDuplicateTags(db);
  return {
    status: 200,
    body: { deletedId: ticketId },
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

  const volunteerCheck = validateTextField(input?.volunteer, {
    requiredMessage: 'A volunteer name is required.',
    maxLength: MAX_VOLUNTEER_LENGTH,
    fieldName: 'Volunteer name',
  });
  if (volunteerCheck.error) {
    return { status: 400, body: { error: volunteerCheck.error } };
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
       AND status = 'in_progress'
       AND owner = ?`,
    [noteCheck.value, ticketId, volunteerCheck.value],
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
  if (existing.status === 'in_progress' && existing.owner !== volunteerCheck.value) {
    return {
      status: 409,
      body: { error: 'Only the assigned volunteer can resolve this ticket.' },
    };
  }

  return {
    status: 409,
    body: { error: 'Only an in-progress ticket can be resolved.' },
  };
}
