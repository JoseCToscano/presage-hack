"""The spotter's calls, pre-recorded with ElevenLabs ("Adam") so the game plays them offline.
Run: zsh -ic 'python3 -I tools/spotter-voice.py'  -> app/renderer/assets/voice/<slug>.mp3. Never prints the key.
The game maps each call's text to its file with the same slug; keep CALLS in step with game.js."""
import json, os, re, urllib.request
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'renderer', 'assets', 'voice')
VOICE = "pNInz6obpgDQGcFmaJgB"
dirs = ['low', 'high', 'left', 'right', 'low left', 'low right', 'high left', 'high right', 'just off']
CALLS = ['Send it.', 'Hit.', 'Easy. Breathe out.', 'Miss. You blinked.', 'Clean stage.'] + [f'Miss, {d}.' for d in dirs] \
      + ['1 miss. Penalty.'] + [f'{n} misses. Penalty.' for n in range(2, 6)]
def slug(t): return re.sub(r'[^a-z0-9]+', '-', t.lower()).strip('-')
os.makedirs(OUT, exist_ok=True); key = os.environ["ELEVENLABS_API_KEY"]
for text in CALLS:
    body = {"text": f"[whispers] {text}", "model_id": "eleven_v4", "language_code": "en"}
    req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=mp3_44100_128",
                                 data=json.dumps(body).encode(), headers={"xi-api-key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r: open(os.path.join(OUT, slug(text) + '.mp3'), 'wb').write(r.read())
    except urllib.error.HTTPError as e: print('fail', text, e.code, e.read()[:200].decode(errors='replace'))
print('done', len(CALLS))
