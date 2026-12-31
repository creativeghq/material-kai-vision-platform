"""Turns the screens saved by record.cjs into a narrated video. Runs on the MIVAA server: compose.py <folder> [...]"""
import hashlib, json, math, os, subprocess, sys, time, urllib.request
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).parent
FFMPEG = "/opt/video-render/bin/ffmpeg"
W, H, FPS, RATE = 1920, 1080, 30, 48000
SCREEN = (120, 24, 1680, 945)
PAGE, INK, ACCENT = (239, 229, 214), (52, 33, 24), (94, 68, 49)
VOICE = "Sarah"
INTRO, OUTRO, GAP = 2.4, 2.2, 0.45


def secrets() -> str:
    pid = subprocess.check_output(["systemctl", "show", "-p", "MainPID", "--value", "mivaa-pdf-extractor"], text=True).strip()
    env = dict(x.split("=", 1) for x in open(f"/proc/{pid}/environ").read().split("\0") if "=" in x)
    key = env.get("SUPABASE_SERVICE_ROLE_KEY") or env["SUPABASE_SECRET_KEY"]
    req = urllib.request.Request(env["SUPABASE_URL"].rstrip("/") + "/rest/v1/platform_secrets?key=eq.FAL_KEY&select=value",
                                 headers={"apikey": key, "Authorization": f"Bearer {key}", "User-Agent": "python"})
    return json.load(urllib.request.urlopen(req, timeout=20))[0]["value"]


def fal(model: str, body: dict, key: str) -> dict:
    head = {"Authorization": f"Key {key}", "Content-Type": "application/json"}
    call = lambda url, data=None: json.load(urllib.request.urlopen(urllib.request.Request(url, data=data, headers=head), timeout=60))
    job = call(f"https://queue.fal.run/{model}", json.dumps(body).encode())
    for _ in range(120):
        if call(job["status_url"])["status"] == "COMPLETED":
            return call(job["response_url"])
        time.sleep(1)
    raise RuntimeError(f"{model} did not finish")


def speak(text: str) -> tuple[np.ndarray, list[dict]]:
    """Paid once: the sound and its timings are kept by text and voice."""
    store = HERE / "voice" / hashlib.sha256(f"{VOICE}|{text}".encode()).hexdigest()[:20]
    if not store.with_suffix(".json").exists():
        store.parent.mkdir(exist_ok=True)
        answer = fal("elevenlabs/tts/eleven-v4", {"text": text, "voice": VOICE, "timestamps": True, "stability": 0.6, "language_code": "el"}, secrets())
        words, open_ = [], False
        for part in answer["timestamps"]:
            for c, a, b in zip(part["characters"], part["character_start_times_seconds"], part["character_end_times_seconds"]):
                if not c.strip():
                    open_ = False
                elif open_:
                    words[-1]["text"] += c
                    words[-1]["end"] = b
                else:
                    words.append({"text": c, "start": a, "end": b})
                    open_ = True
        store.with_suffix(".mp3").write_bytes(urllib.request.urlopen(answer["audio"]["url"], timeout=60).read())
        store.with_suffix(".json").write_text(json.dumps(words, ensure_ascii=False))
    return pcm(store.with_suffix(".mp3")), json.loads(store.with_suffix(".json").read_text())


