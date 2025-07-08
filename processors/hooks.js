"use strict";

/**
 * Artillery Processor Hooks — reqres.in test suite
 *
 * Provides:
 *  - beforeScenario / afterScenario lifecycle logging
 *  - Dynamic payload generation (random user data)
 *  - Response validation helpers
 *  - Custom metrics counters
 *  - Token extraction and sharing between requests
 */

const crypto = require("crypto");

// ── Scenario lifecycle ───────────────────────────────────────────────────

function beforeScenario(context, events, done) {
  // Stamp each virtual user with a unique session ID for tracing
  context.vars.sessionId = crypto.randomBytes(8).toString("hex");
  context.vars.scenarioStartMs = Date.now();

  // Pre-generate random user payload so it's consistent within a scenario
  const suffix = crypto.randomBytes(4).toString("hex");
  context.vars.generatedEmail = `loadtest_${suffix}@example.com`;
  context.vars.generatedName  = `LoadTest ${suffix}`;
  context.vars.generatedJob   = pickRandom(["Engineer", "Analyst", "Manager", "Designer", "QA"]);

  return done();
}

function afterScenario(context, events, done) {
  const durationMs = Date.now() - (context.vars.scenarioStartMs || Date.now());
  // Emit custom metric: scenario_duration_ms
  events.emit("counter", "custom.scenario_completed", 1);
  events.emit("histogram", "custom.scenario_duration_ms", durationMs);
  return done();
}

// ── Request / Response hooks ─────────────────────────────────────────────

function beforeRequest(requestParams, context, events, done) {
  // Attach session ID to every request header for server-side tracing
  requestParams.headers = requestParams.headers || {};
  requestParams.headers["X-Session-Id"] = context.vars.sessionId || "unknown";
  requestParams.headers["X-Timestamp"]  = new Date().toISOString();
  return done();
}

function afterResponse(requestParams, response, context, events, done) {
  // Track 4xx / 5xx separately as custom counters
  const status = response.statusCode;

  if (status >= 500) {
    events.emit("counter", "custom.http.5xx", 1);
  } else if (status >= 400 && status !== 404) {
    // 404 is expected in "not found" scenarios — don't count as an error
    events.emit("counter", "custom.http.unexpected_4xx", 1);
  } else if (status >= 200 && status < 300) {
    events.emit("counter", "custom.http.success", 1);
  }

  // Warn on slow responses (>1500ms) without failing the test
  const responseTime = response.timings && response.timings.phases
    ? response.timings.phases.total
    : 0;

  if (responseTime > 1500) {
    events.emit("counter", "custom.http.slow_response", 1);
  }

  return done();
}

// ── Custom functions callable from YAML ──────────────────────────────────

/**
 * generateUserPayload
 * Called via `- function: generateUserPayload` in a flow step.
 * Writes randomised user fields into context.vars.
 */
function generateUserPayload(context, events, done) {
  const suffix = crypto.randomBytes(6).toString("hex");
  context.vars.dynamicName     = `User_${suffix}`;
  context.vars.dynamicEmail    = `user_${suffix}@loadtest.io`;
  context.vars.dynamicJob      = pickRandom([
    "Software Engineer", "Product Manager", "Data Analyst",
    "DevOps Engineer", "QA Engineer", "UX Designer",
  ]);
  return done();
}

/**
 * validateUserList
 * Called after fetching /api/users — asserts the response shape.
 */
function validateUserList(context, events, done) {
  const body = context.vars.userListBody;
  if (!body) return done();

  let parsed;
  try {
    parsed = typeof body === "string" ? JSON.parse(body) : body;
  } catch (e) {
    events.emit("counter", "custom.validation.parse_error", 1);
    return done();
  }

  if (!Array.isArray(parsed.data)) {
    events.emit("counter", "custom.validation.missing_data_array", 1);
  } else {
    const hasRequiredFields = parsed.data.every(
      (u) => u.id && u.email && u.first_name && u.last_name
    );
    if (!hasRequiredFields) {
      events.emit("counter", "custom.validation.incomplete_user_record", 1);
    } else {
      events.emit("counter", "custom.validation.user_list_ok", 1);
    }
  }

  return done();
}

/**
 * logTokenCapture
 * Debug helper — logs when a token was successfully captured.
 */
function logTokenCapture(context, events, done) {
  if (context.vars.authToken) {
    events.emit("counter", "custom.auth.token_captured", 1);
  } else {
    events.emit("counter", "custom.auth.token_missing", 1);
  }
  return done();
}

/**
 * setPageNumber
 * Picks a random page between 1 and 2 for pagination tests.
 */
function setPageNumber(context, events, done) {
  context.vars.randomPage = Math.floor(Math.random() * 2) + 1;
  return done();
}

// ── Utilities ────────────────────────────────────────────────────────────

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

// ── Exports ──────────────────────────────────────────────────────────────

module.exports = {
  beforeScenario,
  afterScenario,
  beforeRequest,
  afterResponse,
  generateUserPayload,
  validateUserList,
  logTokenCapture,
  setPageNumber,
};
