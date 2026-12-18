import { getDb } from '../lib/db.js';
import { handleApiRoute, readJsonBody } from '../lib/http.js';
import { createTicket, listTickets } from '../lib/tickets.js';

export default async function handler(req, res) {
  const db = await getDb();
  return handleApiRoute(req, res, {
    GET: () => listTickets(db),
    POST: async () => createTicket(db, await readJsonBody(req)),
  });
}
