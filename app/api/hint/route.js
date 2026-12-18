import Anthropic from '@anthropic-ai/sdk';
import { checkAuth } from '../../../lib/auth';

export const runtime = 'nodejs';
export const maxDuration = 20;

// Text-only request: costs a tiny fraction of a penny per hint
export async function POST(req) {
  const denied = checkAuth(req);
  if (denied) return denied;
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'bad_request' }, { status: 400 }); }
  const { word, previous = [] } = body || {};
  if (typeof word !== 'string' || !/^[a-z]{5}$/.test(word) || !Array.isArray(previous) || previous.length > 10)
    return Response.json({ error: 'bad_request' }, { status: 400 });

  const earlier = previous.filter((p) => typeof p === 'string').map((p) => p.slice(0, 200));
  const prompt = `Give one short spoken clue for the five-letter English word "${word}", for a word guessing game.
Rules: one sentence, under 15 words. Do not say the word, any part of it, or a word that rhymes with it. Do not spell it or give its letters.
This is hint number ${earlier.length + 1}. ${earlier.length ? `Make it different from, and a little easier than, these earlier hints: ${earlier.join(' | ')}` : 'Make it gentle, not too obvious.'}
Reply with the clue only.`;

  try {
    const res = await new Anthropic().messages.create({
      model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
      max_tokens: 100,
      messages: [{ role: 'user', content: prompt }],
    });
    const hint = res.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').replace(/\s+/g, ' ').trim();
    if (!hint || hint.toLowerCase().includes(word)) return Response.json({ error: 'no_hint' }, { status: 502 });
    return Response.json({ hint });
  } catch (e) {
    console.error('Hint request failed', e?.status, e?.message);
    return Response.json({ error: 'ai_failed' }, { status: 502 });
  }
}
