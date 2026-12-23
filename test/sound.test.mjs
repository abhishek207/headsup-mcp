// Headphone playback tuning, firm speaker cap, override, chime softening,
// fallback when ffmpeg is missing, and the streamed path passing the filter.
import { DATA, optedIn, quiet } from "./helpers.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const bin = join(DATA, "fake-bin");
const playedLog = join(DATA, "played.log");
const volLog = join(DATA, "vol.log");
const devCount = join(DATA, "dev-count.log");
const devModeFile = join(DATA, "dev-mode.txt");
const devVolFile = join(DATA, "dev-vol.txt");
const userVol = join(DATA, "user-vol.txt"); // the volume a user picks while a clip plays
mkdirSync(bin, { recursive: true });

// Stand-in players log the exact file path they were asked to play.
for (const player of ["afplay", "pw-play"]) {
  writeFileSync(join(bin, player), `#!/bin/sh\necho "$1" >> "${playedLog}"\n[ -f "${userVol}" ] && cat "${userVol}" > "${devVolFile}"\ntrue\n`);
  chmodSync(join(bin, player), 0o755);
}

// Stand-in volume + device tools so tests control speakers vs headphones and count device probes.
if (process.platform === "darwin") {
  writeFileSync(join(bin, "system_profiler"), `#!/bin/sh
echo 1 >> "${devCount}"
mode=$(cat "${devModeFile}" 2>/dev/null || echo speakers)
if [ "$mode" = "headphones" ]; then
  echo '{"SPAudioDataType":[{"_items":[{"_name":"AirPods Pro","coreaudio_default_audio_output_device":"spaudio_yes","coreaudio_device_transport":"coreaudio_device_type_bluetooth"}]}]}'
else
  echo '{"SPAudioDataType":[{"_items":[{"_name":"MacBook Pro Speakers","coreaudio_default_audio_output_device":"spaudio_yes","coreaudio_device_transport":"coreaudio_device_type_builtin"}]}]}'
fi
`);
  writeFileSync(join(bin, "osascript"), `#!/bin/sh
if echo "$2" | grep -q "get volume settings"; then
  v=$(cat "${devVolFile}" 2>/dev/null || echo 60)
  echo "$v,false"
else
  echo "$2" | tr '\\n' ';' >> "${volLog}"
  echo "" >> "${volLog}"
  echo "$2" | sed -n 's/^set volume output volume \\([0-9]*\\).*/\\1/p' > "${devVolFile}"
fi
`);
  chmodSync(join(bin, "system_profiler"), 0o755);
  chmodSync(join(bin, "osascript"), 0o755);
} else if (process.platform === "linux") {
  writeFileSync(join(bin, "pactl"), `#!/bin/sh
mode=$(cat "${devModeFile}" 2>/dev/null || echo speakers)
v=$(cat "${devVolFile}" 2>/dev/null || echo 60)
if [ "$1" = "info" ]; then
  echo 1 >> "${devCount}"
  if [ "$mode" = "headphones" ]; then
    echo "Default Sink: bluez_output.AA_BB_CC.1"
  else
    echo "Default Sink: alsa_output.pci-0000_00_1f.3.analog-stereo"
  fi
elif [ "$1" = "list" ] && [ "$2" = "sinks" ]; then
  cat <<EOF
Sink #1
	Name: alsa_output.pci-0000_00_1f.3.analog-stereo
	Description: Built-in Speakers
	Mute: no
	Volume: front-left: 40000 / \${v}% / -5.00 dB
	Properties:
		device.bus = "pci"
		device.form_factor = "internal"
	Active Port: analog-output-speaker

Sink #2
	Name: bluez_output.AA_BB_CC.1
	Description: AirPods Pro
	Mute: no
	Volume: front-left: 40000 / \${v}% / -5.00 dB
	Properties:
		device.bus = "bluetooth"
		device.form_factor = "headset"
	Active Port: headset-output
EOF
else
  echo "$*" >> "${volLog}"
  [ "$1" = "set-sink-volume" ] && echo "\${3%\%}" > "${devVolFile}"
  true
fi
`);
  chmodSync(join(bin, "pactl"), 0o755);
}

process.env.PATH = `${bin}:${process.env.PATH}`;

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const skipShell = process.platform === "win32" && "needs /bin/sh stand-ins";
const skipFfmpeg = !hasFfmpeg && "ffmpeg not installed";
const skipBoth = skipShell || skipFfmpeg;

