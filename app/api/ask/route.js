import Anthropic from '@anthropic-ai/sdk';
import { checkAuth } from '../../../lib/auth';

export const runtime = 'nodejs';
export const maxDuration = 60;

const SYSTEM = `You are helping a person with low vision (macular degeneration). Your replies are read aloud, so use plain spoken sentences with no markdown, lists or symbols.

Answer the question first, in one to three short sentences. Give positions such as "second from the left on the top shelf".
If the photo is blurry, dark, cut off or you are not sure, say so and say how to move the camera.
Never guess text, medicine names or doses. For medicines, read what the label says and suggest checking with a pharmacist.

Understand requests like these:
- "read this letter" or "read this": read the printed text aloud in order, in full.
- With no question about a letter: say who it is from and the main point in two sentences, then say she can ask you to read it all.
- "use-by date" or "best before": give the date, or say it cannot be seen.
- "how much" or "price": give the price.
- "what is on the dial" or "what is it set to": give the setting.
- "what colour": name the colour.
- An event flyer: give the event name, date, time and place, then say she can ask for more.

When she asks for more about something, use what the photo shows and, if it helps, search the web. Say clearly which details came from the photo and which from the web. Keep it short and spoken.

Earlier questions and your answers may come first, as text. The photo is new each time and goes with the latest question. If the latest question refers back ("tell me more about it", "when is it?") and the new photo no longer shows that thing, answer from the earlier conversation. If she is clearly asking about something new, answer about the new photo.`;

const fail = (error, status) => Response.json({ error }, { status });
const SAFE_LINK = /^(https:|tel:|facetime:|facetime-audio:|whatsapp:)/i;

function callConfig() {
  const url = process.env.CALL_URL || '';
  if (!SAFE_LINK.test(url)) return null;
  return { url, name: (process.env.CALL_NAME || 'family').slice(0, 30) };
}

// Earlier turns are text only. The photo is always the new one, taken with the latest question.
function buildMessages(image, turns, question) {
  const msgs = [];
  for (const t of turns) {
    msgs.push({ role: 'user', content: t.q.trim().slice(0, 500) || 'Describe what is in this picture.' });
    msgs.push({ role: 'assistant', content: String(t.a).slice(0, 2000) });
  }
  const text = question.trim().slice(0, 500) || (turns.length ? 'Tell me more.' : 'Briefly describe what is in this picture.');
  msgs.push({ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, { type: 'text', text }] });
  return msgs;
}

async function run(client, model, messages, search) {
  const base = { model, max_tokens: 1024, system: SYSTEM };
  if (search) base.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 2 }];
  let msgs = messages;
  for (let i = 0; i < 3; i++) {
    const res = await client.messages.create({ ...base, messages: msgs });
    if (res.stop_reason !== 'pause_turn') return res;
    msgs = [...msgs, { role: 'assistant', content: res.content }];
  }
  throw new Error('too many pauses');
}

export async function POST(req) {
  const denied = checkAuth(req);
  if (denied) return denied;

  let body;
  try { body = await req.json(); } catch { return fail('bad_request', 400); }
  const { image, question = '', turns = [], check } = body || {};
  if (check) return Response.json({ ok: true, call: callConfig() });

  const goodTurns = Array.isArray(turns) && turns.length <= 8 &&
    turns.every((t) => t && typeof t.q === 'string' && typeof t.a === 'string');
  if (typeof image !== 'string' || !image || image.length > 3_000_000 || typeof question !== 'string' || !goodTurns)
    return fail('bad_request', 400);

  const model = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';
  const messages = buildMessages(image, turns, question);
  const wantSearch = turns.length > 0 && process.env.DISABLE_WEB_SEARCH !== '1';
  const client = new Anthropic();

  try {
    let res;
    try {
      res = await run(client, model, messages, wantSearch);
    } catch (e) {
      if (!wantSearch) throw e;
      console.error('Search request failed, retrying without search', e?.status, e?.message);
      res = await run(client, model, messages, false);
    }
    const answer = res.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').replace(/\s+/g, ' ').trim();
    return answer ? Response.json({ answer }) : fail('no_answer', 502);
  } catch (e) {
    console.error('Anthropic request failed', e?.status, e?.message);
    return fail('ai_failed', 502);
  }
}
