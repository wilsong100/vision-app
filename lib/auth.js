import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (s) => createHash('sha256').update(s).digest();

// Returns an error Response, or null when the request may go ahead
export function checkAuth(req) {
  const expected = process.env.APP_PASSCODE;
  if (!expected || !process.env.ANTHROPIC_API_KEY) return Response.json({ error: 'not_configured' }, { status: 500 });
  const given = req.headers.get('x-passcode') || '';
  if (!timingSafeEqual(digest(given), digest(expected))) return Response.json({ error: 'bad_passcode' }, { status: 401 });
  return null;
}
