// Voice word game logic. Pure functions, no network.

export const START = /\b(play|start|begin|have a game of)\b.*\b(wordle|wordl|wardle|wordy|world|words?|word ?game)\b/i;
export const MAX_GUESSES = 6;
const ORD = ['first', 'second', 'third', 'fourth', 'fifth'];

// Spoken letter names that speech recognition may return when she spells a word
const NAMES = {
  ay: 'a', bee: 'b', be: 'b', see: 'c', sea: 'c', cee: 'c', dee: 'd', ee: 'e', eff: 'f', ef: 'f',
  gee: 'g', aitch: 'h', haitch: 'h', eye: 'i', jay: 'j', kay: 'k', el: 'l', ell: 'l', em: 'm',
  en: 'n', oh: 'o', owe: 'o', pee: 'p', pea: 'p', queue: 'q', cue: 'q', are: 'r', ar: 'r',
  ess: 's', es: 's', tea: 't', tee: 't', you: 'u', vee: 'v', 'double-u': 'w', ex: 'x',
  why: 'y', zed: 'z', zee: 'z',
};
const letterOf = (t) => (t.length === 1 ? t : NAMES[t]);

export function score(guess, answer) {
  const marks = Array(5).fill('x');
  const left = {};
  for (let i = 0; i < 5; i++) {
    if (guess[i] === answer[i]) marks[i] = 'g';
    else left[answer[i]] = (left[answer[i]] || 0) + 1;
  }
  for (let i = 0; i < 5; i++) {
    if (marks[i] !== 'g' && left[guess[i]]) { marks[i] = 'y'; left[guess[i]]--; }
  }
  return marks;
}

export function parseGuess(text) {
  let t = text.toLowerCase().replace(/double u\b/g, 'double-u').replace(/[^a-z\- ]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(my guess is|my guess|i guess|i'll guess|guess|is it|try|the word is|how about|i think it's|i think)\s+/, '');
  const tokens = t.split(' ').filter(Boolean);
  if (tokens.length >= 3 && tokens.every((x) => letterOf(x))) return tokens.map(letterOf).join('');
  if (tokens.length === 1 && /^([a-z]-){2,}[a-z]$/.test(tokens[0])) return tokens[0].replace(/-/g, '');
  return tokens.find((x) => /^[a-z]{5}$/.test(x)) || tokens.join('');
}

export function commandOf(text) {
  const t = text.toLowerCase().replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(help|what can i say|what can i do)\b/.test(t)) return 'help';
  if (/\b(new game|play again|another (one|game)|start again)\b/.test(t)) return 'new';
  if (/\b(give up|tell me the (word|answer)|what was the word)\b/.test(t)) return 'giveup';
  if (/^(stop|quit|exit|end|finish|close|no more)\b|\b(end|stop) (the )?game\b/.test(t)) return 'stop';
  if (/\b(hint|clue)\b|\bhelp me\b/.test(t)) return 'hint';
  if (/\b(what do i know|summary|which letters|what letters|where am i|my guesses)\b/.test(t)) return 'summary';
  if (/\b(undo|that's wrong|thats wrong|wrong word|not what i said|take (it|that) back)\b/.test(t)) return 'undo';
  if (/\b(how many (have i|games|wins)|my score|my wins|how am i doing|my tally)\b/.test(t)) return 'score';
  if (/^(repeat|say (it|that) again|again|pardon|sorry what)\b/.test(t)) return 'repeat';
  return null;
}

export const spell = (w) => w.toUpperCase().split('').join(', ');
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export function describe(guess, marks) {
  const g = [], y = [], x = [];
  for (let i = 0; i < 5; i++) {
    const L = guess[i].toUpperCase();
    if (marks[i] === 'g') g.push(`${L} ${ORD[i]}`);
    else if (marks[i] === 'y') y.push(L);
  }
  for (let i = 0; i < 5; i++) {
    const L = guess[i].toUpperCase();
    const elsewhere = [...guess].some((c, j) => c === guess[i] && marks[j] !== 'x');
    if (marks[i] === 'x' && !elsewhere && !x.includes(L)) x.push(L);
  }
  if (!g.length && !y.length) return `None of those letters are in the word: ${list(x)}.`;
  const out = [];
  if (g.length) out.push(`Right place: ${list(g)}.`);
  if (y.length) out.push(`In the word but in the wrong place: ${list([...new Set(y)])}.`);
  if (x.length) out.push(`Not in the word: ${list(x)}.`);
  return out.join(' ');
}

export function summary(guesses) {
  if (!guesses.length) return 'You have not made a guess yet.';
  const placed = Array(5).fill(null), found = new Set(), out = new Set();
  for (const { word, marks } of guesses) {
    for (let i = 0; i < 5; i++) {
      if (marks[i] === 'g') placed[i] = word[i];
      if (marks[i] !== 'x') found.add(word[i]);
    }
  }
  for (const { word, marks } of guesses)
    for (let i = 0; i < 5; i++) if (marks[i] === 'x' && !found.has(word[i])) out.add(word[i]);
  const placedText = placed.map((c, i) => c && `${c.toUpperCase()} ${ORD[i]}`).filter(Boolean);
  const somewhere = [...found].filter((c) => !placed.includes(c)).map((c) => c.toUpperCase());
  const left = MAX_GUESSES - guesses.length;
  const parts = [`You have ${left} guess${left === 1 ? '' : 'es'} left.`];
  parts.push(placedText.length ? `Placed: ${list(placedText)}.` : 'No letters placed yet.');
  if (somewhere.length) parts.push(`In the word somewhere: ${list(somewhere)}.`);
  if (out.size) parts.push(`Not in the word: ${list([...out].sort().map((c) => c.toUpperCase()))}.`);
  parts.push(`Your guesses were ${list(guesses.map((g) => g.word))}.`);
  return parts.join(' ');
}

// A free hint with no AI: name a letter that has not been found yet
export function letterHint(answer, guesses) {
  const found = new Set(guesses.flatMap(({ word, marks }) => [...word].filter((_, i) => marks[i] !== 'x')));
  const c = [...answer].find((ch) => !found.has(ch)) || answer[0];
  return `Here is a letter: the word contains ${c.toUpperCase()}.`;
}
