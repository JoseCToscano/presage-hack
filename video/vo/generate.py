"""Voiceover for the Long Quiet demo. One mp3 per line. Run: zsh -ic 'python3 -I video/vo/generate.py [slot ...]'
(reads ELEVENLABS_API_KEY from the environment; never prints it)."""
import json, os, sys, urllib.request
H = os.path.dirname(os.path.abspath(__file__))
VOICE = "pNInz6obpgDQGcFmaJgB"  # stock voice "Adam": American, firm, middle-aged (picked by audition)
LINES = [
    ("v1", "Every shooter learns it the same way. Breathe in, breathe out, and fire in the quiet at the bottom. Long Quiet is a race where only that quiet lands the shot."),
    ("v2", "Your webcam reads the rise and fall of your chest, about thirty times a second, with the Presage SmartSpectra S D K. No wearable, and video never leaves your Mac."),
    ("v3", "While you breathe, the scope drifts. In the quiet moment after you breathe out, it goes still. That's when you fire."),
    ("v4", "Fire mid-breath: a miss. Wait for the pause, and the steel rings."),
    ("v5", "Every miss costs ten seconds. In this live race, every shot fired in the pause hit. Six of six. Mid-breath, three of nine. And the misses fell, stage by stage. Three, two, one."),
    ("v6", "In the last stage, a storm rolls in. Thunder, then gusts. The game times how fast you find your pause again."),
    ("v7", "The camera stays off until you say so. Nothing is saved. And it's a game, not a health tool."),
    ("v8", "Long Quiet. Breathe out. Wait for it."),
]
key = os.environ["ELEVENLABS_API_KEY"]
want = set(sys.argv[1:])
for i, (slot, text) in enumerate(LINES):
    if want and slot not in want:
        continue
    body = {"text": text, "model_id": "eleven_v4", "language_code": "en",
            "previous_text": LINES[i - 1][1] if i else None, "next_text": LINES[i + 1][1] if i + 1 < len(LINES) else None}
    req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=mp3_44100_128",
                                 data=json.dumps(body).encode(), headers={"xi-api-key": key, "Content-Type": "application/json"})
    out = os.path.join(H, f"{slot}.mp3")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            open(out, "wb").write(r.read())
        print("ok", out)
    except urllib.error.HTTPError as e:  # the body has the reason, never the key
        print("fail", slot, e.code, e.read()[:300].decode(errors="replace"))
