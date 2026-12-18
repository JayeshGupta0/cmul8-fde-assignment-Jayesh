import { initializeDatabase } from '../lib/db.js';

async function main() {
  const db = await initializeDatabase();
  const tickets = await db.queryAll('SELECT id, title, room, status, owner FROM tickets ORDER BY id ASC');
  console.log(`Database initialized (${db.kind}). ${tickets.length} ticket(s) present:`);
  for (const t of tickets) {
    console.log(`  #${t.id} [${t.status}] ${t.title} (${t.room}) - ${t.owner ?? 'Unclaimed'}`);
  }
}

main().catch((error) => {
  console.error('Database initialization failed:', error);
  process.exit(1);
});
