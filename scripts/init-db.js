import { initializeDatabase } from '../lib/db.js';

async function main() {
  const db = await initializeDatabase();
  if (process.argv.includes('--reset-sample')) {
    await db.run('DELETE FROM tickets');
    await db.run(`
      INSERT INTO tickets
        (id, title, room, description, status, owner, resolution_note, duplicate_of)
      VALUES
        (1, 'Printer offline', 'Room not provided', 'No description provided', 'open', NULL, NULL, NULL),
        (2, 'Projector flickers', 'Room not provided', 'No description provided', 'in_progress', 'Mira', NULL, NULL),
        (3, 'Printer offline', 'Room not provided', 'No description provided', 'open', NULL, NULL, NULL),
        (4, 'Wi-Fi drops in Room 6', 'Room not provided', 'No description provided', 'open', NULL, NULL, NULL)
    `);
  }
  const tickets = await db.queryAll('SELECT id, title, room, status, owner, duplicate_of FROM tickets ORDER BY id ASC');
  console.log(`Database initialized (${db.kind}). ${tickets.length} ticket(s) present:`);
  for (const t of tickets) {
    const dup = t.duplicate_of != null ? ` [duplicate of #${t.duplicate_of}]` : '';
    console.log(`  #${t.id} [${t.status}] ${t.title} (${t.room}) - ${t.owner ?? 'Unclaimed'}${dup}`);
  }
}

main().catch((error) => {
  console.error('Database initialization failed:', error);
  process.exit(1);
});
