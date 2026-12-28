"""Sound effects for Long Quiet (ElevenLabs text-to-sound, ours to use). Run: zsh -ic 'python3 -I video/sfx/generate.py [name ...]'
Writes video/sfx/<name>.mp3; never prints the key."""
import json, os, sys, urllib.request
H = os.path.dirname(os.path.abspath(__file__))
SFX = {  # name: (prompt, seconds, prompt_influence, loop)
    "shot":    ("Single suppressed-free bolt-action rifle shot outdoors, sharp crack and long rolling echo across an empty valley, heard from the shooter's position", 2.5, 0.6, False),
    "hit":     ("Distant steel target plate struck by a rifle bullet, one clear metallic ping that rings out across a field, heard from far away", 2.0, 0.7, False),
    "miss":    ("Rifle bullet impacting dry dirt far away, a dull thud with a small puff of dust, faint", 1.0, 0.6, False),
    "bolt":    ("Bolt-action rifle bolt cycled, crisp metallic clack-clack, close up", 1.0, 0.7, False),
    "thunder": ("Sudden close thunder crack followed by a deep rolling rumble across open plains", 6.0, 0.5, False),
    "rain":    ("Steady rain on open grassland with gusting wind, no thunder", 10.0, 0.4, True),
    "wind":    ("Soft steady wind across a dry open shooting range, calm, no birds", 10.0, 0.4, True),
    "gust":    ("A strong single gust of wind whooshing past a microphone outdoors", 2.5, 0.6, False),
}
key = os.environ["ELEVENLABS_API_KEY"]
want = set(sys.argv[1:])
for name, (text, sec, infl, loop) in SFX.items():
    if want and name not in want: continue
    body = {"text": text, "duration_seconds": sec, "prompt_influence": infl, "loop": loop, "model_id": "eleven_text_to_sound_v2"}
    req = urllib.request.Request("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128",
                                 data=json.dumps(body).encode(), headers={"xi-api-key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r: open(os.path.join(H, f"{name}.mp3"), "wb").write(r.read())
        print("ok", name)
    except urllib.error.HTTPError as e: print("fail", name, e.code, e.read()[:300].decode(errors="replace"))
