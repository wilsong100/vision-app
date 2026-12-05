# Ask My Camera

A web app for someone with low vision. Tap the big button, ask a question about what the
camera sees, and hear the answer.

## How it works
1. A tap takes a photo and starts listening.
2. Listening ends after a 3 second pause, on "answer please", or on another tap.
3. With no question for 8 seconds, the photo is described.
4. The photo and question go to `/api/ask`, which calls Claude. The app stores no photos.

## Deploy on Vercel
1. Create an API key in the Claude Console and set a monthly spend limit.
2. In Vercel, add a new project and import this repository.
3. Add environment variables `ANTHROPIC_API_KEY` and `APP_PASSCODE`
   (use a long phrase of several words). Optional: `ANTHROPIC_MODEL`.
4. Deploy. If you change variables later, redeploy.

## Set up the iPad
1. Open the site in Safari and enter the passcode once.
2. Allow the camera and microphone.
3. Share, then Add to Home Screen. If iPadOS offers "Open as Web App", try it off first.
4. Open it from the icon and check the passcode, camera, microphone and voice again.
5. Speech recognition may need Siri or Dictation turned on in Settings.

## Limits
- Not yet tested on a real iPad.
- If speech recognition is unavailable, the app only describes the photo. There is no
  audio transcription fallback yet.
- Answers can be wrong. Do not rely on it for medicines or safety.
- There is no rate limiting. The passcode and spend limit protect your bill.
- Photos are sent to Anthropic for processing.

## Run locally
Copy `.env.example` to `.env.local`, fill it in, then `npm install && npm run dev`.
