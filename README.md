# Ask My Camera

A web app for someone with low vision. Tap the big button, ask a question about what the
camera sees, and hear the answer.

## How it works
1. A tap takes a photo and starts listening.
2. Listening ends after a 3 second pause, on "answer please", or on another tap.
3. With no question for 8 seconds, the photo is described.
4. The photo and question go to `/api/ask`, which calls Claude. The app stores no photos.
5. **Follow-ups:** after an answer the main button becomes "Tap to ask more". It reuses the
   same photo and the conversation so far, and Claude may search the web (follow-ups only).
   **New photo** starts again. The photo is forgotten after 3 minutes.
6. **Quick modes** are spoken phrases, not buttons: "read this letter", "what is the use-by
   date?", "how much is this?", "what is it set to?", "what colour is this?". Flyers give the
   event details first. The rules live in the `SYSTEM` prompt in `app/api/ask/route.js`.
7. **Call button:** appears only if `CALL_URL` is set.

## Word game
Say "let's play wordle" (or "play the word game") after tapping the button.
- Guess five-letter words by saying them or spelling them ("C R A N E"). Each guess is read
  back with its letters, then the result: right place, wrong place, not in the word.
- Say "what do I know", "hint", "undo" (takes back a misheard guess), "repeat", "give up",
  "how many have I won", "new game" or "stop".
- Scoring and word checking run on the device and cost nothing. Only "hint" calls Claude
  (text only, a tiny fraction of a penny). If that fails, it names a letter instead.
- Wins, games played and streak are kept on the device (`localStorage`), so they are per
  device and are lost if the browser data is cleared.
- Words come from SCOWL lists (`lib/words.js`, via the MIT-licensed `wordlist-english`
  package). Answers are common words; plurals and most past tenses are left out.

## Deploy on Vercel
1. Create an API key in the Claude Console and set a monthly spend limit.
2. In Vercel, add a new project and import this repository.
3. Add environment variables `ANTHROPIC_API_KEY` and `APP_PASSCODE`
   (use a long phrase of several words). Optional:
   - `ANTHROPIC_MODEL`: defaults to `claude-haiku-5-5`.
   - `CALL_URL` and `CALL_NAME`: for the call button, e.g. `https://wa.me/44XXXXXXXXXX`
     (WhatsApp, number with country code, no plus) and `Sam`. `tel:`, `facetime:` also work.
   - `DISABLE_WEB_SEARCH=1`: turns off web lookups.
4. Deploy. If you change variables later, redeploy.

## Set up the iPad
1. Open the site in Safari and enter the passcode once.
2. Allow the camera and microphone.
3. Share, then Add to Home Screen. If iPadOS offers "Open as Web App", try it off first.
4. Open it from the icon and check the passcode, camera, microphone and voice again.
5. Speech recognition may need Siri or Dictation turned on in Settings.

## Costs
Web search costs $10 per 1,000 searches, up to 2 per follow-up. It must be enabled in the
Claude Console. If it is not, the app falls back to answering without it.

## Limits
- Web search and the call button have not been tested against live services.
- The WhatsApp link opens the chat. She may still need to tap the call icon.
- Not yet tested on a real iPad.
- If speech recognition is unavailable, the app only describes the photo. There is no
  audio transcription fallback yet.
- Answers can be wrong. Do not rely on it for medicines or safety.
- There is no rate limiting. The passcode and spend limit protect your bill.
- Photos are sent to Anthropic for processing.

## Run locally
Copy `.env.example` to `.env.local`, fill it in, then `npm install && npm run dev`.
