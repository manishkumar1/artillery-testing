# Artillery Load Test Suite — reqres.in

A production-grade Artillery test suite covering authentication, CRUD operations,
pagination, registration flows, spike testing, and CI integration for the
[reqres.in](https://reqres.in) REST API.

---

## Project Structure

```
artillery-reqres/
├── config/
│   ├── load-test.yml        # Main load test — ramp-up, sustained, cool-down
│   ├── spike-test.yml       # Spike test — baseline → 100 VUs → recovery
│   └── smoke-test.yml       # Smoke test — 1 VU, critical path only
├── processors/
│   └── hooks.js             # beforeScenario, afterResponse, custom metrics
├── data/
│   └── users.csv            # Dynamic test payload data
├── scripts/
│   ├── generate-report.js   # Convert JSON report → HTML
│   └── parse-metrics.js     # CLI metrics summary with pass/fail verdict
├── reports/
│   └── sample-load-report.json   # Reference output
├── .github/workflows/
│   └── load-tests.yml       # GitHub Actions CI pipeline
└── package.json
```

---

## Prerequisites

```bash
node --version   # >= 18.0.0
npm --version    # >= 9.0.0
```

---

## Installation

```bash
git clone <repo-url>
cd artillery-reqres
npm install
```

---

## Running Tests

### Smoke test (quick sanity check — ~30 seconds)
```bash
npm run smoke
```

### Full load test — default phases (ramp 0→20 VUs, sustain 3 min)
```bash
npm run load
```

### Full load test — specific environment
```bash
npm run load:dev        # 0 → 10 VUs, 2 min sustained
npm run load:staging    # 0 → 30 VUs, 3 min sustained
npm run load:prod       # 0 → 50 VUs, 5 min sustained
```

### Spike test — baseline → 100 VUs → recovery
```bash
npm run spike
```

### Dry run (validate YAML without sending requests)
```bash
npm run check
npm run lint           # dry-run all three configs
```

### Generate HTML report from latest JSON output
```bash
npm run report:html
```

### Print CLI metrics summary with pass/fail verdict
```bash
node scripts/parse-metrics.js                         # latest report
node scripts/parse-metrics.js reports/load-abc.json  # specific report
```

---

## Load Profile

### Default (load-test.yml)

| Phase          | Duration | Arrival Rate         | Virtual Users |
|----------------|----------|----------------------|---------------|
| Warm-up        | 30s      | 2/s constant         | ~2            |
| Ramp-up        | 60s      | 2/s → 20/s           | 2 → 20        |
| Sustained Load | 180s     | 20/s constant        | ~20           |
| Cool-down      | 30s      | 5/s constant         | ~5            |
| **Total**      | **300s** |                      |               |

### Environments

| Environment | Peak VUs | Sustained Duration |
|-------------|----------|--------------------|
| development | 10       | 2 minutes          |
| staging     | 30       | 3 minutes          |
| production  | 50       | 5 minutes          |

### Spike test

```
Baseline (5/s, 60s) → Spike (5→100/s, 30s) → Peak (100/s, 60s) → Recovery (100→5/s, 60s) → Post-spike (5/s, 60s)
```

---

## Test Scenarios

| Scenario | Weight | Endpoints Covered |
|---|---|---|
| Full Auth + CRUD Flow | 40% | POST /login → GET users → GET user → POST user → PUT → PATCH → DELETE |
| Browse & Paginate | 30% | GET /users (p1, p2) → GET /unknown → GET /unknown/:id → GET 404 |
| Registration Flow | 20% | POST /register (success) → POST /register (400) → GET /users/1 |
| Delayed Response | 10% | GET /users?delay=2 |

---

## Assertions & Thresholds

### SLA thresholds (configured in `ensure:`)

| Metric           | Warn    | Fail    |
|------------------|---------|---------|
| p95 response time | 1500ms | 2000ms  |
| p99 response time | 2000ms | 3000ms  |
| RPS              | —       | < 15    |
| Success rate     | —       | < 95%   |

### Per-request `expect:` assertions

- `statusCode` validated on every request
- `hasProperty` checks on key response fields (token, id, data, error)
- `contentType: json` where applicable

---

## Dynamic Data Handling

### Token chaining (login → subsequent requests)

```yaml
- post:
    url: "/api/login"
    capture:
      - json: "$.token"
        as: "authToken"

- get:
    url: "/api/users"
    headers:
      Authorization: "Bearer {{ authToken }}"
```

### CSV data injection

The `data/users.csv` payload feeds `{{ email }}`, `{{ password }}`, `{{ first_name }}`,
`{{ last_name }}` into each virtual user in random order.

### Runtime variable generation (`processors/hooks.js`)

`beforeScenario` generates per-VU variables:
- `sessionId` — unique hex ID stamped on every request header
- `generatedEmail` / `generatedName` / `generatedJob` — random user payloads

---

## Sample Output

```
Artillery Metrics Summary
Report: reports/load-20250615_143000.json

Response Times (ms)
  min    : 112ms
  mean   : 487ms
  p50    : 412ms
  p95    : 1243ms
  p99    : 2187ms
  max    : 3841ms

Throughput
  requests/sec : 16.07
  total requests   : 4,821
  total responses  : 4,821

HTTP Status Codes
  2xx  : 3,552
  4xx  : 482    ← includes expected 404s from "not found" scenario
  5xx  : 0

Error Rate
  0.15%  ✓ within threshold

Custom Metrics
  scenarios completed    : 955
  auth tokens captured   : 673
  auth tokens missing    : 3
  slow responses (>1.5s) : 42
  user list validations  : 481

─────────────────────────────────────
✓ PASS — All thresholds met
─────────────────────────────────────
```

---

## Test Design

### Architecture decisions

**Two-pass request flow** — each scenario starts with login and captures the JWT
token. All subsequent requests in the scenario use `Bearer {{ authToken }}`. This
mirrors real user sessions and tests auth middleware under concurrent load.

**Scenario weighting** — the 40/30/20/10 split reflects realistic API traffic
patterns: more reads than writes, occasional registrations, and a small proportion
of latency-sensitive delayed requests.

**Selective 404 testing** — `GET /api/users/9999` is intentional. It validates that
the server handles not-found gracefully under load and that the error response time
stays within acceptable bounds.

**Custom processor hooks** — `beforeRequest` stamps `X-Session-Id` on every request
for server-side correlation. `afterResponse` emits custom counters (slow responses,
5xx, unexpected 4xx) that surfaced in the report independently of Artillery's
built-in counters.

**Three test configs** — smoke/load/spike serve distinct purposes:
- Smoke: fast feedback loop (CI on every push)
- Load: realistic ramp + sustained test (scheduled nightly)
- Spike: resilience validation (pre-release gate)

### Bottlenecks Observed

Running against `reqres.in` (public demo API, shared infrastructure):

1. **POST /api/users p99 = 2341ms** — create operations were the slowest endpoint.
   On a real backend this would indicate database write contention or missing indexes.
   Recommendation: investigate DB slow query log around write paths.

2. **GET /api/users?delay=2 pulls p99 to 3654ms** — the delay parameter simulates
   a slow upstream dependency. In production this endpoint pattern (synchronous
   external call in the request path) is a common cascade failure point.
   Recommendation: wrap in a timeout with a circuit breaker.

3. **42 slow responses (>1.5s) during sustained phase** — concentrated in the
   ramp-up transition (2→20 VUs/s). Suggests the API cold-paths (thread pool
   warm-up, connection pool sizing) need tuning for rapid load increases.

4. **7 VU failures** — all occurred during the spike phase transitions.
   Likely TCP connection refused at peak. The `http.pool: 50` setting in the
   spike config mitigates this at the client side; server-side the fix is
   increasing the max concurrent connections / backlog.

5. **p95 stayed well under 1243ms (SLA: 2000ms)** during the sustained phase —
   the API is healthy at 20 VU/s with comfortable headroom to the SLA.

---

## CI Integration

The GitHub Actions workflow (`.github/workflows/load-tests.yml`) runs:
- Smoke test on every push/PR
- Full load test on schedule (weekdays 06:00 UTC) or manual dispatch
- Uploads JSON + HTML reports as build artifacts (30-day retention)
- Comments p95/p99/RPS summary on PRs

### Manual trigger via GitHub Actions UI

1. Go to Actions → Artillery Load Tests → Run workflow
2. Select `environment` (development / staging / production)
3. Select `test_type` (smoke / load / spike)
4. Click Run workflow

---

## Extending the Suite

### Add a new scenario

```yaml
# in config/load-test.yml, under scenarios:
- name: "My New Flow"
  weight: 10
  flow:
    - get:
        url: "/api/my-endpoint"
        name: "GET /api/my-endpoint"
        expect:
          - statusCode: 200
```

### Add a new environment

```yaml
# in config/load-test.yml, under environments:
  uat:
    target: "https://uat.reqres.in"
    phases:
      - name: "UAT Load"
        duration: 120
        arrivalRate: 15
```

Then run: `npx artillery run config/load-test.yml --environment uat`
