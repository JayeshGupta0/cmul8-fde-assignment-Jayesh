import { getDb } from '../lib/db.js';
import { handleApiRoute, readJsonBody } from '../lib/http.js';
import { createTicket, deleteTicket, listTickets, updateTicket } from '../lib/tickets.js';

function getDeleteInput(req) {
  const url = new URL(req.url || '/', 'http://localhost');
  const queryId = url.searchParams.get('id');
  if (queryId) {
    return Promise.resolve({ ticketId: queryId });
  }
  return readJsonBody(req);
}

export default async function handler(req, res) {
  const db = await getDb();
  return handleApiRoute(req, res, {
    GET: () => listTickets(db),
    POST: async () => createTicket(db, await readJsonBody(req)),
    PATCH: async () => updateTicket(db, await readJsonBody(req)),
    PUT: async () => updateTicket(db, await readJsonBody(req)),
    DELETE: async () => deleteTicket(db, await getDeleteInput(req)),
  });
}
