export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function assertPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  return value;
}

export async function readJsonBody(req, maxBytes = 8192) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
        throw new HttpError(413, 'Request body is too large.');
      }
      try {
        return assertPlainObject(JSON.parse(req.body));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, 'Invalid JSON request body.');
      }
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > maxBytes) {
        throw new HttpError(413, 'Request body is too large.');
      }
      try {
        return assertPlainObject(JSON.parse(req.body.toString('utf8')));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, 'Invalid JSON request body.');
      }
    }
    return assertPlainObject(req.body);
  }

  let body = '';
  let totalBytes = 0;
  req.setEncoding('utf8');
  for await (const chunk of req) {
    totalBytes += Buffer.byteLength(chunk, 'utf8');
    if (totalBytes > maxBytes) {
      throw new HttpError(413, 'Request body is too large.');
    }
    body += chunk;
  }

  if (!body.trim()) {
    throw new HttpError(400, 'Invalid JSON request body.');
  }

  try {
    return assertPlainObject(JSON.parse(body));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Invalid JSON request body.');
  }
}

export async function handleApiRoute(req, res, handlers) {
  const handler = handlers[req.method];
  if (!handler) {
    res.setHeader('Allow', Object.keys(handlers).join(', '));
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  try {
    const result = await handler();
    return sendJson(res, result.status, result.body);
  } catch (error) {
    if (error instanceof HttpError) {
      return sendJson(res, error.status, { error: error.message });
    }
    console.error(error);
    return sendJson(res, 500, { error: 'Server error' });
  }
}
