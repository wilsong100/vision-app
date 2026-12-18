'use client';
import { useEffect, useRef, useState } from 'react';
import { START, MAX_GUESSES, score, parseGuess, commandOf, spell, describe, summary, letterHint } from '../lib/game';

const END = /[\s,.]*\banswer,? please\b[\s.!?]*$/i;
const NO_QUESTION_MS = 8000;
const PAUSE_MS = 3000;
const MAX_LISTEN_MS = 30000;
const store = {
  get: () => { try { return localStorage.getItem('passcode') || ''; } catch { return ''; } },
  set: (v) => { try { localStorage.setItem('passcode', v); } catch {} },
};
const local = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

export default function Page() {
  const [pass, setPass] = useState(null);
  const [phase, setPhase] = useState('ready'); // ready | listening | thinking
  const [heard, setHeard] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [camError, setCamError] = useState(false);
  const [hasCtx, setHasCtx] = useState(false);
  const [call, setCall] = useState(null);
  const ctx = useRef(null); // { image, turns } for follow-up questions
  const ctxTimer = useRef(null);
  const video = useRef(null);
  const stop = useRef(null);
  const audio = useRef(null);
  const busy = useRef(false);
  const [game, setGame] = useState(null); // { answer, guesses: [{ word, marks }], hints, over }
  const gameRef = useRef(null);
  const words = useRef(null);
  const lastSaid = useRef('');

  function setG(g) { gameRef.current = g; setGame(g); }

  useEffect(() => setPass(store.get()), []);

  useEffect(() => {
    if (!pass) return;
    fetch('/api/ask', { method: 'POST', headers: { 'x-passcode': pass }, body: JSON.stringify({ check: true }) })
      .then((r) => r.json()).then((d) => setCall(d.call || null)).catch(() => {});
  }, [pass]);

  function remember(image, turns) {
    ctx.current = { image, turns: turns.slice(-6) };
    setHasCtx(true);
    clearTimeout(ctxTimer.current);
    // forget the photo after 3 minutes so the next tap starts fresh
    ctxTimer.current = setTimeout(() => { ctx.current = null; setHasCtx(false); }, 180000);
  }

  async function startCamera() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 } }, audio: false,
      });
      if (!video.current) return s.getTracks().forEach((t) => t.stop());
      video.current.srcObject = s;
      await video.current.play().catch(() => {});
      setCamError(false);
    } catch { setCamError(true); }
  }

  useEffect(() => {
    if (!pass) return;
    startCamera();
    // iPadOS can end the camera when the app goes to the background
    const wake = () => {
      const t = video.current?.srcObject?.getVideoTracks()[0];
      if (document.visibilityState !== 'visible') return;
      if (!t || t.readyState === 'ended') startCamera(); else video.current.play().catch(() => {});
    };
    document.addEventListener('visibilitychange', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      video.current?.srcObject?.getTracks().forEach((t) => t.stop());
    };
  }, [pass]);

  function beep(freq) {
    try {
      const a = (audio.current ||= new (window.AudioContext || window.webkitAudioContext)());
      a.resume();
      const o = a.createOscillator(), g = a.createGain();
      o.frequency.value = freq; g.gain.value = 0.2;
      o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 0.18);
    } catch {}
  }

  function say(text) {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-GB'; u.rate = 0.95;
      speechSynthesis.speak(u);
    } catch {}
  }

  function fail(text) {
    setError(text); setPhase('ready'); busy.current = false; say(text);
  }

  function capture() {
    const v = video.current;
    if (!v?.videoWidth) return null;
    const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = v.videoWidth * k; c.height = v.videoHeight * k;
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  }

  async function send(image, question, turns, note) {
    setPhase('thinking');
    try {
      const r = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-passcode': pass },
        body: JSON.stringify({ image, question, turns }),
        signal: AbortSignal.timeout(30000),
      });
      if (r.status === 401) { store.set(''); setPass(''); busy.current = false; setPhase('ready'); return; }
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      const text = note ? `${note} ${data.answer}` : data.answer;
      remember(image, [...turns, { q: question, a: data.answer }]);
      setAnswer(text); setPhase('ready'); busy.current = false; say(text);
    } catch { fail('Sorry, that did not work. Please try again.'); }
  }

  function reply(text) {
    lastSaid.current = text;
    setAnswer(text); setPhase('ready'); busy.current = false; say(text);
  }

  // Listen for one spoken phrase, then call onDone(text, micBroken)
  function listen(onDone) {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return onDone('', true);
    const rec = new Recognition();
    rec.lang = 'en-GB'; rec.continuous = true; rec.interimResults = true;
    let text = '', done = false, broken = false, timer;
    const finish = () => {
      if (done) return;
      done = true; clearTimeout(timer); clearTimeout(cap); stop.current = null;
      rec.onresult = rec.onend = rec.onerror = null;
      try { rec.abort(); } catch {}
      beep(440);
      const q = text.replace(END, '').trim();
      setHeard(q);
      onDone(q, broken);
    };
    const wait = (ms) => { clearTimeout(timer); timer = setTimeout(finish, ms); };
    const cap = setTimeout(finish, MAX_LISTEN_MS);
    rec.onresult = (e) => {
      text = Array.from(e.results, (r) => r[0].transcript).join(' ').replace(/\s+/g, ' ').trim();
      setHeard(text.replace(END, ''));
      if (END.test(text)) finish(); else if (text) wait(PAUSE_MS);
    };
    rec.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') broken = true; };
    rec.onend = () => { if (text || broken) finish(); };
    stop.current = finish;
    setPhase('listening');
    wait(NO_QUESTION_MS);
    try { rec.start(); } catch { broken = true; finish(); }
  }

  function ask(mode) {
    if (phase === 'listening') return stop.current?.();
    if (busy.current) return;
    // speaking inside the tap lets iPadOS speak the answer later
    say(' ');
    const inGame = !!gameRef.current;
    const more = !inGame && mode === 'more' && !!ctx.current;
    const image = inGame ? null : more ? ctx.current.image : capture();
    const turns = more ? ctx.current.turns : [];
    if (!inGame && !image) { startCamera(); return fail('The camera is not ready. Please try again.'); }
    busy.current = true;
    setAnswer(''); setError(''); setHeard('');
    beep(880);
    if (inGame) return listen(gameTurn);
    const noMic = 'I could not use the microphone, so here is a description.';
    listen((q, broken) => {
      if (START.test(q)) return startGame();
      if (more && !q) return fail(broken ? 'I could not use the microphone.' : 'I did not hear a question. Tap ask more and try again.');
      send(image, q, turns, broken && !q ? noMic : '');
    });
  }

  // ---- Word game: all on the device, except optional AI hints ----

  function tally() { return local.get('wordTally', { played: 0, won: 0, streak: 0, best: 0 }); }

  function record(won) {
    const t = tally();
    t.played++;
    if (won) { t.won++; t.streak++; t.best = Math.max(t.best, t.streak); } else t.streak = 0;
    local.set('wordTally', t);
  }

  function tallyText() {
    const t = tally();
    if (!t.played) return 'You have not finished a game yet.';
    return `You have won ${t.won} of ${t.played} games. Your winning streak is ${t.streak}.`;
  }

  async function startGame() {
    setPhase('thinking');
    try {
      if (!words.current) {
        const { ANSWERS, EXTRA } = await import('../lib/words');
        words.current = { answers: ANSWERS, valid: new Set([...ANSWERS, ...EXTRA]) };
      }
      const all = words.current.answers;
      const recent = local.get('recentWords', []);
      const pool = all.filter((w) => !recent.includes(w));
      const list = pool.length ? pool : all;
      const answer = list[Math.floor(Math.random() * list.length)];
      local.set('recentWords', [...recent, answer].slice(-300));
      ctx.current = null; setHasCtx(false);
      setG({ answer, guesses: [], hints: [], over: false });
      reply("Let's play the word game. I'm thinking of a five-letter word, and you have six guesses. Tap the button and say a word, or spell it. You can also say hint, what do I know, undo, or stop.");
    } catch { fail('Sorry, I could not start the game.'); }
  }

  function stopGame() {
    const g = gameRef.current;
    setG(null);
    reply(g && !g.over
      ? `OK, game stopped. The word was ${g.answer}, ${spell(g.answer)}. Tap and ask to use the camera again.`
      : 'OK, game closed. Tap and ask to use the camera again.');
  }

  async function giveHint() {
    const g = gameRef.current;
    if (!g || g.over) return;
    busy.current = true;
    setPhase('thinking');
    let hint;
    try {
      const r = await fetch('/api/hint', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-passcode': pass },
        body: JSON.stringify({ word: g.answer, previous: g.hints }),
        signal: AbortSignal.timeout(15000),
      });
      const d = await r.json();
      if (r.ok) hint = d.hint;
    } catch {}
    if (!hint) return reply(letterHint(g.answer, g.guesses));
    setG({ ...gameRef.current, hints: [...g.hints, hint] });
    reply(`Here is a hint. ${hint}`);
  }

  function gameTurn(q, broken) {
    const g = gameRef.current;
    if (!q) return reply(broken ? 'I could not use the microphone.' : 'I did not hear anything. Tap the button and try again.');
    const cmd = commandOf(q);
    if (cmd === 'stop') return stopGame();
    if (cmd === 'new') return startGame();
    if (cmd === 'score') return reply(tallyText());
    if (cmd === 'repeat') return reply(lastSaid.current || 'Say a five-letter word.');
    if (g.over) return reply('This game is over. Say new game to play again, or stop.');
    if (cmd === 'summary') return reply(summary(g.guesses));
    if (cmd === 'hint') return giveHint();
    if (cmd === 'giveup') {
      setG({ ...g, over: true }); record(false);
      return reply(`The word was ${g.answer}, ${spell(g.answer)}. ${tallyText()} Say new game to play again, or stop.`);
    }
    if (cmd === 'undo') {
      const last = g.guesses[g.guesses.length - 1];
      if (!last) return reply('There is nothing to take back.');
      setG({ ...g, guesses: g.guesses.slice(0, -1) });
      return reply(`OK, I have taken back ${last.word}. Tap and say your guess again.`);
    }

    const word = parseGuess(q);
    if (word.length !== 5) return reply(`I heard ${q}. That is not a five-letter word. Try again, or spell it out.`);
    if (!words.current.valid.has(word)) return reply(`I heard ${word}, ${spell(word)}. I do not know that word. Try another.`);
    if (g.guesses.some((x) => x.word === word)) return reply(`You have already tried ${word}. Try another word.`);

    const marks = score(word, g.answer);
    const guesses = [...g.guesses, { word, marks }];
    const n = guesses.length;
    const head = `${word}, ${spell(word)}.`;
    if (word === g.answer) {
      setG({ ...g, guesses, over: true }); record(true);
      return reply(`${head} Yes, well done! You got it in ${n} guess${n === 1 ? '' : 'es'}. ${tallyText()} Say new game to play again, or stop.`);
    }
    if (n >= MAX_GUESSES) {
      setG({ ...g, guesses, over: true }); record(false);
      return reply(`${head} ${describe(word, marks)} That was your last guess. The word was ${g.answer}, ${spell(g.answer)}. Say new game to play again, or stop.`);
    }
    setG({ ...g, guesses });
    reply(`${head} ${describe(word, marks)} ${n === MAX_GUESSES - 1 ? 'You have one guess left.' : `Guess ${n + 1} of six next.`}`);
  }

  if (pass === null) return null;
  if (!pass) return <Setup onDone={(p) => { store.set(p); setPass(p); }} />;

  const label = phase === 'listening' ? 'Listening… tap when done'
    : phase === 'thinking' ? (game ? 'Thinking…' : 'Looking…')
    : game ? (game.over ? 'Tap: say new game or stop' : 'Tap to guess')
    : hasCtx ? 'Tap to ask more' : 'Tap and ask';
  const ready = phase === 'ready';
  return (
    <main>
      <video ref={video} playsInline muted autoPlay className={game ? 'hidden' : ''} />
      {game && <Board guesses={game.guesses} />}
      <button className={`ask ${phase}`} onClick={() => ask(hasCtx ? 'more' : 'new')}>
        <span className="label">{label}</span>
        <span className="text" aria-live="polite">{phase === 'ready' ? error || answer : heard}</span>
        {camError && <span className="text">Camera blocked. Allow camera access, then tap again.</span>}
      </button>
      {ready && game && (
        <div className="row">
          {answer && <button className="second" onClick={() => say(answer)}>Say it again</button>}
          {!game.over && <button className="second" onClick={giveHint}>Hint</button>}
          <button className="second" onClick={stopGame}>End game</button>
        </div>
      )}
      {ready && !game && (hasCtx || answer || call) && (
        <div className="row">
          {hasCtx && <button className="second" onClick={() => ask('new')}>New photo</button>}
          {answer && <button className="second" onClick={() => say(answer)}>Say it again</button>}
          {call && <a className="second call" href={call.url}>Call {call.name}</a>}
        </div>
      )}
    </main>
  );
}

