import Anthropic from '@anthropic-ai/sdk';
import { createHash, timingSafeEqual } from 'node:crypto';

export const runtime = 'nodejs';
export const maxDuration = 30;

const SYSTEM = `You are helping a person with low vision. Your reply is read aloud.
Answer the question first, in one to three short plain sentences, with no markdown.
Give positions such as "second from the left on the top shelf".
If the photo is blurry, dark, cut off or you are not sure, say so and say how to move the camera.
Never guess text, medicine names or doses.`;

const digest = (s) => createHash('sha256').update(s).digest();
const fail = (error, status) => Response.json({ error }, { status });

export async function POST(req) {
  const expected = process.env.APP_PASSCODE;
  if (!expected || !process.env.ANTHROPIC_API_KEY) return fail('not_configured', 500);
  const given = req.headers.get('x-passcode') || '';
  if (!timingSafeEqual(digest(given), digest(expected))) return fail('bad_passcode', 401);

  let body;
  try { body = await req.json(); } catch { return fail('bad_request', 400); }
  const { image, question = '', check } = body || {};
  if (check) return Response.json({ ok: true });
  if (typeof image !== 'string' || !image || image.length > 3_000_000 || typeof question !== 'string')
    return fail('bad_request', 400);

  try {
    const message = await new Anthropic().messages.create({
      model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
      max_tokens: 1024,
      system: SYSTEM,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
        { type: 'text', text: question.trim().slice(0, 500) || 'Briefly describe what is in this picture.' },
      ] }],
    });
    const answer = message.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim();
    return answer ? Response.json({ answer }) : fail('no_answer', 502);
  } catch (e) {
    console.error('Anthropic request failed', e?.status, e?.message);
    return fail('ai_failed', 502);
  }
}