const { alert, normalize, saveConfig, HEADPHONE_TUNINGS } = await import("../core.mjs");
const { headphoneFilter, tunedFile } = await import("../sound.mjs");
const platform = await import("../platform/index.mjs");
const darwin = await import("../platform/darwin.mjs");
const { pcmOf } = await import("../tts.mjs");

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SAMPLE = join(ROOT, "assets", "local-samples", "voices", "am_michael.mp3");
const TUNED_DIR = join(DATA, "cache", "tuned");

const resetLogs = (mode = "speakers", vol = 60) => {
  writeFileSync(devModeFile, mode);
  writeFileSync(devVolFile, String(vol));
  for (const f of [playedLog, volLog, devCount]) rmSync(f, { force: true });
};
const readLines = (f) => (existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").filter(Boolean) : []);

function measureLufs(file, filter = null) {
  const af = filter ? `${filter},ebur128=peak=true` : "ebur128=peak=true";
  const r = spawnSync("ffmpeg", ["-hide_banner", "-i", file, "-af", af, "-f", "null", "-"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const sum = r.stderr.slice(r.stderr.lastIndexOf("Summary:"));
  return {
    lufs: Number(sum.match(/I:\s*(-?[\d.]+)\s*LUFS/)?.[1]),
    tp: Number(sum.match(/Peak:\s*(-?[\d.]+)\s*dBFS/)?.[1]),
  };
}

function makeChimeWav(out) {
  const r = spawnSync("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "lavfi",
    "-i", "aevalsrc=0.6*exp(-5*t)*(0.5*sin(2*PI*1865*t)+0.35*sin(2*PI*3730*t)+0.2*sin(2*PI*5595*t)):s=44100:d=0.5",
    "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", out,
  ]);
  assert.equal(r.status, 0);
  return out;
}

test("headphoneFilter: presets are ordered, never clip, and soften chimes further", { skip: skipFfmpeg }, () => {
  assert.deepEqual(HEADPHONE_TUNINGS, ["off", "light", "soft", "softest"]);
  assert.equal(headphoneFilter("off"), null);
  assert.equal(headphoneFilter("bogus"), null);
  assert.equal(headphoneFilter("constructor"), null);

  const off = measureLufs(SAMPLE);
  const light = measureLufs(SAMPLE, headphoneFilter("light"));
  const soft = measureLufs(SAMPLE, headphoneFilter("soft"));
  const softest = measureLufs(SAMPLE, headphoneFilter("softest"));
  assert.ok(off.lufs > light.lufs && light.lufs > soft.lufs && soft.lufs > softest.lufs, `ordered LUFS: ${[off.lufs, light.lufs, soft.lufs, softest.lufs]}`);
  for (const m of [light, soft, softest]) assert.ok(m.tp <= -1.5, `no clipping (TP ${m.tp})`);

  const chimeWav = makeChimeWav(join(DATA, "bell.wav"));
  const chimeOff = measureLufs(chimeWav);
  const chimeSpeech = measureLufs(chimeWav, headphoneFilter("soft"));
  const chimeSoft = measureLufs(chimeWav, headphoneFilter("soft", { chime: true }));
  assert.ok(chimeOff.lufs - chimeSoft.lufs >= 10, `chime lowered clearly (${chimeOff.lufs} -> ${chimeSoft.lufs})`);
  assert.ok(chimeSpeech.lufs - chimeSoft.lufs >= 5, `chime lowered more than speech (${chimeSpeech.lufs} -> ${chimeSoft.lufs})`);

  // Continuous stream across two sentences separated by 0.6s silence: zero level pumping.
  const raw = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", SAMPLE, "-ar", "44100", "-ac", "1", "-f", "s16le", "pipe:1"], { maxBuffer: 20_000_000 }).stdout;
  const pause = Buffer.alloc(2 * Math.round(44100 * 0.6));
  const out = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "s16le", "-ar", "44100", "-ac", "1", "-i", "pipe:0", "-af", headphoneFilter("soft"), "-f", "s16le", "pipe:1"], { input: Buffer.concat([raw, pause, raw]), maxBuffer: 20_000_000 }).stdout;
  const rmsDb = (b) => {
    let s = 0;
    for (let i = 0; i < b.length; i += 2) { const v = b.readInt16LE(i) / 32768; s += v * v; }
    return 10 * Math.log10(s / (b.length / 2));
  };
  const diff = Math.abs(rmsDb(out.subarray(raw.length + pause.length, raw.length * 2 + pause.length)) - rmsDb(out.subarray(0, raw.length)));
  assert.ok(diff < 0.05, `no pumping between streamed sentences (${diff.toFixed(3)} dB)`);
});

