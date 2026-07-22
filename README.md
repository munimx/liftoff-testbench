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
| 15 | Bound values are usable, not just present | parse each injected URL | Binding integrity |
| 16 | A config change actually reached the app | assert `TESTBENCH_EXPECT_ENV` names | Expected variables |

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
- **Config-change assertions** — set `TESTBENCH_EXPECT_ENV` to a comma-separated
  list of variable names you have configured. The dashboard then goes red if a
  deploy reports success without actually delivering them, which is the failure
  mode you cannot otherwise see.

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

---

# Manual testing

Everything above is checked by the app itself. What follows cannot be: it needs
a browser, a second pair of eyes, an external account, or a wall-clock wait.
This is the part to work through by hand.

Each item lists what to do and **what a pass looks like**, because several of
these fail by silently doing nothing — which reads as success unless you know
what to look for.

## Before you start

- A DigitalOcean account with billing enabled. Provisioning real Postgres and
  Valkey clusters costs money; destroy environments you are finished with.
- The registry tier matters. The **starter** tier includes **one** repository,
  and each environment consumes one (multi-service environments consume one per
  service). A second environment on starter fails partway through a build with
  `denied: registry contains 1 repositories, limit is 1`.

## 1. Onboarding and authentication

| # | Step | Pass looks like |
|---|---|---|
| 1.1 | Sign in with GitHub from a logged-out browser | Redirected back signed in; the URL bar shows your domain, **not** a cloud provider's default hostname |
| 1.2 | Connect DigitalOcean via OAuth | Consent screen appears, redirect returns to Liftoff, the account shows as validated |
| 1.3 | Connect DigitalOcean via personal access token instead | Same end state through the fallback path |
| 1.4 | Reload the dashboard, then hard-refresh | Still signed in — no bounce to `/login` |
| 1.5 | Leave a tab idle past the access-token lifetime, then click something | Session refreshes silently; you are not logged out |
| 1.6 | Sign in in two tabs at once | Neither tab logs the other out |

**1.5 and 1.6 matter.** Concurrent token refresh has previously logged users
out at random, and it only reproduces with real timing in a real browser.

## 2. The canvas

| # | Step | Pass looks like |
|---|---|---|
| 2.1 | Add a Postgres resource to an environment with exactly one service | An edge to that service appears automatically — you should not have to draw it |
| 2.2 | Add a second resource | Also auto-connected |
| 2.3 | Add a resource to an environment with **two** services | No auto-edge; ambiguous, so it waits for you |
| 2.4 | Draw an edge by hand between two services | A service link is created; the target service shows an injected internal URL |
| 2.5 | Delete an edge and redeploy | The corresponding variable disappears from the container |
| 2.6 | Drag nodes around, reload | Positions persist |

A resource with **no edge** provisions and bills but injects nothing. That is
the single most common way to end up with a database the app cannot see.

## 3. Deploy paths

| # | Step | Pass looks like |
|---|---|---|
| 3.1 | Push a commit to the connected branch | A deploy starts by itself |
| 3.2 | Use **Deploy now** in the UI | A build is dispatched from the latest commit |
| 3.3 | **Change config, then deploy.** Set `preDeployCommand`, a health path, or add a variable, then deploy | The change is actually live afterwards — see below |
| 3.4 | Deploy with no changes at all | Succeeds and is noticeably quicker (image patch, no Pulumi run) |
| 3.5 | Deploy two environments of the same project concurrently | Both finish; neither wedges the other |

**3.3 is the important one.** Set `TESTBENCH_EXPECT_ENV` to the variable you
just added. If the deploy reports success but the dashboard shows *Expected
variables — missing*, the deploy silently ignored your config change. Confirm
the live spec too:

```bash
doctl apps spec get <app-id> | grep -A5 'jobs:'   # migration job present?
doctl apps spec get <app-id> | grep http_path      # health path applied?
```

## 4. Migrations

| # | Step | Pass looks like |
|---|---|---|
| 4.1 | Set `preDeployCommand` to `npx prisma migrate deploy` and deploy | Dashboard shows *Migrations — 1 applied* |
| 4.2 | Add a migration to this repo, push | The new migration appears in the applied list |
| 4.3 | Break a migration on purpose (invalid SQL), deploy | The deploy **fails** — it must not report success with an unmigrated database |

