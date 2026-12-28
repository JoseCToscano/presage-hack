"""Recorded frames (RECORD=dir) -> constant 30 fps 1920x1080 MP4, keeping real timing. Usage: python3 -I frames2mp4.py dir out.mp4"""
import json, os, subprocess, sys
d, out = sys.argv[1], sys.argv[2]
t = json.load(open(os.path.join(d, 'times.json')))
lst = os.path.join(d, 'frames.txt')
with open(lst, 'w') as f:
    for i, ms in enumerate(t):
        dur = ((t[i + 1] if i + 1 < len(t) else ms + 33) - ms) / 1000
        f.write(f"file 'f{i + 1:06d}.jpg'\nduration {dur:.4f}\n")
    f.write(f"file 'f{len(t):06d}.jpg'\n")
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst,
                '-vf', 'scale=1920:-2:flags=lanczos,crop=1920:1080,fps=30,format=yuv420p',
                '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-tune', 'film', out], check=True)
print('wrote', out, 'offset_ms', t[0])