test("tunedFile: caches, prunes, produces valid 44.1k WAV, and falls back when ffmpeg is missing", { skip: skipFfmpeg }, async () => {
  const dir = join(DATA, "tuned-unit");
  const a = await tunedFile(SAMPLE, "soft", { dir, keep: 2 });
  assert.ok(a.startsWith(dir) && a.endsWith(".wav"));
  assert.ok(pcmOf(readFileSync(a)), "tuned clip is 44.1kHz 16-bit mono WAV");
  const again = await tunedFile(SAMPLE, "soft", { dir, keep: 2 });
  assert.equal(again, a, "cache hit reuses rendered file");

  // Pruning: 3 distinct keys with keep=2 leaves at most 2 files.
  await tunedFile(SAMPLE, "light", { dir, keep: 2 });
  await tunedFile(SAMPLE, "softest", { dir, keep: 2 });
  assert.equal(readdirSync(dir).filter((f) => f.endsWith(".wav")).length, 2);

  // Missing ffmpeg falls back to the original file without throwing.
  const emptyDir = mkdtempSync(join(tmpdir(), "no-ffmpeg-"));
  const origPath = process.env.PATH;
  process.env.PATH = emptyDir;
  try {
    const res = await tunedFile(SAMPLE, "soft", { dir: join(DATA, "tuned-missing") });
    assert.equal(res, SAMPLE);
  } finally {
    process.env.PATH = origPath;
    rmSync(emptyDir, { recursive: true, force: true });
  }

  // End-to-end alert fallback when ffmpeg fails on headphones: plays the original clip.
  if (process.platform !== "win32") {
    const brokenBin = join(DATA, "broken-ffmpeg-bin");
    mkdirSync(brokenBin, { recursive: true });
    writeFileSync(join(brokenBin, "ffmpeg"), "#!/bin/sh\nexit 127\n");
    chmodSync(join(brokenBin, "ffmpeg"), 0o755);
    const savedPath = process.env.PATH;
    process.env.PATH = `${brokenBin}:${savedPath}`;
    try {
      resetLogs("headphones", 25);
      saveConfig(normalize({ ...quiet, chime: false, volume: { auto: false }, sound: { headphones: "softest" } }));
      const r = alert("error", { force: true, source: "test" });
      await r.done;
      const played = readLines(playedLog);
      assert.equal(played.length, 1);
      assert.match(played[0], /voices\/american-male\/error\.mp3$/, "falls back to original clip when ffmpeg fails");
    } finally {
      process.env.PATH = savedPath;
      rmSync(brokenBin, { recursive: true, force: true });
    }
  }
});

