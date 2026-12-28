"""Builds the Long Quiet demo video from a gameplay recording, HTML plates and the voiceover. Re-run to rebuild.
Usage: python3 -I video/assemble.py <gameplay.mp4> <events.jsonl> <offset_ms> [out.mp4]
- gameplay.mp4: from frames2mp4.py (RECORD=dir run of the app); events.jsonl and offset_ms from the same run.
- Sound: the game's own recorded effects (video/sfx, ElevenLabs) and the spotter's recorded calls (app/renderer/assets/voice). No music.
"""
import itertools, json, os, re, subprocess, sys

V = os.path.dirname(os.path.abspath(__file__))
SRC, EVENTS, OFFSET = sys.argv[1], sys.argv[2], int(sys.argv[3])
OUT = sys.argv[4] if len(sys.argv) > 4 else os.path.join(V, 'long-quiet-demo.mp4')
TMP = os.path.join(V, 'build'); os.makedirs(TMP, exist_ok=True)
PL = os.path.join(V, 'plates')

# (kind, source, start_s, dur_s, vo_slot, spotter_audible) — clips are cut from the gameplay recording
SEGMENTS = [  # times are in the live recording (rec-live.mp4)
    ('clip', SRC, 62.0, 10.5, 'v1', False),        # cold open over live play: sway, "Send it", a shot in the pause, steel
    ('png', 'title.png', 0, 2.2, None, False),
    ('clip', SRC, 17.5, 4.0, 'v2', False),         # framing: face and chest in the outline
    ('clip', SRC, 22.0, 6.0, None, False),         # calibration countdown with the live trace
    ('clip', SRC, 31.0, 8.0, 'v3', False),         # the scope sways with the chest; camera inset
    ('clip', SRC, 42.3, 4.5, 'v4', False),         # mid-breath: miss; in the pause: hit
    ('png', 'stats.png', 0, 5.0, 'v5', False),
    ('clip', SRC, 50.0, 8.0, None, False),         # end of stage 1: the penalty banner
    ('clip', SRC, 76.0, 15.0, 'v6', False),        # the storm: thunder, settle, hits
    ('png', 'consent.png', 0, 3.6, 'v7', False),
    ('clip', SRC, 96.2, 4.0, None, False),         # the live results screen
    ('png', 'end.png', 0, 6.0, 'v8', False),
]
VO_LEAD = 0.25  # seconds into its segment that a voice line starts

def run(*a): subprocess.run(a, check=True)
def dur(p): return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p], capture_output=True, text=True, check=True).stdout)

# ---- video ----
parts, t, vo_at, clip_windows = [], 0.0, [], []
for i, (kind, src, start, d, vo, spot) in enumerate(SEGMENTS):
    if vo:  # a line may run over the next shots, but must end before the next line starts
        room = d + sum(x[3] for x in itertools.takewhile(lambda x: not x[4], SEGMENTS[i + 1:]))
        d += max(0, dur(os.path.join(V, 'vo', f'{vo}.mp3')) + VO_LEAD + 0.4 - room)
    part = os.path.join(TMP, f'p{i:02d}.mp4')
    if kind == 'clip':
        run('ffmpeg', '-v', 'error', '-y', '-ss', f'{start}', '-i', src, '-t', f'{d}', '-an',
            '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', part)
        clip_windows.append((start, d, t, spot))
    else:
        run('ffmpeg', '-v', 'error', '-y', '-loop', '1', '-i', os.path.join(PL, src), '-t', f'{d}',
            '-vf', f'scale=1920:1080:flags=lanczos,fps=30,fade=in:0:9,fade=out:st={d - 0.3}:d=0.3,format=yuv420p',
            '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-tune', 'stillimage', part)
    if vo: vo_at.append((vo, t + VO_LEAD))
    parts.append(part); t += d
total = t
lst = os.path.join(TMP, 'parts.txt')
open(lst, 'w').write(''.join(f"file '{p}'\n" for p in parts))
silent = os.path.join(TMP, 'video.mp4')
run('ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', silent)

