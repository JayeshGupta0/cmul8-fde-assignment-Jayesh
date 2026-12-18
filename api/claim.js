import { getDb } from '../lib/db.js';
import { handleApiRoute, readJsonBody } from '../lib/http.js';
import { claimTicket } from '../lib/tickets.js';

export default async function handler(req, res) {
  const db = await getDb();
  return handleApiRoute(req, res, {
    POST: async () => claimTicket(db, await readJsonBody(req)),
  });
}