test("playback: tunes only on headphones, works with volume.auto off, and detects device once", { skip: skipBoth }, async () => {
  // 1. Speakers with volume.auto off -> untuned original clip.
  resetLogs("speakers", 60);
  saveConfig(normalize({ ...quiet, chime: false, volume: { auto: false }, sound: { headphones: "soft" } }));
  let r = alert("review", { force: true, source: "test" });
  await r.done;
  assert.equal(readLines(playedLog).length, 1);
  assert.ok(!readLines(playedLog)[0].startsWith(TUNED_DIR), "speakers stay untuned");
  assert.equal(readLines(volLog).length, 0, "volume.auto off leaves volume alone");
  assert.equal(readLines(devCount).length, 1, "device detected once");

  // 2. Headphones with volume.auto off -> tuned clip in DATA/cache/tuned, still one device probe.
  resetLogs("headphones", 30);
  r = alert("review", { force: true, source: "test" });
  await r.done;
  assert.equal(readLines(playedLog).length, 1);
  assert.ok(readLines(playedLog)[0].startsWith(TUNED_DIR), "headphones play tuned copy even when volume.auto is off");
  assert.equal(readLines(volLog).length, 0, "volume.auto off leaves volume alone");
  assert.equal(readLines(devCount).length, 1, "device detected once");

  // 3. Speakers above cap with volume.auto on -> turned down to cap (80) and restored (95), untuned audio.
  resetLogs("speakers", 95);
  saveConfig(normalize({ ...quiet, chime: false, volume: { auto: true }, sound: { headphones: "soft" } }));
  r = alert("review", { force: true, source: "test" });
  await r.done;
  assert.ok(!readLines(playedLog)[0].startsWith(TUNED_DIR), "speakers stay untuned");
  const volCalls = readLines(volLog).join("\n");
  assert.match(volCalls, /\b80\b/, "speakers turned down to cap (80)");
  assert.match(volCalls, /\b95\b/, "speakers restored to 95 after alert");
  // On Linux, getVolume() + outputDevice() each call pactl info; on macOS, system_profiler runs once.
  if (process.platform === "darwin") assert.equal(readLines(devCount).length, 1, "single system_profiler call");

  // 4. The user turns the volume down while it plays: their choice stays.
  resetLogs("speakers", 95);
  writeFileSync(userVol, "40");
  r = alert("review", { force: true, source: "test" });
  await r.done;
  rmSync(userVol);
  assert.equal(readFileSync(devVolFile, "utf8").trim(), "40", "a volume changed mid-alert isn't overwritten");

  // 5. The user turns a quieted alert up: the computer goes back to how loud it was, or stays louder.
  for (const [start, picked, end] of [[68, 50, 68], [10, 40, 40]]) {
    resetLogs("headphones", start);
    writeFileSync(userVol, String(picked));
    r = alert("review", { force: true, source: "test" });
    await r.done;
    rmSync(userVol);
    assert.equal(readFileSync(devVolFile, "utf8").trim(), String(end), `started at ${start}, turned up to ${picked}`);
  }
});

test("tune override: previews either sound only with force, while volume caps follow real device", { skip: skipBoth }, async () => {
  saveConfig(normalize({ ...quiet, chime: false, volume: { auto: true }, sound: { headphones: "soft" } }));

  // Real speakers at 95% + force + tune: "headphones" -> tuned audio, speaker cap (80 -> 95).
  resetLogs("speakers", 95);
  let r = alert("review", { force: true, tune: "headphones", source: "test" });
  await r.done;
  assert.ok(readLines(playedLog)[0].startsWith(TUNED_DIR), "override applies headphone tuning on speakers");
  let volCalls = readLines(volLog).join("\n");
  assert.match(volCalls, /\b80\b/, "volume cap follows real speakers (80)");
  assert.doesNotMatch(volCalls, /\b35\b/, "does not apply headphone cap to speakers");

  // Real headphones at 45% + force + tune: "speakers" -> untuned audio, headphone cap (35 -> 45).
  resetLogs("headphones", 45);
  r = alert("review", { force: true, tune: "speakers", source: "test" });
  await r.done;
  assert.ok(!readLines(playedLog)[0].startsWith(TUNED_DIR), "override plays untuned speaker tone on headphones");
  volCalls = readLines(volLog).join("\n");
  assert.match(volCalls, /\b35\b/, "volume cap follows real headphones (35)");
  assert.match(volCalls, /\b45\b/, "volume restored to 45");

  // Without force, tune override is ignored (real headphones stay tuned).
  resetLogs("headphones", 25);
  saveConfig(normalize({ ...quiet, chime: false, cooldown_seconds: 0, volume: { auto: false }, sound: { headphones: "soft" } }));
  r = alert("review", { force: false, tune: "speakers", source: "test" });
  assert.equal(r.played, true, r.reason);
  await r.done;
  assert.ok(readLines(playedLog)[0].startsWith(TUNED_DIR), "tune override ignored when force is false");
});

