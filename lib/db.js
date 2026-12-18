import { fileURLToPath } from 'node:url';
import { syncDuplicateTags } from './tickets.js';

const DEFAULT_SQLITE_PATH = fileURLToPath(new URL('../desk.sqlite', import.meta.url));

let cachedAdapter = null;
let cachedKey = null;

function toPlainRow(row) {
  if (!row) return null;
  const plain = {};
  for (const key of Object.keys(row)) {
    const val = row[key];
    plain[key] = typeof val === 'bigint' ? Number(val) : val;
  }
  return plain;
}

/**
 * Create or reuse a database adapter backed by Turso/libSQL when
 * TURSO_DATABASE_URL is configured, or local node:sqlite otherwise.
 */
export async function getDb() {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const sqlitePath = process.env.SQLITE_DB_PATH?.trim() || DEFAULT_SQLITE_PATH;
  const key = tursoUrl ? `turso:${tursoUrl}` : `sqlite:${sqlitePath}`;

  if (cachedAdapter && cachedKey === key) {
    return cachedAdapter;
  }

  if (tursoUrl) {
    const { createClient } = await import('@libsql/client');
    const client = createClient({
      url: tursoUrl,
      authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
    });

    cachedAdapter = {
      kind: 'turso',
      async queryAll(sql, params = []) {
        const result = await client.execute({ sql, args: params });
        return result.rows.map(toPlainRow);
      },
      async queryOne(sql, params = []) {
        const result = await client.execute({ sql, args: params });
        return result.rows.length > 0 ? toPlainRow(result.rows[0]) : null;
      },
      async run(sql, params = []) {
        const result = await client.execute({ sql, args: params });
        return {
          rowsAffected: Number(result.rowsAffected ?? 0),
          lastInsertRowid: result.lastInsertRowid != null ? Number(result.lastInsertRowid) : null,
        };
      },
      close() {
        client.close();
      },
    };
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(sqlitePath);

    cachedAdapter = {
      kind: 'sqlite',
      async queryAll(sql, params = []) {
        return db.prepare(sql).all(...params).map(toPlainRow);
      },
      async queryOne(sql, params = []) {
        return toPlainRow(db.prepare(sql).get(...params));
      },
      async run(sql, params = []) {
        const result = db.prepare(sql).run(...params);
        return {
          rowsAffected: Number(result.changes ?? 0),
          lastInsertRowid: result.lastInsertRowid != null ? Number(result.lastInsertRowid) : null,
        };
      },
      close() {
        db.close();
      },
    };
  }

  cachedKey = key;
  return cachedAdapter;
}

/**
 * Create the tickets table and migrate columns if needed.
 */
export async function initializeDatabase() {
  const db = await getDb();

  await db.run(`
    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      room TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT 'No description provided',
      status TEXT NOT NULL DEFAULT 'open',
      owner TEXT,
      resolution_note TEXT,
      duplicate_of INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      resolved_at TEXT
    )
  `);

  // Upgrade an existing starter desk.sqlite table if it lacks the new columns.
  const columns = await db.queryAll('PRAGMA table_info(tickets)');
  const columnNames = new Set(columns.map((col) => col.name));

  if (!columnNames.has('room')) {
    await db.run("ALTER TABLE tickets ADD COLUMN room TEXT NOT NULL DEFAULT 'Room not provided'");
  }
  if (!columnNames.has('description')) {
    await db.run("ALTER TABLE tickets ADD COLUMN description TEXT NOT NULL DEFAULT 'No description provided'");
  }
  if (!columnNames.has('status')) {
    await db.run("ALTER TABLE tickets ADD COLUMN status TEXT NOT NULL DEFAULT 'open'");
  }
  if (!columnNames.has('owner')) {
    await db.run('ALTER TABLE tickets ADD COLUMN owner TEXT');
  }
  if (!columnNames.has('resolution_note')) {
    await db.run('ALTER TABLE tickets ADD COLUMN resolution_note TEXT');
  }
  if (!columnNames.has('duplicate_of')) {
    await db.run('ALTER TABLE tickets ADD COLUMN duplicate_of INTEGER');
  }
  if (!columnNames.has('created_at')) {
    await db.run('ALTER TABLE tickets ADD COLUMN created_at TEXT');
    await db.run('UPDATE tickets SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL');
  }
  if (!columnNames.has('resolved_at')) {
    await db.run('ALTER TABLE tickets ADD COLUMN resolved_at TEXT');
  }

  // Ensure any pre-existing owned starter row (such as Mira's #2) is in_progress.
  await db.run("UPDATE tickets SET status = 'in_progress' WHERE owner IS NOT NULL AND status = 'open'");

  await syncDuplicateTags(db);

  return db;
}

export function resetDbCache() {
  if (cachedAdapter?.close) {
    try {
      cachedAdapter.close();
    } catch {
      // Ignore already-closed handles during cleanup.
    }
  }
  cachedAdapter = null;
  cachedKey = null;
}
