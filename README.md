# Vocal Score (MVP)

Sing for 15 seconds, get a score out of 100 for pitch accuracy, control and range, see your voice type, share a score card, and unlock a 7-day training plan.

Everything runs in the browser. Pitch detection (YIN) happens on the device; no audio is uploaded and there is no server code.

## Run it

```
python -m http.server 5178
```

Open http://localhost:5178. The microphone only works on `localhost` or over HTTPS, so to try it on a phone, deploy the folder to any static host (Netlify, Vercel, Cloudflare Pages).

- `?demo=1` swaps the microphone for a synthetic singer, which is handy for demos and testing.
- "Use a recording instead" scores a voice memo (first 30 seconds).

## Daily practice and progress

- **Practice tab:** three drills a day, fitted to the range of your last take, with the weakest skill first. Target bars scroll towards a line and fill teal when you hit them. Drills are scored per note (within 50 cents counts as a hit). Streak and 7-day strip included.
- **Progress tab:** change since your first take, a score chart, best score, range and drill count.

## How it makes money

| Who | What they get | Where |
|---|---|---|
| Free users | Full-screen ad after every 3rd recording (never during singing, never before the first result) and a banner on results and progress | `js/ads.js` (`AD_EVERY`) |
| Free users who want more | Watch a 15-second rewarded ad to unlock drill 2 or 3 for the day | Practice tab |
| Remove ads | $4.99 one-time | Any "Remove ads" button |
| Pro | $6.99 a week or $39.99 a year: every drill, no ads, 7-day plan | Paywall |

The ads are clearly labelled placeholders. Replace the `placeholder` provider in `js/ads.js` with a real network: AdSense / Ad Placement API on the web, or AdMob once the app is wrapped for the stores. Payments are mocked, and unlock on the device only.

## Tests

```
node --test tests/*.test.mjs
```

## How the score works

| Part | Weight | What it measures |
|---|---|---|
| Pitch accuracy | 50% | How far each held note lands from the nearest semitone, in cents. Your overall tuning offset is removed first, so a singer who is consistently a little flat isn't penalised. |
| Control | 30% | Slow drift inside held notes (a 150 ms moving average, so vibrato isn't penalised). |
| Range used | 20% | The 5th to 95th percentile of the notes you sang, out of 19 semitones. |

Range is only flagged as the skill to "train first" when the take covered less than an octave.

## Files

- `js/pitch.js`: YIN pitch detector and note helpers
- `js/score.js`: scoring and weakest-skill logic
- `js/roll.js`: piano-roll drawing
- `js/share.js`: 1080×1350 share card
- `js/plan.js`: 7-day plan content
- `js/app.js`: screens, recording, paywall

## Not done yet

- **Payments.** The paywall is a mock that unlocks Pro locally. Connect Stripe (web) or RevenueCat (app stores) before charging anyone.
- **Accounts and sync.** History is stored in localStorage only.
- **Tested with a real microphone.** The live path has only been run with the synthetic singer, so test it on real voices and phones before launch.
