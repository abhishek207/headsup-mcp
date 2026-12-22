// Dev-only virtual clock. Uses the same fake synth and startup scheduler as local alerts.
// Outputs seconds from request to first audio, then extra silence at every piece boundary.
// The fixed 600 ms greeting pause, chime, OS player startup and audio already inside WAVs
// are outside the gap measurement. Model 150 ms per leveling pass and clause join.
import { fakeLocalTiming } from "../local.mjs";
import { sentences, streamPlan, streamTiming } from "../speech.mjs";

const greet = "Hello from Kosh.";
const lead = "Thread: Fix pricing page, in Kosh.";
const body = [
  "The pricing page is ready for review, but the mobile layout still needs your approval.",
  "I checked the new prices against the spreadsheet.",
  "The updated links are ready to try in the preview.",
  "The checkout button now opens the correct page.",
  "I added the smaller images to the preview so you can test it on your phone.",
  "The screenshots show where the copy changed.",
  "I kept a copy of the previous pricing table for comparison.",
  "Please confirm the new layout before the next release.",
];
const profiles = {
  idle: { MS: 4, LOAD_MS: 225, JITTER: 0.06 },
  busy: { MS: 17, LOAD_MS: 500, JITTER: 0.12 },
  "very busy": { MS: 23, LOAD_MS: 650, JITTER: 0.09 },
  slowdown: { MS: 17, LOAD_MS: 500, JITTER: 0.12, SLOW_FACTOR: 3.2 },
};
const LEVEL_S = 0.15;

function simulate(rule, count, profile, warm, { phase = 0, workers = 1, split = true } = {}) {
  const o = { greet, text: [lead, ...body.slice(0, count - 1)].join(" ") };
  const slowdown = profile.SLOW_FACTOR ? { SLOW_AFTER_MS: { 2: 1650, 4: 2300, 8: 3300 }[count] } : {};
  const fake = fakeLocalTiming(Object.fromEntries(
    Object.entries({ ...profile, ...slowdown, PHASE: phase }).map(([name, value]) => [`HEADS_UP_FAKE_TTS_${name}`, value]),
  ));
  const units = rule === "new" ? streamPlan(o, { greetHit: warm, leadHit: warm }) : [
    // 1.7.0 starts with the greeting on a cache hit, before the first body piece.
    { text: greet, parts: [greet], hit: warm, pause: 600 },
    ...sentences(o.text).map((text) => ({ text, parts: [text], pause: 0 })),
  ];
  if (!split) for (const unit of units) unit.parts = [unit.text];

  const events = [];
  let now = 0;
  const at = (time, fn) => {
    const event = { time, fn };
    events.push(event);
    return () => { event.fn = null; };
  };
  const clock = { now: () => now, after: (seconds, fn) => at(now + seconds, fn) };
  let first = null;
  let end = 0;
  let extension = 0;
  const gaps = [];
  const play = (value) => {
    if (typeof value === "number") {
      end += value / 1000;
      if (value !== 600) extension += value / 1000;
      return;
    }
    if (first === null) first = now;
    else gaps.push(Math.max(0, now - end) + extension);
    extension = 0;
    end = Math.max(end, now) + value.seconds;
  };
  const held = [];
  let ahead = 0;
  const rates = [];
  const timing = rule === "new" ? streamTiming(units, play, clock) : {
    generated(_i, text, seconds) {
      if (text.length >= 20) {
        rates.push(seconds / text.length);
        if (rates.length > 2) rates.shift();
      }
    },
    ready(value) {
      if (first !== null) {
        play(value);
        if (value.pause) play(value.pause);
        return;
      }
      held.push(value);
      ahead += value.seconds + value.pause / 1000;
      const left = units.slice(held.length);
      const need = left.reduce((n, u) => n + u.text.length * Math.max(0, ...rates) * 1.3 + LEVEL_S, 0);
      if (rule === "1.7.0" || !left.length || (rates.length && ahead >= need)) {
        for (const piece of held) {
          play(piece);
          if (piece.pause) play(piece.pause);
        }
      }
    },
  };

  let lastLevel = 0;
  let sequence = 0;
  const free = Array(workers).fill(fake.loadMs / 1000);
  for (const [i, unit] of units.entries()) {
    let made = 0;
    if (!unit.hit) {
      // Assign complete sentences to the next free model. Both load at once, with
      // independent cores, no contention or coordination cost. An optimistic bound.
      const worker = free.indexOf(Math.min(...free));
      made = free[worker];
      for (const text of unit.parts) {
        const seconds = fake.pieceMs(text, sequence++, made * 1000) / 1000;
        made += seconds;
        at(made, () => timing.generated(i, text, seconds));
      }
      free[worker] = made;
    }
    lastLevel = Math.max(lastLevel, made) + LEVEL_S * unit.parts.length;
    const seconds = unit.parts.reduce((n, text) => n + fake.audioSeconds(text), 0);
    at(lastLevel, () => timing.ready({ seconds, pause: unit.pause }, seconds));
  }
  while (events.length) {
    events.sort((a, b) => a.time - b.time);
    const { time, fn } = events.shift();
    now = time;
    fn?.();
  }
  return { first, gaps, generated: Math.max(...free) };
}