For 4.3, note how much you can learn from the UI alone. DigitalOcean refuses to
serve logs for a failed pre-deploy job once the deployment reaches
`final_cleanup`, so an unhelpful failure here is a known weak spot worth
recording rather than a mystery to solve.

## 5. Multi-service and workers

| # | Step | Pass looks like |
|---|---|---|
| 5.1 | Add a second service from this repo, run command `npm run worker`, no HTTP port, `TESTBENCH_ROLE=worker` | Dashboard *Worker service* goes green with a recent heartbeat |
| 5.2 | Check the deploy history table | Rows from **both** `web` and `worker` |
| 5.3 | Stop the worker (scale to zero or delete), wait 3 minutes | *Worker service* goes red — staleness is detected, not ignored |
| 5.4 | Add a cron job component | It runs on schedule |

## 6. Storage (Spaces)

| # | Step | Pass looks like |
|---|---|---|
| 6.1 | Add a Spaces bucket and connect it | *Spaces binding* moves from skip to a credentials warning |
| 6.2 | Create Spaces access keys in the DigitalOcean console and set them as variables | *Spaces binding* goes green |
| 6.3 | Press **Upload object to Spaces** on the dashboard | Object count increases; the object is visible in the DO console |

Liftoff injects bucket **identity** only. Access keys are account-level and must
be created by hand — a bucket that is bound but has no keys is a `SKIP`, not a
failure.

## 7. Rollback and history

| # | Step | Pass looks like |
|---|---|---|
| 7.1 | Deploy twice with a visible change between them | Two boot rows with different commits |
| 7.2 | Roll back to the previous deployment | The app serves the earlier commit; footer commit SHA changes back |
| 7.3 | Roll back an environment that runs migrations | You are warned — code rolls back, applied migrations do not |

## 8. Preview environments

| # | Step | Pass looks like |
|---|---|---|
| 8.1 | Open a pull request against the connected branch | A preview environment is created |
| 8.2 | Open the preview's dashboard | Its own database and cache, not production's |
| 8.3 | Check *Vault variables* in the preview | Variables were cloned into it |
| 8.4 | Close the PR | The preview environment and its resources are destroyed |

## 9. Custom domains

| # | Step | Pass looks like |
|---|---|---|
| 9.1 | Add a custom domain | Liftoff shows the DNS records to create |
| 9.2 | Create the records at your registrar, wait for propagation | Domain verifies |
| 9.3 | Visit over HTTPS | Valid certificate, no warning |

Requires access to a real domain's DNS and a propagation wait — nothing about
this can be automated end to end.

## 10. Teardown — check this properly

| # | Step | Pass looks like |
|---|---|---|
| 10.1 | Destroy an environment (type the environment name to confirm) | Job queued, status visible |
| 10.2 | Wait for it to finish, then check the DigitalOcean console | App gone, both database clusters gone |
| 10.3 | Check **Container Registry → Repositories** | The environment's repository is gone |
| 10.4 | Check **Projects** in the DO console | No empty Liftoff project left behind |
| 10.5 | Create a new environment immediately afterwards | Deploys without hitting a repository-limit error |

**Verify 10.2–10.4 in the DigitalOcean console, not in Liftoff.** A teardown
that reports success while resources keep billing is the expensive failure mode,
and it is invisible from inside Liftoff. `doctl databases list`, `doctl apps
list` and `doctl registry repository list-v2` answer this in seconds.

## 11. Failure handling

| # | Step | Pass looks like |
|---|---|---|
| 11.1 | Push a commit that fails to build | Deploy marked failed with the build log attached |
| 11.2 | Point a service at a port nothing listens on | Fails with a health-check explanation, not a silent hang |
| 11.3 | Deploy an app with no `DATABASE_URL` bound | Testbench stays up and shows red checks — it must not crash-loop |
| 11.4 | Cancel a deploy mid-build | Stops promptly and reports cancelled |
| 11.5 | Restart or redeploy the Liftoff control plane **while a customer deploy is provisioning** | The interrupted deploy recovers on retry rather than stranding resources |

**11.5 is deliberately nasty and worth doing at least once.** It is how an
interrupted provision left orphaned, billed database clusters behind with a
stack that could never converge. The recovery path exists; this is the way to
confirm it still works.

## 12. Cost check

After a full pass, confirm the DigitalOcean billing page shows only what you
expect to still be running. Managed databases are the expensive item and the
easiest to leave behind.
