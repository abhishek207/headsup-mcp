import "./helpers.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULTS, normalize } from "../core.mjs";
import { ISSUE_URL, MAX_URL_LENGTH, buildReport, categorizeNote, changedSettings, formatIssueBody, isIssueUrl, issueUrl, recentNotes, voiceEngine } from "../report.mjs";

test("report: includes all allow-listed diagnostic fields cleanly", () => {
  const config = normalize({
    voice: "indian-female",
    quiet_hours: { enabled: true, start: "22:00", end: "07:00" },
    sound: { headphones: "softest" },
  });
  const text = buildReport({
    version: "1.9.0",
    node: "v22.14.0",
    platform: "darwin",
    release: "24.3.0",
    arch: "arm64",
    device: { name: "MacBook Pro Speakers", headphones: false },
    config,
    history: [
      { status: "review", result: "played" },
      { status: "review", result: "skipped", reason: "no sound output on this machine (a remote or headless session)" },
      { status: "completed", result: "played", note: "no ElevenLabs key" },
    ],
  });
  assert.match(text, /^Heads-up: 1\.9\.0$/m);
  assert.match(text, /^Node: v22\.14\.0$/m);
  assert.match(text, /^OS: macOS 24\.3\.0$/m);
  assert.match(text, /^CPU: arm64$/m);
  assert.match(text, /^Output: speakers$/m);
  assert.match(text, /^Voice engine: built-in$/m);
  assert.match(text, /^Changed settings: voice, quiet_hours\.enabled, quiet_hours\.start, quiet_hours\.end, sound\.headphones$/m);
  assert.match(text, /^Recent notes: no_audio_output, missing_provider_key$/m);
});

test("report: voice engine maps built-in, local, ElevenLabs and Sarvam without leaking custom voice names", () => {
  const custom = [
    { provider: "local", provider_id: "am_michael", name: "Secret Local Alias", accent: "American", gender: "Male" },
    { provider: "elevenlabs", provider_id: "elPrivateId99", name: "My Private Clone", accent: "British", gender: "Female" },
    { provider: "sarvam", provider_id: "priya", name: "Mom Voice Clone", accent: "Indian", gender: "Female" },
  ];
  assert.equal(voiceEngine(normalize({ voice: "american-male", custom_voices: custom })), "built-in");
  assert.equal(voiceEngine(normalize({ voice: "local-am_michael", custom_voices: custom })), "local");
  assert.equal(voiceEngine(normalize({ voice: "el-elPrivateId99", custom_voices: custom })), "ElevenLabs");
  assert.equal(voiceEngine(normalize({ voice: "sarvam-priya", custom_voices: custom })), "Sarvam");
});

test("report: privacy allow-list leaks zero planted private values from any field", () => {
  const secrets = [
    "/Users/secretuser/work/top-secret-repo",
    "C:\\Users\\secretuser\\Documents\\private",
    "secretuser",
    "my-private-macbook.local",
    "top-secret-client-project",
    "Secret Project Alias",
    "MutedSecretProject",
    "Confidential M&A Chat Title",
    "Please transfer 50000 to account 99887766",
    "My custom alert wording about payroll",
    "Always call me boss and never mention ACME Corp",
    "192.168.1.42",
    "aa:bb:cc:dd:ee:ff",
    "10.20.30.40",
    "Secret Beach House Office",
    "fixture-private-payment-credential",
    "el_secret_key_abcdef1234567890",
    "My Private Cloned Voice",
    "SecretUser's AirPods Pro",
    "Therapy Focus Mode",
    "RAW_STACK_TRACE_LINE_42",
    "https://internal.corp.example/secret",
  ];

  const config = {
    ...normalize({
      voice: "el-elVoice998877",
      custom_voices: [{ provider: "elevenlabs", provider_id: "elVoice998877", name: "My Private Cloned Voice", accent: "British", gender: "Male" }],
      locations: [{ name: "Secret Beach House Office", mac: "aa:bb:cc:dd:ee:ff" }],
      project_names: {
        enabled: true,
        aliases: { "top-secret-client-project": "Secret Project Alias" },
        muted: ["MutedSecretProject"],
      },
      wording: { review: "My custom alert wording about payroll" },
      agent_instructions: "Always call me boss and never mention ACME Corp. Path /Users/secretuser/work/top-secret-repo",
    }),
    // Extra unexpected fields that might exist in raw config objects must never leak either.
    secret_path: "/Users/secretuser/work/top-secret-repo",
    api_key: "fixture-private-payment-credential",
    host: "my-private-macbook.local",
  };

  const history = [
    {
      status: "review",
      project: "top-secret-client-project",
      thread: "Confidential M&A Chat Title",
      message: "Please transfer 50000 to account 99887766",
      note: "recording failed (ElevenLabs 401: key el_secret_key_abcdef1234567890 rejected at https://internal.corp.example/secret)",
      result: "played",
    },
    {
      status: "completed",
      project: "MutedSecretProject",
      reason: "Focus is on (Therapy Focus Mode)",
      result: "skipped",
    },
    {
      status: "error",
      error: "ENOENT: open /Users/secretuser/work/top-secret-repo RAW_STACK_TRACE_LINE_42",
      result: "error",
    },
    {
      status: "review",
      note: "Sarvam 429: rate limit exceeded for 192.168.1.42 from C:\\Users\\secretuser\\Documents\\private",
      result: "played",
    },
    {
      status: "approval",
      note: "custom raw log with 10.20.30.40 and my-private-macbook.local",
      result: "played",
    },
    {
      status: "completed",
      note: "sixth error should be ignored because limit is 5",
      result: "played",
    },
  ];

  const report = buildReport({
    version: "1.9.0+secretuser",
    node: "v22.14.0-secretuser",
    platform: "linux",
    release: "6.8.0-secretuser-my-private-macbook.local",
    arch: "x64",
    device: { name: "SecretUser's AirPods Pro", headphones: true },
    config,
    history,
  });

  for (const secret of secrets) {
    assert.equal(report.includes(secret), false, `report leaked private value: ${secret}\n---\n${report}`);
  }
  assert.match(report, /^OS: Linux 6\.8\.0$/m);
  assert.match(report, /^Output: headphones$/m);
  assert.match(report, /^Voice engine: ElevenLabs$/m);
  assert.match(report, /Changed settings: .*locations.*project_names\.aliases.*project_names\.muted.*wording.*custom_voices.*agent_instructions/);
  assert.match(report, /^Recent notes: provider_auth_error, focus_active, os_enoent, provider_rate_limit, other$/m);
});

