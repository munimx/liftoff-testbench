# Liftoff Testbench

An application whose only job is to be deployed by [Liftoff](https://tryliftoff.tech)
and then report, from inside the running container, which Liftoff features
actually worked.

It is deliberately boring software: server-rendered HTML, no build step, no
client framework. Anything clever between Liftoff and the measurement would be
one more thing that can fail and be mistaken for a Liftoff bug.

## Design rules

1. **Never crash on a missing binding.** A testbench that crash-loops reports
   nothing, and "no dashboard" looks identical to "platform is down". Missing or
   broken resources render as a red check, not an exit code.
2. **Never print a secret.** The dashboard is publicly reachable. Bound values
   like `DATABASE_URL` contain credentials, so every variable is reported as
   presence and shape only — length, scheme, host — never content.
3. **`/health` is not `/ready`.** App Platform restarts containers whose health
   check fails. Tying liveness to the database would turn a misconfigured binding
   into an unreachable crash-loop. `/health` is always green while the process
   lives; `/ready` is the strict signal.

## What it verifies

| # | Liftoff feature | How it is proven | Shows as |
|---|---|---|---|
| 1 | Postgres resource binding | connect via injected `DATABASE_URL` | Database binding |
| 2 | Migrations / `preDeployCommand` | read Prisma's `_prisma_migrations` ledger | Migrations |
| 3 | Schema usable after migration | real read/write against `notes` | Database read/write |
| 4 | Redis/Valkey binding | `PING` via injected `REDIS_URL` | Cache binding |
| 5 | Cache persistence | counter survives across requests | Cache read/write |
| 6 | Spaces bucket binding | list + put via `SPACES_BUCKET`/`ENDPOINT`/`REGION` | Spaces binding |
| 7 | Worker components | second service writes heartbeats the web reads | Worker service |
| 8 | Liftoff metadata injection | `LIFTOFF_PROJECT`, `LIFTOFF_ENVIRONMENT` | Liftoff metadata |
| 9 | Vault variables (env + service scope) | operator-set probe variables | Vault variables |
| 10 | BUILD-scope variables | captured into `build-info.json` at build time | Build-scope variables |
| 11 | Service links | detects an injected internal service URL | Service links |
| 12 | Expanded bindings | `PGHOST`/`PGPORT`/… and `REDIS_HOST`/`REDIS_PORT` | Injected environment |
| 13 | Redeploys and rollbacks | one `boot_logs` row per container start | Deploy history |
| 14 | Health / readiness split | `/health` vs `/ready` | footer |

Checks are `PASS`, `FAIL`, or `SKIP`. **`SKIP` means "not configured", not
"broken"** — an unbound Spaces bucket is a skip, a bound bucket that rejects
requests is a failure. Only `FAIL` turns the verdict red.

## Endpoints

| Route | Purpose |
|---|---|
| `GET /` | dashboard, auto-refreshes every 15s |
| `GET /health` | liveness — always 200 while the process is up |
| `GET /ready` | readiness — 503 unless database, migrations and cache all pass |
| `GET /api/status` | full JSON report; assert against this in CI |
| `GET /api/metrics` | Prometheus-style gauges |
| `POST /api/db/notes` | insert a row through the bound database |
| `POST /api/cache/incr` | increment the counter through the bound cache |
| `POST /api/storage/put` | write an object to the bound Spaces bucket |

## Deploying through Liftoff

1. Create a project pointing at this repository.
2. Add a **Postgres** resource and a **Redis** resource on the canvas. Connecting
   them to the service is what produces the bindings — a resource with no edge
   injects nothing.
3. On the web service set:
   - health check path → `/health`
   - pre-deploy command → `npx prisma migrate deploy`
   - HTTP port → `3000`
4. Deploy. The dashboard reports the rest.

### Optional, to light up the remaining checks

- **Worker** — add a second service from the same repo with run command
  `npm run worker`, no HTTP port, and `TESTBENCH_ROLE=worker`.
- **Spaces** — add a Spaces bucket and connect it. Liftoff injects the bucket
  identity but never the access keys (those are account-level), so also set
  `SPACES_ACCESS_KEY` and `SPACES_SECRET_KEY` as variables.
- **Vault probes** — set `TESTBENCH_ENV_VAR` (environment scope),
  `TESTBENCH_SERVICE_VAR` (service scope) and `TESTBENCH_SECRET_VAR` (secret).
- **Build scope** — set `TESTBENCH_BUILD_VAR` with BUILD scope.
- **Nixpacks** — switch the service build strategy to Nixpacks to exercise the
  non-containerized path. `npm start` is the entry point.

## Reading the result

```bash
curl -s https://<app>/api/status | jq '{verdict, summary}'
curl -s https://<app>/api/status | jq '.checks[] | select(.status=="fail")'
```

`verdict` is `PASS` only when zero checks failed. Every failing check carries a
`detail` explaining what was observed and, where the cause is known, a `remedy`
naming the specific thing to change in Liftoff.

## Local development

```bash
npm install
export DATABASE_URL=postgresql://localhost:5432/testbench
export REDIS_URL=redis://localhost:6379
npx prisma migrate deploy
npm start
```

Running with nothing set is also useful — every check reports `SKIP`/`FAIL` with
a remedy, which is exactly what a broken deploy looks like.
