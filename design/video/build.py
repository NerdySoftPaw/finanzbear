# Assembles frames + narration + music into an MP4. Usage: build.py desktop|mobile
import json, subprocess, sys
import imageio_ffmpeg

variant = sys.argv[1]
ff = imageio_ffmpeg.get_ffmpeg_exe()
tl = json.load(open(f"timeline-{variant}.json"))
start = tl["scenes"][0]["start"] - tl["offset"]          # cut page loading before the intro
length = tl["end"] - tl["offset"] - start
w, h = (1920, 1080) if variant == "desktop" else (1080, 1920)

subprocess.run([sys.executable, "music.py", f"{length + 1:.2f}", f"music-{variant}.wav"], check=True)

inputs = ["-f", "concat", "-safe", "0", "-i", f"frames-{variant}/list.txt", "-i", f"music-{variant}.wav"]
parts = []
for i, s in enumerate(tl["scenes"]):
    inputs += ["-i", f"audio/{s['id']}.wav"]
    delay = int(max(0, (s["start"] - tl["offset"] - start) * 1000) + 250)
    parts.append(f"[{i + 2}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={delay}|{delay}[v{i}]")
n = len(tl["scenes"])
voices = "".join(f"[v{i}]" for i in range(n))
graph = ";".join(
    [
        f"[0:v]trim=start={start:.3f},setpts=PTS-STARTPTS,fps=30,scale={w}:{h}:flags=lanczos,format=yuv420p[vid]",
        *parts,
        f"{voices}amix=inputs={n}:normalize=0,volume=1.6,asplit=2[voice][key]",
        "[1:a]volume=0.55[mus]",
        "[mus][key]sidechaincompress=threshold=0.03:ratio=8:attack=40:release=600[ducked]",
        "[voice][ducked]amix=inputs=2:normalize=0,alimiter=limit=0.95[aud]",
    ]
)
out = f"finanzbear-erklaervideo-{variant}.mp4"
cmd = [ff, "-y", "-loglevel", "error", *inputs, "-filter_complex", graph, "-map", "[vid]", "-map", "[aud]",
       "-t", f"{length:.3f}", "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-c:a", "aac", "-b:a", "160k",
       "-movflags", "+faststart", out]
subprocess.run(cmd, check=True)
print(out, round(length, 1), "s")
