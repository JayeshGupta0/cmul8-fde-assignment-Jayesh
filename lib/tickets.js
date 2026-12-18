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