test("chime is softened with chime preset on headphones and untouched on speakers", { skip: skipBoth }, async () => {
  const bell = makeChimeWav(join(DATA, "test-chime.wav"));
  platform.chimes.unshift(bell);
  try {
    saveConfig(normalize({ ...quiet, chime: true, volume: { auto: false }, sound: { headphones: "soft" } }));
    resetLogs("headphones", 25);
    let r = alert("review", { force: true, source: "test" });
    await r.done;
    const hpFiles = readLines(playedLog);
    assert.equal(hpFiles.length, 2, "chime + clip played");
    assert.match(hpFiles[0], /cache\/tuned\/soft-chime-.*\.wav$/, "chime uses dedicated chime softening");
    assert.match(hpFiles[1], /cache\/tuned\/soft-(?!chime-).*\.wav$/, "clip uses speech tuning");

    resetLogs("speakers", 60);
    r = alert("review", { force: true, source: "test" });
    await r.done;
    const spFiles = readLines(playedLog);
    assert.equal(spFiles.length, 2);
    assert.equal(spFiles[0], bell, "chime untuned on speakers");
    assert.ok(!spFiles[1].startsWith(TUNED_DIR), "clip untuned on speakers");
  } finally {
    platform.chimes.shift();
  }
});

test("streamed path: playStream passes the headphone filter and batches tune on headphones", { skip: skipBoth }, async () => {
  // 1. macOS playStreamArgs + darwin.playStream spawns ffmpeg with -af <filter> (tested on any OS via fake ffmpeg).
  const filter = headphoneFilter("soft");
  assert.ok(!darwin.playStreamArgs(null).includes("-af"));
  const withAf = darwin.playStreamArgs(filter);
  assert.equal(withAf[withAf.indexOf("-af") + 1], filter);

  const streamBin = join(DATA, "fake-stream-bin");
  const argsOut = join(DATA, "stream-ffmpeg-args.txt");
  mkdirSync(streamBin, { recursive: true });
  writeFileSync(join(streamBin, "ffmpeg"), `#!/bin/sh
if [ "$2" = "-devices" ]; then
  echo " D audiotoolbox    AudioToolbox output device"
  exit 0
fi
printf '%s\\n' "$@" > "${argsOut}"
cat >/dev/null
`);
  chmodSync(join(streamBin, "ffmpeg"), 0o755);
  const childCode = `
    import { playStream } from ${JSON.stringify(join(ROOT, "platform", "darwin.mjs"))};
    import { headphoneFilter } from ${JSON.stringify(join(ROOT, "sound.mjs"))};
    const ac = new AbortController();
    const out = playStream(ac.signal, headphoneFilter("soft"));
    if (!out) process.exit(2);
    out.write(Buffer.alloc(1024));
    await out.end();
  `;
  const env = { ...process.env, PATH: `${streamBin}:${process.env.PATH}` };
  delete env.HEADS_UP_NO_STREAM;
  const sub = spawnSync(process.execPath, ["--input-type=module", "-e", childCode], { env, encoding: "utf8" });
  assert.equal(sub.status, 0, sub.stderr);
  const logged = readLines(argsOut);
  assert.equal(logged[logged.indexOf("-af") + 1], filter, "darwin.playStream passes exact filter to ffmpeg");

  // 2. Non-stream batch path (Linux/Windows & HEADS_UP_NO_STREAM=1): tunes batches on headphones, not speakers.
  process.env.HEADS_UP_FAKE_TTS = "1";
  process.env.HEADS_UP_FAKE_TTS_MS = "2";
  try {
    saveConfig(normalize({
      ...optedIn, chime: false, volume: { auto: false }, sound: { headphones: "soft" },
      custom_voices: [{ provider: "local", provider_id: "am_michael" }], voice: "local-am_michael",
    }));
    const msg = "The first sentence of this alert is long enough to stream. The second sentence follows smoothly after it. And a third sentence finishes the test.";
    resetLogs("headphones", 25);
    let r = alert("input", { force: true, source: "test", message: msg });
    await r.done;
    const hpBatches = readLines(playedLog);
    assert.ok(hpBatches.length >= 1 && hpBatches.every((p) => p.startsWith(TUNED_DIR)), `stream batches tuned on headphones: ${hpBatches}`);

    resetLogs("speakers", 60);
    r = alert("input", { force: true, source: "test", message: msg + " One more sentence." });
    await r.done;
    const spBatches = readLines(playedLog);
    assert.ok(spBatches.length >= 1 && spBatches.every((p) => !p.startsWith(TUNED_DIR)), `stream batches untuned on speakers: ${spBatches}`);
  } finally {
    delete process.env.HEADS_UP_FAKE_TTS;
    delete process.env.HEADS_UP_FAKE_TTS_MS;
  }
});
