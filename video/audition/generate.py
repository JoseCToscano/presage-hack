"""Voice auditions: one narrator line and one spotter line per candidate voice. Run: zsh -ic 'python3 -I video/audition/generate.py'"""
import json, os, urllib.request
H = os.path.dirname(os.path.abspath(__file__))
VOICES = {"brian": "nPczCjzI2devNBz1zQrb", "bill": "pqHfZKP75CvOlQylNhV4", "adam": "pNInz6obpgDQGcFmaJgB",
          "daniel": "onwK4e9ZLuTAKqWW03F9", "callum": "N2lVS1w4EtoT3dr4eOWO", "harry": "SOYHLrjzK2X1ezoPC6cr", "archer": "Fahco4VZzobUeiPqni1S"}
NARR = "Every shooter learns it the same way. Breathe in, breathe out, and fire in the quiet at the bottom. Long Quiet makes that quiet the trigger."
SPOT = "[whispers] Easy. Breathe out... Send it. ... Hit."
key = os.environ["ELEVENLABS_API_KEY"]
for name, vid in VOICES.items():
    for tag, text in (("narr", NARR), ("spot", SPOT)):
        body = {"text": text, "model_id": "eleven_v4", "language_code": "en"}
        req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{vid}?output_format=mp3_44100_128",
                                     data=json.dumps(body).encode(), headers={"xi-api-key": key, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as r: open(os.path.join(H, f"{name}-{tag}.mp3"), "wb").write(r.read())
        except urllib.error.HTTPError as e: print("fail", name, tag, e.code, e.read()[:200].decode(errors="replace"))
print("done")