def pcm(path: Path) -> np.ndarray:
    raw = subprocess.run([FFMPEG, "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", str(RATE), "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


def font(size: int, weight: str = "Semibold") -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(HERE / f"Averta-{weight}.ttf"), size)


def text_image(lines: list[tuple[str, ImageFont.FreeTypeFont, tuple]], width: int, height: int, gap: int = 14) -> np.ndarray:
    im = Image.new("RGB", (width, height), PAGE)
    d = ImageDraw.Draw(im)
    y = (height - sum(f.size for _, f, _ in lines) - gap * (len(lines) - 1)) / 2
    for t, f, colour in lines:
        d.text((width / 2, y + f.size / 2), t, font=f, fill=colour, anchor="mm")
        y += f.size + gap
    return np.asarray(im)[:, :, ::-1]


def captions(words: list[dict]) -> list[tuple[float, str]]:
    """One line at a time: whole sentences where they fit, long ones cut into even parts."""
    out, sentence = [], []
    for i, w in enumerate(words):
        sentence.append(w)
        if w["text"][-1] not in ".;!" and i < len(words) - 1:
            continue
        size = len(" ".join(x["text"] for x in sentence))
        goal = size / math.ceil(size / 64)
        part: list[dict] = []
        for x in sentence:
            line = " ".join(y["text"] for y in part)
            if part and (len(line) + len(x["text"]) / 2 > goal or (line[-1] == "," and len(line) > goal * 0.6)):
                out.append((part[0]["start"], line))
                part = []
            part.append(x)
        out.append((part[0]["start"], " ".join(y["text"] for y in part)))
        sentence = []
    return out


def ease(t: float) -> float:
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def camera(box: dict | None, most: float = 1.7) -> tuple[float, float, float]:
    if not box:
        return 1.0, 0.5, 0.5
    z = min(most, max(1.0, 0.78 / max(box["w"], box["h"] * 1.1)))
    keep = 0.5 / z
    return z, min(max(box["x"] + box["w"] / 2, keep), 1 - keep), min(max(box["y"] + box["h"] / 2, keep), 1 - keep)


def view(img: np.ndarray, cam: tuple[float, float, float], still: bool) -> np.ndarray:
    z, cx, cy = cam
    h, w = img.shape[:2]
    cw, ch = w / z, h / z
    x, y = cx * w - cw / 2, cy * h - ch / 2
    _, _, sw, sh = SCREEN
    if still:
        return cv2.resize(img[round(y):round(y + ch), round(x):round(x + cw)], (sw, sh), interpolation=cv2.INTER_AREA if cw > sw else cv2.INTER_CUBIC)
    k = sw / cw
    return cv2.warpAffine(img, np.float32([[k, 0, -x * k], [0, k, -y * k]]), (sw, sh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


ARROW = np.float32([[0, 0], [0, 25], [6, 19.5], [10, 28.5], [14, 26.8], [10, 18], [18, 18]]) * 1.45


def pointer(frame: np.ndarray, x: float, y: float, press: float) -> None:
    if 0 < press < 1:
        ring = frame.copy()
        cv2.circle(ring, (int(x), int(y)), int(14 + 34 * press), ACCENT[::-1], 5, cv2.LINE_AA)
        cv2.addWeighted(ring, 1 - press, frame, press, 0, frame)
    pts = np.int32((ARROW + [x, y]) * 16)
    cv2.fillPoly(frame, [pts], (255, 255, 255), cv2.LINE_AA, 4)
    cv2.fillPoly(frame, [np.int32((ARROW * 0.78 + [x + 1.9, y + 4]) * 16)], (30, 26, 24), cv2.LINE_AA, 4)


def card(title: str, small: str, logo: Image.Image) -> np.ndarray:
    lines, line = [], ""
    big = font(76, "Bold")
    for word in title.split():
        if big.getlength(f"{line} {word}") > 1400:
            lines.append(line)
            line = word
        else:
            line = f"{line} {word}".strip()
    im = Image.fromarray(text_image([(t, big, INK) for t in [*lines, line]] + [(small, font(34), ACCENT)], W, H, 26)[:, :, ::-1])
    im.paste(logo, ((W - logo.width) // 2, 210), logo)
    return np.asarray(im)[:, :, ::-1]


def compose(folder: Path) -> None:
    began = time.time()
    video = json.loads((folder / "video.json").read_text())
    logo = Image.open(HERE / "logo.png").convert("RGBA")
    logo = logo.resize((420, round(420 * logo.height / logo.width)), Image.LANCZOS)
    scenes, at = [], INTRO
    for s in video["scenes"]:
        sound, words = speak(s["say"])
        length = len(sound) / RATE + GAP + (0.9 if s["kind"] != "show" else 0)
        scenes.append({**s, "sound": sound, "captions": captions(words), "at": at, "length": length})
        at += length
    total = at + OUTRO
    track = np.zeros(int(total * RATE) + RATE, np.float32)
    for s in scenes:
        i = int((s["at"] + 0.15) * RATE)
        track[i:i + len(s["sound"])] += s["sound"]
    bed = np.resize(pcm(HERE / "music.mp3"), len(track)) * 0.045
    fade = int(1.5 * RATE)
    end = int(total * RATE)
    bed[end - fade:end] *= np.linspace(1, 0, fade)
    (track + bed)[:end].astype(np.float32).tofile(folder / "sound.f32")

    out = folder / f"{video['name']}.mp4"
    enc = subprocess.Popen([FFMPEG, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                            "-f", "f32le", "-ac", "1", "-ar", str(RATE), "-i", str(folder / "sound.f32"),
                            "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
                            "-g", "60", "-c:a", "aac", "-b:a", "128k", "-ar", str(RATE), "-movflags", "+faststart", "-shortest", str(out)], stdin=subprocess.PIPE)
    first, last = card(video["title"], "Εκπαίδευση MaterialsHub", logo), card("Δείτε περισσότερα στον οδηγό", "app.materialshub.gr/documentation", logo)
    base = np.full((H, W, 3), PAGE[::-1], np.uint8)
    sx, sy, sw, sh = SCREEN
    for n in range(int(INTRO * FPS)):
        enc.stdin.write(first.tobytes())
    cam_from, spot = camera(None), (0.5, 0.62)
    before = first
    done = int(INTRO * FPS)
    for s in scenes:
        shots = [cv2.imread(str(folder / f)) for f in s["shots"]]
        lines = [(t, text_image([(c, font(36), INK)], W, H - sy - sh)) for t, c in s["captions"]]
        aim = camera(s["focus"]) if s["focus"] else camera(s.get("target"), 1.25)
        to = (s["pointer"]["x"], s["pointer"]["y"]) if s["pointer"] else spot
        press = s["length"] * 0.55 if s["kind"] == "click" else s["length"] * 0.25
        kept = None
        frames = int((s["at"] + s["length"]) * FPS) - done
        for n in range(frames):
            t = n / FPS
            back = ease((t - press - 0.25) / 0.6) if s["kind"] == "click" else 0
            go = ease(t / 0.8)
            goal = [a + (b - a) * back for a, b in zip(aim, camera(None))]
            cam = tuple(a + (b - a) * go for a, b in zip(cam_from, goal))
            pick = 0 if t < press + 0.12 else 1
            if s["kind"] == "type":
                pick = int(min(max((t - press) / (s["length"] * 0.45), 0), 1) * (len(shots) - 1))
            pick = min(pick, len(shots) - 1)
            still = go >= 1 and back in (0, 1)
            if not (still and kept and kept[0] == (pick, back)):
                kept = ((pick, back) if still else None, view(shots[pick], cam, still))
            frame = base.copy()
            frame[sy:sy + sh, sx:sx + sw] = kept[1]
            place = lambda px, py: (sx + ((px - cam[1]) * cam[0] + 0.5) * sw, sy + ((py - cam[2]) * cam[0] + 0.5) * sh)
            if s["focus"] and go > 0.6:
                f = s["focus"]
                a, b = place(f["x"] - 0.004, f["y"] - 0.007), place(f["x"] + f["w"] + 0.004, f["y"] + f["h"] + 0.007)
                a = max(a[0], sx + 3), max(a[1], sy + 3)
                b = min(b[0], sx + sw - 3), min(b[1], sy + sh - 3)
                cv2.rectangle(frame, (int(a[0]), int(a[1])), (int(b[0]), int(b[1])), ACCENT[::-1], 4, cv2.LINE_AA)
            cv2.rectangle(frame, (sx - 1, sy - 1), (sx + sw, sy + sh), (196, 211, 222), 2)
            if s["pointer"]:
                m = ease((t - 0.2) / max(press - 0.6, 0.5))
                px, py = place(spot[0] + (to[0] - spot[0]) * m, spot[1] + (to[1] - spot[1]) * m)
                if sx <= px <= sx + sw and sy <= py <= sy + sh:
                    pointer(frame, px, py, (t - press) / 0.5 if s["kind"] == "click" else 0)
            words = [im for start, im in lines if start + 0.1 <= t]
            if words:
                frame[sy + sh + 4:H] = words[-1][4:]
            if t < 0.3 and s["shots"]:
                frame = cv2.addWeighted(frame, ease(t / 0.3), before, 1 - ease(t / 0.3), 0)
            enc.stdin.write(frame.tobytes())
        before, cam_from, spot = frame, tuple(cam), to
        done += frames
    for n in range(int(OUTRO * FPS)):
        k = ease(n / FPS / 0.4)
        enc.stdin.write((cv2.addWeighted(last, k, before, 1 - k, 0) if k < 1 else last).tobytes())
    enc.stdin.close()
    if enc.wait():
        raise RuntimeError("the video could not be written")
    cv2.imwrite(str(folder / f"{video['name']}.jpg"), cv2.resize(first, (1280, 720), interpolation=cv2.INTER_AREA))
    said = sum(len(s["say"]) for s in scenes)
    print(json.dumps({"video": video["name"], "seconds": round(total, 1), "mb": round(out.stat().st_size / 1e6, 1), "characters": said, "took": round(time.time() - began)}), flush=True)


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        compose(Path(arg))
