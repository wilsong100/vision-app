// Spoken commands for the main (camera) screen. Checked on the device before anything goes to the AI.
const NEW = /\b(new photo|new picture|start again|start over|forget that)\b[,.]?\s*/i;

export function mainCommand(text) {
  const t = text.toLowerCase().replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(say (it|that) again|repeat( that| it)?|again|pardon|what did you say)$/.test(t)) return { cmd: 'repeat' };
  if (/^(help|what can i say|what can you do)\b/.test(t)) return { cmd: 'help' };
  if (/^(call|ring|phone|facetime|video call)\b/.test(t)) return { cmd: 'call' };
  if (/^(ok |okay |please )?(stop|be quiet|quiet|shush|shut up|cancel|never mind|nevermind)( (it|that|reading|talking|now|please|stop))*$/.test(t)) return { cmd: 'stop' };
  if (NEW.test(text)) return { cmd: 'new', rest: text.replace(NEW, '').trim() };
  return null;
}
