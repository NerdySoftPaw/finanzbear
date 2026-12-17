# Calm ambient background track, generated (no licensing questions). Usage: music.py <seconds> <out.wav>
import sys, wave
import numpy as np

dur = float(sys.argv[1]); out = sys.argv[2]
sr = 48000
t = np.arange(int(dur * sr)) / sr
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
bpm = 84; beat = 60 / bpm; bar = 4 * beat
# Cmaj7 – Am7 – Fmaj7 – G6sus, gentle and warm
prog = [[48, 60, 64, 67, 71], [45, 57, 60, 64, 67], [41, 53, 57, 60, 64], [43, 55, 59, 62, 64]]
L = np.zeros_like(t); R = np.zeros_like(t)

def env(n, a, r):
    e = np.ones(n)
    ai, ri = min(int(a * sr), n // 2), min(int(r * sr), n // 2)
    e[:ai] = np.linspace(0, 1, ai) ** 2
    e[-ri:] *= np.linspace(1, 0, ri) ** 2
    return e

nbars = int(np.ceil(dur / bar)) + 1
for b in range(nbars):
    chord = prog[b % len(prog)]
    s0 = int(b * bar * sr); n = int(bar * 1.15 * sr)  # slight overlap
    if s0 >= len(t): break
    n = min(n, len(t) - s0); tt = np.arange(n) / sr
    e = env(n, 1.2, 1.0)
    for i, m in enumerate(chord[1:]):
        pad = sum(np.sin(2 * np.pi * (hz(m) + d) * tt + i) for d in (-0.35, 0.0, 0.4)) / 3
        pad += 0.15 * np.sin(2 * np.pi * 2 * hz(m) * tt)
        pan = 0.35 + 0.1 * i
        L[s0:s0 + n] += 0.055 * pad * e * (1 - pan); R[s0:s0 + n] += 0.055 * pad * e * pan
    bass = np.sin(2 * np.pi * hz(chord[0]) * tt) * np.exp(-tt * 0.6)
    L[s0:s0 + n] += 0.07 * bass * e; R[s0:s0 + n] += 0.07 * bass * e
    # soft arpeggio, eighth notes, one octave up
    arp = [chord[1] + 12, chord[2] + 12, chord[3] + 12, chord[4] + 12]
    for k in range(8):
        a0 = s0 + int(k * beat / 2 * sr)
        an = min(int(1.4 * sr), len(t) - a0)
        if an <= 0: continue
        at = np.arange(an) / sr
        m = arp[(k * 3 + b) % 4]
        note = (np.sin(2 * np.pi * hz(m) * at) + 0.25 * np.sin(2 * np.pi * 2 * hz(m) * at)) * np.exp(-at * 3.2)
        note *= np.minimum(1, at / 0.004)
        pan = 0.3 if k % 2 else 0.7
        vol = 0.022 if k % 2 else 0.03
        L[a0:a0 + an] += vol * note * (1 - pan); R[a0:a0 + an] += vol * note * pan

# fade in / out, normalise
fade = np.ones_like(t); fi, fo = int(2 * sr), int(4 * sr)
fade[:fi] = np.linspace(0, 1, fi); fade[-fo:] = np.linspace(1, 0, fo)
stereo = np.stack([L * fade, R * fade], axis=1)
stereo /= np.max(np.abs(stereo)) / 0.8
with wave.open(out, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(sr)
    w.writeframes((stereo * 32767).astype("<i2").tobytes())
print(out, round(dur, 1), "s")