function Board({ guesses }) {
  const rows = Array.from({ length: MAX_GUESSES }, (_, r) => guesses[r]);
  return (
    <div className="board">
      {rows.map((g, r) => (
        <div className="brow" key={r}>
          {Array.from({ length: 5 }, (_, i) => (
            <span key={i} className={`tile ${g ? g.marks[i] : ''}`}>{g ? g.word[i].toUpperCase() : ''}</span>
          ))}
        </div>
      ))}
    </div>
  );
}

function Setup({ onDone }) {
  const [msg, setMsg] = useState('');
  async function submit(e) {
    e.preventDefault();
    const p = new FormData(e.target).get('passcode').trim();
    setMsg('Checking…');
    try {
      const r = await fetch('/api/ask', {
        method: 'POST', headers: { 'x-passcode': p }, body: JSON.stringify({ check: true }),
      });
      if (r.ok) return onDone(p);
      setMsg(r.status === 401 ? 'Wrong passcode.' : 'Server not set up. Check the environment variables.');
    } catch { setMsg('No connection.'); }
  }
  return (
    <form onSubmit={submit}>
      <label htmlFor="passcode">Family setup: enter the passcode</label>
      <input id="passcode" name="passcode" type="password" autoCapitalize="none" required />
      <button>Save</button>
      <p role="alert">{msg}</p>
    </form>
  );
}