test("report: recentNotes caps at 5 and categorizes safely", () => {
  const history = Array.from({ length: 8 }, (_, i) => ({ note: i % 2 ? "the local voice took too long" : "no Sarvam key" }));
  assert.deepEqual(recentNotes(history), ["missing_provider_key", "timeout", "missing_provider_key", "timeout", "missing_provider_key"]);
  assert.equal(categorizeNote("unrecognized raw dump with /home/alice"), "other");
  assert.equal(categorizeNote(""), null);
  assert.deepEqual(changedSettings(DEFAULTS), []);
});

test("report: issueUrl stays on the one repository and truncates past 6000 characters", () => {
  const small = issueUrl({ title: "Alerts silent", body: formatIssueBody({ summary: "Nothing played.", details: "Heads-up: 1.9.0" }) });
  assert.equal(small.truncated, false);
  assert.equal(isIssueUrl(small.url), true);
  assert.ok(small.url.startsWith(ISSUE_URL + "?"));
  assert.ok(small.url.length <= MAX_URL_LENGTH);

  const huge = issueUrl({ title: "Long report", body: "x".repeat(7000) });
  assert.equal(huge.truncated, true);
  assert.equal(isIssueUrl(huge.url), true);
  assert.ok(huge.url.length <= MAX_URL_LENGTH);
  const params = new URL(huge.url).searchParams;
  assert.equal(params.get("title"), "Long report");
  assert.match(params.get("body"), /paste/i);
  assert.doesNotMatch(params.get("body"), /\bcopied\b/i);

  assert.equal(isIssueUrl("https://github.com/abhishek207/headsup-mcp/issues/new?title=hi"), true);
  assert.equal(isIssueUrl("https://github.com/other/repo/issues/new"), false);
  assert.equal(isIssueUrl("https://evil.example/abhishek207/headsup-mcp/issues/new"), false);
  assert.equal(isIssueUrl("javascript:alert(1)"), false);
  assert.equal(isIssueUrl("https://user@github.com/abhishek207/headsup-mcp/issues/new"), false);
});

test("report: issueUrl never cuts a title inside an emoji or grapheme", () => {
  for (const title of ["x".repeat(139) + "🙂", "x".repeat(138) + "👍🏽", "🙂".repeat(100)]) {
    const out = new URL(issueUrl({ title, body: "details" }).url).searchParams.get("title");
    assert.ok(out.length <= 140);
    assert.equal(out.includes("\uFFFD"), false, `replacement char in ${out}`);
    assert.equal(out, out.toWellFormed(), `lone surrogate in ${out}`);
  }
  assert.equal(new URL(issueUrl({ title: "x".repeat(139) + "🙂", body: "d" }).url).searchParams.get("title"), "x".repeat(139));
  assert.equal(new URL(issueUrl({ title: "x".repeat(138) + "👍🏽", body: "d" }).url).searchParams.get("title"), "x".repeat(138));
});