# ---- sound effects: the same recordings the game plays ----
SFXD = os.path.join(V, 'sfx'); VOICE = os.path.join(V, '..', 'app', 'renderer', 'assets', 'voice')
def sfx(name): return os.path.join(SFXD, f'{name}.mp3')
bed = os.path.join(TMP, 'wind.wav')
run('ffmpeg', '-v', 'error', '-y', '-stream_loop', '-1', '-i', sfx('wind'), '-t', f'{total}', '-ar', '48000', '-ac', '1', bed)
def slug(t): return re.sub(r'[^a-z0-9]+', '-', t.lower()).strip('-')

# map recorded game events into output time
events = [json.loads(l) for l in open(EVENTS)]
cues = []  # (file, at_s, gain_db)
for e in events:
    s = (e['ms'] - OFFSET) / 1000
    for start, d, out_at, spot in clip_windows:
        if start <= s < start + d:
            at = out_at + (s - start); kind = e['ev'].split(' ')[0]
            if kind in ('shot', 'hit', 'miss', 'thunder'):
                cues.append((sfx(kind), at, {'shot': -4, 'hit': -3, 'miss': -6, 'thunder': -2}[kind]))
                if kind == 'shot': cues.append((sfx('bolt'), at + 1.3, -9))
                if kind == 'thunder':  # rain from the first clap to the end of this clip
                    rain_len = out_at + d - at
                    if rain_len > 0.5:
                        r = os.path.join(TMP, f'rain{len(cues)}.wav')
                        run('ffmpeg', '-v', 'error', '-y', '-stream_loop', '-1', '-i', sfx('rain'), '-t', f'{rain_len}', '-af', f'afade=out:st={max(0, rain_len - 0.8)}:d=0.8', r)
                        cues.append((r, at, -10))
            elif kind == 'say' and spot:
                cues.append((os.path.join(VOICE, slug(e['ev'][4:]) + '.mp3'), at, 0))
# the end card: the spotter calls it, the shot, a beat, the steel
end_at = total - 6.0
for f, at, g in [(os.path.join(VOICE, 'send-it.mp3'), end_at + 3.2, 0), (sfx('shot'), end_at + 4.0, -4), (sfx('hit'), end_at + 4.9, -3)]:
    cues.append((f, at, g))

# ---- mix: VO lines + cues + a low wind bed, normalised to -16 LUFS ----
inputs, filt, labels = [], [], []
def add(path, at, gain_db):
    k = len(inputs) // 2; inputs.extend(['-i', path])
    filt.append(f'[{k}:a]aresample=48000,aformat=channel_layouts=stereo,volume={gain_db}dB,adelay={int(at * 1000)}:all=1[a{k}]')
    labels.append(f'[a{k}]')
srt = []
for slot, at in vo_at:
    p = os.path.join(V, 'vo', f'{slot}.mp3'); add(p, at, 0); srt.append((at, at + dur(p), slot))
for p, at, g in cues: add(p, at, g)
add(bed, 0, -24)
filt.append(f"{''.join(labels)}amix=inputs={len(labels)}:normalize=0,atrim=0:{total},loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.84:level=disabled[out]")
mixed = os.path.join(TMP, 'mix.m4a')
run('ffmpeg', '-v', 'error', '-y', *inputs, '-filter_complex', ';'.join(filt), '-map', '[out]', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', mixed)
run('ffmpeg', '-v', 'error', '-y', '-i', silent, '-i', mixed, '-c:v', 'copy', '-c:a', 'copy', '-shortest', '-movflags', '+faststart', OUT)

# ---- captions from the same VO table ----
lines = dict((s, tx) for s, tx in json.load(open(os.path.join(V, 'vo', 'lines.json'))))
def ts(x): h, r = divmod(x, 3600); m, s = divmod(r, 60); return f'{int(h):02d}:{int(m):02d}:{int(s):02d},{int((s % 1) * 1000):03d}'
with open(OUT.replace('.mp4', '.en.srt'), 'w') as f:
    for i, (a, b, slot) in enumerate(srt, 1):
        f.write(f'{i}\n{ts(a)} --> {ts(b)}\n{lines[slot].replace(" S D K", " SDK")}\n\n')
print(f'wrote {OUT} ({total:.1f} s)')