const f = (value) => value.toFixed(2);
const format = ({ first, gaps }) => `${f(first)} / [${gaps.map(f).join(", ")}]`;
console.log("First word / every extra gap (seconds). Sentence count includes the place line.");
console.log("Cache | Load | Sentences | 1.7.0 | 1.7.1 | New");
let steadyLarge = 0;
let steadyLate = 0;
let steadySlowStart = 0;
const sudden = Object.fromEntries(["1.7.0", "1.7.1", "new"].map((rule) => [rule, 0]));
for (const warm of [true, false]) {
  for (const [name, profile] of Object.entries(profiles)) {
    for (const count of [2, 4, 8]) {
      const row = ["1.7.0", "1.7.1", "new"].map((rule) => simulate(rule, count, profile, warm));
      console.log([warm ? "warm" : "cold", name, count, ...row.map(format)].join(" | "));
      for (let phase = 0; phase < 16; phase++) {
        const before = simulate("1.7.1", count, profile, warm, { phase });
        const after = simulate("new", count, profile, warm, { phase });
        if (name === "slowdown") {
          for (const rule of Object.keys(sudden)) {
            const result = rule === "new" ? after : rule === "1.7.1" ? before : simulate(rule, count, profile, warm, { phase });
            sudden[rule] += Number(result.gaps.some((gap) => gap > 0.500001));
          }
        } else {
          steadyLarge += Number(after.gaps.some((gap) => gap > 0.500001));
          steadyLate += Number(after.first > before.first + 0.000001);
          steadySlowStart += Number(warm && after.first >= 2);
        }
      }
    }
  }
}

console.log(`\n16 jitter phases per row. Steady new: ${steadyLarge}/288 lines with gaps >500 ms, ${steadyLate}/288 later than 1.7.1, ${steadySlowStart}/144 warm starts >=2 s.`);
console.log(`Sudden slowdown, lines with gaps >500 ms out of 96: ${JSON.stringify(sudden)}.`);
console.log("\nFirst word with and without the first clause split, 8 sentences with cached opening (seconds).");
for (const [name, profile] of Object.entries(profiles)) {
  const result = [true, false].map((split) => simulate("new", 8, profile, true, { split }));
  console.log([name, ...result.map(({ first }) => f(first))].join(" | "));
}
console.log("\nOptimistic two-model comparison, 8 sentences with cached opening (seconds).");
console.log("Load | One model first/finished synth | Two models first/finished synth");
for (const [name, profile] of Object.entries(profiles)) {
  const result = [1, 2].map((workers) => simulate("new", 8, profile, true, { workers }));
  console.log([name, ...result.map(({ first, generated }) => `${f(first)} / ${f(generated)}`)].join(" | "));
}
