'use client';
import { useEffect, useRef, useState } from 'react';

const END = /[\s,.]*\banswer,? please\b[\s.!?]*$/i;
const NO_QUESTION_MS = 8000;
const PAUSE_MS = 3000;
const MAX_LISTEN_MS = 30000;
const store = {
  get: () => { try { return localStorage.getItem('passcode') || ''; } catch { return ''; } },
  set: (v) => { try { localStorage.setItem('passcode', v); } catch {} },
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

  function ask(mode) {
    if (phase === 'listening') return stop.current?.();
    if (busy.current) return;
    // speaking inside the tap lets iPadOS speak the answer later
    say(' ');
    const more = mode === 'more' && !!ctx.current;
    const image = more ? ctx.current.image : capture();
    const turns = more ? ctx.current.turns : [];
    if (!image) { startCamera(); return fail('The camera is not ready. Please try again.'); }
    busy.current = true;
    setAnswer(''); setError(''); setHeard('');
    beep(880);

    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const noMic = 'I could not use the microphone, so here is a description.';
    if (!Recognition) return more ? fail(noMic) : send(image, '', turns, noMic);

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
      if (more && !q) return fail('I did not hear a question. Tap ask more and try again.');
      send(image, q, turns, broken && !q ? noMic : '');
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

  if (pass === null) return null;
  if (!pass) return <Setup onDone={(p) => { store.set(p); setPass(p); }} />;

  const label = phase === 'listening' ? 'Listening… tap when done' : phase === 'thinking' ? 'Looking…' : hasCtx ? 'Tap to ask more' : 'Tap and ask';
  const ready = phase === 'ready';
  return (
    <main>
      <video ref={video} playsInline muted autoPlay />
      <button className={`ask ${phase}`} onClick={() => ask(hasCtx ? 'more' : 'new')}>
        <span className="label">{label}</span>
        <span className="text" aria-live="polite">{phase === 'ready' ? error || answer : heard}</span>
        {camError && <span className="text">Camera blocked. Allow camera access, then tap again.</span>}
      </button>
      {ready && (hasCtx || answer || call) && (
        <div className="row">
          {hasCtx && <button className="second" onClick={() => ask('new')}>New photo</button>}
          {answer && <button className="second" onClick={() => say(answer)}>Say it again</button>}
          {call && <a className="second call" href={call.url}>Call {call.name}</a>}
        </div>
      )}
    </main>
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
