'use client';
import { useEffect, useRef, useState } from 'react';
import { START, MAX_GUESSES, score, parseGuess, commandOf, spell, describe, summary, letterHint } from '../lib/game';
import { mainCommand } from '../lib/commands';
import { findPage, findObject, loadObjects, smooth, draw } from '../lib/guide';

const END = /[\s,.]*\banswer,? please\b[\s.!?]*$/i;
const NO_SPEECH_MS = 8000;
const PAUSE_MS = 3000;
const MAX_LISTEN_MS = 30000;
const CONTEXT_MS = 180000; // follow-ups remember the conversation for 3 minutes
const CALL_TAP_MS = 20000;
const HOLD_MS = 3000; // press and hold the top-left corner to open family settings
const RATES = { slower: 0.8, normal: 0.95, faster: 1.1 };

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
  const [camError, setCamError] = useState(false);
  const [call, setCall] = useState(null);
  const [callArmed, setCallArmed] = useState(false);
  const [game, setGame] = useState(null); // { answer, guesses: [{ word, marks }], hints, over }
  const [settings, setSettings] = useState(false);
  const [speed, setSpeed] = useState('normal');
  const [guides, setGuides] = useState(true);
  const overlay = useRef(null);
  const turns = useRef([]); // recent questions and answers, text only
  const turnsTimer = useRef(null);
  const callTimer = useRef(null);
  const gameRef = useRef(null);
  const words = useRef(null);
  const lastSaid = useRef('');
  const video = useRef(null);
  const stop = useRef(null);
  const audio = useRef(null);
  const busy = useRef(false);
  const hold = useRef(null);

  useEffect(() => { setPass(store.get()); setSpeed(local.get('speed', 'normal')); setGuides(local.get('guides', true)); }, []);

  useEffect(() => {
    if (!pass) return;
    fetch('/api/ask', { method: 'POST', headers: { 'x-passcode': pass }, body: JSON.stringify({ check: true }) })
      .then((r) => r.json()).then((d) => setCall(d.call || null)).catch(() => {});
  }, [pass]);

  // An unfinished game is saved on the device, so it can be carried on after the app is closed
  function setG(g) {
    gameRef.current = g; setGame(g);
    if (g) local.set('wordGame', g.over ? null : g);
  }

  // Thick yellow guide lines around a page or object, worked out on the device (no AI)
  const guidesOn = !!pass && !game && !settings && guides;
  useEffect(() => {
    if (!guidesOn) { if (overlay.current) draw(overlay.current, {}, null); return; }
    let alive = true, shape = null, misses = 0, timer;
    loadObjects();
    const tick = () => {
      if (!alive) return;
      const v = video.current, cv = overlay.current;
      if (v && cv && document.visibilityState === 'visible') {
        const next = findPage(v) || findObject(v, performance.now());
        if (next) { shape = smooth(shape, next); misses = 0; } else if (++misses > 3) shape = null;
        draw(cv, v, shape);
      }
      timer = setTimeout(tick, 200);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [guidesOn]);

  function remember(list) {
    turns.current = list.slice(-6);
    clearTimeout(turnsTimer.current);
    turnsTimer.current = setTimeout(() => { turns.current = []; }, CONTEXT_MS);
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
    // phones and tablets can end the camera when the app goes to the background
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

  function say(text, rate) {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-GB'; u.rate = rate ?? RATES[local.get('speed', 'normal')] ?? 0.95;
      speechSynthesis.speak(u);
    } catch {}
  }

  function reply(text) {
    lastSaid.current = text;
    setAnswer(text); setPhase('ready'); busy.current = false; say(text);
  }

  function quiet() { setAnswer(''); setPhase('ready'); busy.current = false; }

  function capture() {
    const v = video.current;
    if (!v?.videoWidth) return null;
    const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = v.videoWidth * k; c.height = v.videoHeight * k;
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  }

  async function send(image, question, history, note) {
    setPhase('thinking');
    try {
      const r = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-passcode': pass },
        body: JSON.stringify({ image, question, turns: history }),
        signal: AbortSignal.timeout(45000),
      });
      if (r.status === 401) { store.set(''); setPass(''); quiet(); return; }
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      remember([...history, { q: question, a: data.answer }]);
      reply(note ? `${note} ${data.answer}` : data.answer);
    } catch { reply('Sorry, that did not work. Please try again.'); }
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
    wait(NO_SPEECH_MS);
    try { rec.start(); } catch { broken = true; finish(); }
  }

  // The whole screen is one button
  function tap() {
    if (settings) return;
    if (phase === 'listening') return stop.current?.();
    if (busy.current) return;
    if (callArmed && call) {
      clearTimeout(callTimer.current); setCallArmed(false);
      window.location.href = call.url;
      return;
    }
    // a tap stops any speech; speaking inside the tap also lets iPadOS speak the answer later
    say(' ');
    const inGame = !!gameRef.current;
    const image = inGame ? null : capture();
    if (!inGame && !image) { startCamera(); return reply('The camera is not ready. Please try again.'); }
    busy.current = true;
    setAnswer(''); setHeard('');
    beep(880);
    if (inGame) return listen(gameTurn);
    listen((q, broken) => {
      if (!q && broken) return send(image, '', [], 'I could not use the microphone, so here is a description.');
      if (!q) return reply('I did not hear anything. Tap anywhere and ask a question, or say help.');
      if (START.test(q)) return startGame();
      const c = mainCommand(q);
      if (c?.cmd === 'repeat') return reply(lastSaid.current || 'There is nothing to repeat yet. Tap anywhere and ask a question.');
      if (c?.cmd === 'stop') return quiet();
      if (c?.cmd === 'help') return reply(helpText());
      if (c?.cmd === 'call') {
        if (!call) return reply('Calling is not set up yet.');
        setCallArmed(true);
        clearTimeout(callTimer.current);
        callTimer.current = setTimeout(() => setCallArmed(false), CALL_TAP_MS);
        return reply(`Tap anywhere to call ${call.name}.`);
      }
      if (c?.cmd === 'new') {
        remember([]);
        if (!c.rest) return reply('OK, starting fresh. Tap anywhere and ask about something new.');
        return send(image, c.rest, []);
      }
      send(image, q, turns.current);
    });
  }

  function helpText() {
    return `Point the camera at something, tap anywhere, and ask a question, like what is this, or read this letter. You can ask follow-up questions too. You can also say: say it again, new photo, ${call ? `call ${call.name}, ` : ''}or let's play wordle.`;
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

  async function startGame(fresh = false) {
    setPhase('thinking');
    try {
      if (!words.current) {
        const { ANSWERS, EXTRA } = await import('../lib/words');
        words.current = { answers: ANSWERS, valid: new Set([...ANSWERS, ...EXTRA]) };
      }
      const saved = local.get('wordGame', null);
      if (!fresh && saved && !saved.over && /^[a-z]{5}$/.test(saved.answer) && Array.isArray(saved.guesses) && saved.guesses.length < MAX_GUESSES) {
        remember([]);
        setG({ hints: [], ...saved });
        const n = saved.guesses.length;
        return reply(n
          ? `Welcome back. Carrying on your last game. ${summary(saved.guesses)} Guess ${n + 1} of six next. Say new game if you would rather start again.`
          : "Welcome back. Carrying on your last game. You have not made a guess yet. Tap anywhere and say a five-letter word.");
      }
      const all = words.current.answers;
      const recent = local.get('recentWords', []);
      const pool = all.filter((w) => !recent.includes(w));
      const list = pool.length ? pool : all;
      const answer = list[Math.floor(Math.random() * list.length)];
      local.set('recentWords', [...recent, answer].slice(-300));
      remember([]);
      setG({ answer, guesses: [], hints: [], over: false });
      reply("Let's play the word game. I'm thinking of a five-letter word, and you have six guesses. Tap anywhere and say a word, or spell it. Say help to hear what else you can say.");
    } catch { reply('Sorry, I could not start the game.'); }
  }

  function stopGame() {
    const g = gameRef.current;
    setG(null);
    reply(g && !g.over
      ? "OK, I have saved your game. Say let's play wordle to carry on later. Tap anywhere to use the camera again."
      : 'OK, game closed. Tap anywhere to use the camera again.');
  }

  async function giveHint() {
    const g = gameRef.current;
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
    if (!q) return reply(broken ? 'I could not use the microphone.' : 'I did not hear anything. Tap anywhere and try again.');
    const cmd = commandOf(q);
    if (cmd === 'help') return reply('Say a five-letter word, or spell it. You can also say: what do I know, hint, undo, say it again, give up, how many have I won, new game, or stop.');
    if (cmd === 'stop') return stopGame();
    if (cmd === 'new') return startGame(true);
    if (!cmd && START.test(q)) return startGame(g.over);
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
      return reply(`OK, I have taken back ${last.word}. Tap anywhere and say your guess again.`);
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

  // ---- Hidden family settings: press and hold the top-left corner for 3 seconds ----

  function holdStart() {
    clearTimeout(hold.current?.timer);
    hold.current = { opened: false, timer: setTimeout(() => {
      hold.current.opened = true;
      stop.current?.(); try { speechSynthesis.cancel(); } catch {}
      setSettings(true);
    }, HOLD_MS) };
  }
  function holdEnd() {
    clearTimeout(hold.current?.timer);
    const opened = hold.current?.opened;
    hold.current = null;
    return opened;
  }

  if (pass === null) return null;
  if (!pass) return <Setup onDone={(p) => { store.set(p); setPass(p); }} />;

  const label = phase === 'listening' ? 'Listening… tap when done'
    : phase === 'thinking' ? (game ? 'Thinking…' : 'Looking…')
    : callArmed && call ? `Tap to call ${call.name}`
    : game ? (game.over ? 'Tap: say new game or stop' : 'Tap anywhere to guess')
    : 'Tap anywhere and ask';

  return (
    <>
      <button className={`screen ${phase}`} onClick={tap}>
        <span className={`cam${game ? ' hidden' : ''}`} aria-hidden="true">
          <video ref={video} playsInline muted autoPlay />
          <canvas ref={overlay} />
        </span>
        {game && <Board guesses={game.guesses} />}
        {camError && !game && <span className="text">Camera blocked. Allow camera access, then tap again.</span>}
        <span className="label">{label}</span>
        <span className="sr-only" aria-live="polite">{phase === 'ready' ? answer : heard}</span>
      </button>
      <div
        className="corner"
        aria-hidden="true"
        onPointerDown={holdStart}
        onPointerUp={() => { if (!holdEnd()) tap(); }}
        onPointerLeave={holdEnd}
        onPointerCancel={holdEnd}
        onContextMenu={(e) => e.preventDefault()}
      />
      {settings && (
        <Settings
          speed={speed}
          guides={guides}
          onGuides={(g) => { setGuides(g); local.set('guides', g); }}
          call={call}
          onSpeed={(s) => { setSpeed(s); local.set('speed', s); say(`This is the ${s} voice.`, RATES[s]); }}
          onResetTally={() => { local.set('wordTally', { played: 0, won: 0, streak: 0, best: 0 }); local.set('recentWords', []); say('Word game score reset.'); }}
          onForget={() => { store.set(''); setSettings(false); setPass(''); }}
          onClose={() => setSettings(false)}
        />
      )}
    </>
  );
}

function Board({ guesses }) {
  const rows = Array.from({ length: MAX_GUESSES }, (_, r) => guesses[r]);
  return (
    <span className="board">
      {rows.map((g, r) => (
        <span className="brow" key={r}>
          {Array.from({ length: 5 }, (_, i) => (
            <span key={i} className={`tile ${g ? g.marks[i] : ''}`}>{g ? g.word[i].toUpperCase() : ''}</span>
          ))}
        </span>
      ))}
    </span>
  );
}

function Settings({ speed, guides, onGuides, call, onSpeed, onResetTally, onForget, onClose }) {
  const [confirm, setConfirm] = useState(null);
  const t = (() => { try { return JSON.parse(localStorage.getItem('wordTally')) || {}; } catch { return {}; } })();
  return (
    <div className="settings" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <h1 id="settings-title">Family settings</h1>
      <p>Opened by holding the top-left corner for 3 seconds.</p>
      <h2>Voice speed</h2>
      <div className="choices">
        {Object.keys(RATES).map((s) => (
          <button key={s} aria-pressed={speed === s} onClick={() => onSpeed(s)}>{s[0].toUpperCase() + s.slice(1)}</button>
        ))}
      </div>
      <h2>Camera guide lines</h2>
      <p>Yellow lines around a page or object. Worked out on this device, at no cost.</p>
      <div className="choices">
        <button aria-pressed={guides} onClick={() => onGuides(true)}>On</button>
        <button aria-pressed={!guides} onClick={() => onGuides(false)}>Off</button>
      </div>
      <h2>Word game</h2>
      <p>Won {t.won || 0} of {t.played || 0}. Best streak {t.best || 0}.</p>
      {confirm === 'tally'
        ? <div className="choices"><button onClick={() => { onResetTally(); setConfirm(null); }}>Yes, reset score</button><button onClick={() => setConfirm(null)}>Cancel</button></div>
        : <button onClick={() => setConfirm('tally')}>Reset game score</button>}
      <h2>Calling</h2>
      <p>{call ? `Saying "call" then tapping calls ${call.name}. Change it with CALL_URL and CALL_NAME in Vercel.` : 'Not set up. Add CALL_URL and CALL_NAME in Vercel.'}</p>
      <h2>Spoken commands</h2>
      <p>help, say it again, new photo, call, stop, let&apos;s play wordle. In the game: hint, what do I know, undo, give up, how many have I won, new game, stop.</p>
      <h2>This device</h2>
      {confirm === 'forget'
        ? <div className="choices"><button onClick={onForget}>Yes, forget passcode</button><button onClick={() => setConfirm(null)}>Cancel</button></div>
        : <button onClick={() => setConfirm('forget')}>Forget passcode</button>}
      <button className="close" onClick={onClose}>Close settings</button>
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
