# Long Quiet

**A shooting race where only the pause between breaths hits.** Your webcam reads the rise and fall of your chest
with the [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra), and the scope sways with it in
real time. It only goes still in the short pause after you breathe out, the natural respiratory pause. You fire
whenever you like; your breathing decides whether the shot lands, against a race clock and then a thunderstorm.

Built for the DEV.to Presage SmartSpectra SDK Challenge, Round Two. Demo video: https://youtu.be/ug2F7ptmbrw

## Try it in two minutes (no camera, no API key)
```bash
cd app
npm install
npm run demo
```
This plays a recorded breathing session (only the chest waveform numbers and blink flags, no video) instead of the
camera. The screen says "Replay (no camera)" the whole time. Press Space to fire when the scope goes still.

## Play it live
Requirements: macOS on Apple Silicon, Node 20+ (24 recommended), a webcam, and a SmartSpectra API key from
[physiology.presagetech.com](https://physiology.presagetech.com).

```bash
cp .env.example .env          # then put your key after SMARTSPECTRA_API_KEY=
cd app
npm install
npm start
```

macOS asks for camera access the first time (it may name your terminal app, since that is what launched the game). Sit about an arm's length back so your chest shows down to
mid-torso, in good light. Plain tops work best; dark or tightly striped clothing makes breathing harder to read.

## How it plays
1. **Consent.** The camera stays off until you turn it on. A **Stop camera** button is always visible.
2. **Get into position.** The SDK's framing hints are shown in plain words until your face and chest are in view.
3. **Breathe normally for 15 seconds.** The game learns your own breathing, so the scope is fair to you.
4. **Three stages of five steel plates**, at 1,040, 1,200 and 1,400 yards. Pick a plate with the mouse or arrow
   keys; the scope snaps to it, so the skill is *when* you fire (Space or click). Plates shrink each stage, and
   every miss adds a 10-second penalty to the race clock.
   - While you breathe, the glass blurs, the view drifts with your chest and a dark scope shadow creeps in.
   - In the pause after an exhale (not a hold on full lungs), the wind goes quiet, the glass snaps sharp and the spotter says **"Send it."**
   - The bullet takes a beat to arrive. Then the steel rings and the plate swings, or dust kicks up where you missed,
     and the spotter calls it: "Hit." or "Miss, low left."
   - Hold too long (more than about 5 s) and the scope starts to shake.
   - Blink as you fire (from 200 ms before to 150 ms after) and the shot flinches.
   - **Stage 3 brings a storm.** A thunderclap and lightning, then gusts that shake the scope. The game times how
     many seconds it takes you to find your pause again.
   - If the samples stop, or the SDK reports bad framing for more than a second, shooting and the clock both stop
     and the hint says what to fix. The game never plays on a doubtful reading. Bad framing during calibration
     sends you back to the framing step.
5. **See your race.** Your breathing wave with every shot marked on it, how many hit in the pause versus
   mid-breath, and how you handled the thunder.

## Does breathing really decide the shot?
Same recorded breathing, two bots. Run `cd app && npm run bots` to reproduce it (about 3 minutes, no camera):

| Bot | Race time | Plates |
|---|---|---|
| Fires only in the pause | about 0:40 | 15 of 15 |
| Fires every 1.6 s regardless | 2:11.5 | 4 of 15 |

Times vary by a second or two from run to run. `npm test` also checks the hit rates on the same recording:
shots in the pause hit at least 85% of the time, mid-breath shots at most 40%.

Live on my webcam (the race in the demo video): shots fired in the pause hit 6 of 6; shots fired mid-breath hit 3
of 9.

## How it uses the SDK
| Signal | Used for | Measured on a MacBook Pro camera |
|---|---|---|
| Chest breathing waveform (`breathing.upperTrace`) | Scope sway, steadiness, storm recovery | ~30 samples/s, ~60 ms behind live |
| Blinking (`face.blinking`) | The trigger flinch | ~30 samples/s, ~60 ms |
| Validation status | Plain-language framing hints | — |

Why the waveform's speed and not a "breath held: yes or no" detector: in our tests, a yes/no detector either missed
real holds or fired during the ordinary pause at the end of each exhale. The *speed* of the waveform separated
holding from breathing by 3.5×, so the scope reacts to it continuously. The scripts from those tests are in
`spikes/` (the raw recordings are not published; the demo recording is). The steady state also requires a
breathed-out chest: a still chest on full lungs is not the pause.

Developers:
- `npm test` runs the sway-model tests, including one on the real demo recording.
- `npm run bots` races the two bots above.
- `REPLAY=path/to/recording.jsonl npm start` replays any recording.
- `tools/terrain.mjs` generates the valley map (procedural, no map data). `tools/spotter-voice.py` and
  `video/sfx/generate.py` regenerate the spotter's lines and the sound effects (needs an ElevenLabs key).
- `RECORD=dir npm start` (developer only, used for the demo video) saves every frame and the game events to `dir`.

## Consent and Data Handling
- **Camera consent:** the camera starts only after you press "Turn on the camera and play", and stops when you
  press "Stop camera", finish, or close the app. A camera indicator is visible the whole time it is on.
- **Processing:** video frames are processed on your computer by the SmartSpectra SDK. The app sends no video,
  images or breathing data anywhere.
- **Storage:** nothing is saved. Breathing samples live in memory for the current session (at most the last 3
  minutes) and are discarded when the camera stops or the app closes. The only exception is the developer flag
  `RECORD=dir`, which you must set yourself; it saves frames to that folder for making a video.
- **Sharing:** none. There are no accounts, no analytics and no servers of our own.
- **Retention and deletion:** there is nothing to delete, because nothing is kept. Closing the app removes
  everything.
- **Network:** the SDK contacts Presage to validate the API key and usage. Per Presage's documentation, video
  never leaves the device. SDK telemetry is turned off (`enableTelemetry: false`).
- **AI at play time:** none. The spotter's calls and the sound effects were generated once with ElevenLabs and
  ship as audio files, played on the device. M mutes the voice.
- **A game, not a health product:** "steadiness" and recovery time are game scores, not measurements of health or
  stress.
- **Demo recording:** `app/demo/breathing-sample.jsonl` is the author's own breathing waveform, shared with consent,
  so the game can be tried without a camera.

## Why the pause
Biathletes ski into the range breathing hard and get seconds to shoot; in a study of 21 youth biathletes wearing
breathing belts, hits came after about 0.65 s without breathing
([Žák & Ondráček, 2021](https://journals.muni.cz/studiasportiva/article/download/14699/33369/41232)). Marksmanship
manuals call it the natural respiratory pause: "the temporary cessation of breathing between an exhale and inhale"
([U.S. Army FM 3-22.9, 2006](https://archive.org/download/MManuals/Fm23-9RifleMarksmanshipM16a1M16a2-3M16a4AndM4Carbine2003.pdf)).
You can't see your own breathing; Long Quiet shows it to you through the scope, with nothing but a webcam.

## License
MIT, for this project's code. The SmartSpectra SDK is under its own license.
