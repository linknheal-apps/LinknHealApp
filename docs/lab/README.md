# Link & Heal Adversarial Lab

The Adversarial Lab is a safety check for Link & Heal's database privacy rules. It uses fake ("synthetic") accounts and journal entries in `supabase/tests/lab/` to prove that users can only read entries shared with them, and then deliberately weakens database rules to verify that the tests actually catch leaks.

The implemented mutants are `MUT-01`, `MUT-02`, and `MUT-03`; a green lab does not mean every policy is covered.

## The One Command

Run the lab against a local database with:

```sh
npm run lab
```

(`npm run lab` runs `node scripts/lab.mjs`.)

- **Local database only:** `lab.mjs` connects to `LAB_DB_URL` (by default `postgresql://postgres:postgres@127.0.0.1:54322/postgres`) and refuses to run against any non-local host (`REFUSED: non-local database`).
- **If `psql` or the local database is not running:** the command stops with `INFRA_DOWN`. On machines without a local database, run the Lab workflow in GitHub Actions.

## What the Verdicts Mean

- **PASS:** Every expected lab test ID (defined inside `scripts/lab.mjs`, which may grow as lab files are added) ran with valid output and all assertions passed. On `PASS`, `lab.mjs` also runs `mutate.mjs`.
- **FAIL:** The pre-run checks failed, SQL lint failed, or at least one test assertion failed.
- **INCOMPLETE:** No assertion failed, but the run cannot be trusted (for example, malformed test output, a mismatched test count, a missing test ID, a `psql` error, or a missing expected ID).

## Where Evidence Lives

Each run creates a timestamped folder under `evidence/<timestamp>-<gitSha>/` containing `SUMMARY.md`, `results.json`, `versions.txt`, `git-status.txt`, and raw `tap/*.tap` logs.

- On **PASS** or **FAIL**, `lab.mjs` copies that run to `evidence/latest/` (an **INCOMPLETE** or **INFRA_DOWN** run never replaces `evidence/latest/`).
- When `mutate.mjs` runs, it writes `evidence/latest/mutations.json` and before/after snapshots in `evidence/latest/mutant-snapshots/`.

## Scripts in `scripts/`

- `scripts/lab.mjs` - The main lab runner (`npm run lab`). Runs `control-gate.mjs`, checks the local database, checks the lab SQL files, executes the SQL tests in `supabase/tests/lab/`, writes the evidence folder and verdict, runs `mutate.mjs` when `PASS`, and runs `lab-roadmap.mjs` at the end.
- `scripts/mutate.mjs` - Mutation tester (local DB only). Runs baselines, applies temporary weak database mutants from `scripts/lab-mutants/` (`MUT-01`, `MUT-02`, and `MUT-03`), checks that the expected security tests fail (`KILLED`) while positive controls stay green, restores the original policy and function, confirms the restored database is green (otherwise marks `DIRTY`), and saves `evidence/latest/mutations.json`.
- `scripts/lib/tap.mjs` - Shared fail-closed TAP parser for lab and mutation output.
- `scripts/lib/db-url.mjs` - Shared local-only database URL interlock.
- `scripts/scan-evidence.mjs` - Scans evidence files for tokens and credential values; the lab uses it for `SUR-17` and quarantines hits under `evidence/latest/`.
- `scripts/order-independence.mjs` - Implements the `SUR-16` order-independence check.
- `scripts/control-gate.mjs` - Checks consistency between `seed/manifest.json`, `supabase/tests/lab/cast.inc`, and `supabase/tests/lab/*.sql` (synthetic `@lab.invalid` emails, valid UUIDs, active links, matching UUIDs and `SENTINEL::` markers, and `\ir` instead of plain `\i`).
- `scripts/lint-tests.mjs` - Static checker for `.sql` test files under `supabase/tests/` (or a chosen directory). Flags fake/vacuous test calls (`pass(`, `ok(true`, `skip(`, `todo(`), missing or empty `plan(N)`, assertions inside rolled-back `savepoint` blocks, and `plan(N)` counts that do not match top-level `select` assertion calls. The `plan(N)` count is conservative and counts only line-start top-level `select`s, so a file that asserts through `"from unnest(...)"` can be reported as a mismatch; it runs as `npm run lint:tests` in the required `db-tests.yml` workflow, not in the Lab workflow.
- `scripts/scan-bundle.mjs` - Standalone scanner for all files in a folder for forbidden strings or secrets (`SUPABASE_SERVICE_ROLE_KEY`, `service_role`, `SENTINEL::`, and JWTs whose payload has `"role": "service_role"`); no workflow, package script, `lab.mjs` or `mutate.mjs` references it.
- `scripts/lab-roadmap.mjs` - Reads `docs/lab/app-map.lab.json`, `evidence/latest/results.json`, and `evidence/latest/mutations.json` to compute feature status (`planned`, `in_progress`, `blocked`, `built`, or `verified`) and writes `docs/lab/ROADMAP.lab.json` and `docs/lab/lab-roadmap.csv`. With `--milestone <name>`, it also saves a snapshot in `docs/lab/snapshots/` and a review proposal in `docs/lab/milestones/<name>.md`.

## Rules for AI Agents

Per `AGENTS.md`:

- Agents **must not edit** test files (`tests/**`, `supabase/tests/**`), seed files (`seed/**`), or the app map (`docs/lab/app-map.lab.json`) unless a task card explicitly instructs it.
- Agents **must not write** status labels like `verified` or `done` into any roadmap or map file - statuses are computed only by `scripts/lab-roadmap.mjs` from real evidence.
