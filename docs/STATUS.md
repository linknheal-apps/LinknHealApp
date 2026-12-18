# STATUS - Link & Heal

Last updated: 2026-12-18

Single source of truth for progress. Agents update this file in the same PR as their work.
Every claim needs evidence (run id, commit, or raw output). Without evidence, mark it UNPROVEN.

## Now
Cards A to S are merged to main; main is at 3c88938 (PR #42).

## Lab cast
- `npm run lab` and `supabase test db` both run the SQL files under `supabase/tests/lab/`.
- The single shared cast SQL copy is `supabase/tests/lab/cast.inc`; the manifest remains `seed/manifest.json`.

## Done (merged to main)
- PR #17: lab spec, app map, agent rules (e5122e8)
- PR #18: Card A - runner, CI workflow, control test (a2cde57)
- PR #19: Card B - BASE-02, BASE-04, BASE-08 with controls (c6f52e0)
- PR #20: Card C - mutants MUT-01, MUT-02 (5a05aae)
- PR #23: Card D - mutant verdicts, derived baseline, roadmap in lab and CI (0d5aed9)
- PR #25: Card E - seed in cast.inc, manifest, control gate (32e1dc6)
- PR #27: lint-tests and scan-bundle (fdeb3c0)
- PR #28: Card F - BASE matrix (d69de2a)
- PR #29: lint rules and docs/lab/README.md (36cc402)
- PR #30: Card G - 08_audit_events assertion count (4624987)
- PR #31: Card H - lint-tests runs in the required db-tests.yml (75ae6c4)
- PR #32 Card I: docs sync after Cards F-H (5a9b777)
- PR #33 Card J: MUT-03 share_entry without link check (2e07fa9)
- PR #34 Card K: SUR-17 evidence token scan (3bbfb0d)
- PR #35 Card L: SUR-16 order independence check (5176f19)
- PR #36 Card M: shared local-only DB URL interlock (98e74ef)
- PR #37 Card N: final SUR-17 scan with quarantine on evidence/latest (04b6341)
- PR #38 Card O: shared fail-closed TAP parser (ab2ae62)
- PR #39 Card P: docs sync after Cards I-O (a0b325f)
- PR #40 Card Q: redaction of secrets in evidence, INFRA_DOWN exits 3 (9168af4)
- PR #41 Card R: STATUS.md synced for PR #39 and #40 (cfa9293)
- PR #42 Card S: skip the roadmap step when mutate.mjs exits 4 or 5 (3c88938)

## Verified (with evidence)
- PR #23 Lab run (log read by the owner and pasted): PASS; MUT-01 KILLED (8 assertions flipped: BASE-02 and BASE-04); MUT-02 KILLED (2 assertions flipped: BASE-08); roadmap line "claimed 2/16, verified by CI 1/16, blocked 4, Evidence fresh: true".
- ROADMAP.lab.json from the PR #23 artifact: L-00 computes as verified.
- Lab run #9 on main, trigger push, commit 0d5aed9: https://github.com/linknheal-apps/LinknHealApp/actions/runs/46813459637 . Status Success, 1m 39s, Verdict PASS (summary page seen as screenshot: BASE-02 4, BASE-04 4, BASE-08 8, CTL-01 17, CTL-02 28 assertions). The MUT lines of this run were not seen; MUT results rely on the PR #23 log.
- lab.yml now also triggers on push to main. scripts/lab.mjs now runs scripts/lab-roadmap.mjs at the end.
- Mutant logic unit tests: node --test scripts/mutate-logic.test.mjs, 14 passed (the CI step ran green; the count was not seen in the CI log).
- PR #20 Lab run 46505228277: success. TAP: 17 + 44 = 61 ok, 0 not ok.
- PR #25 Card E-FIX, commit 1095d83: Lab run #15 (47270560300) PASS; CTL-01 17, CTL-02 28, CTL-03 18; MUT-01 KILLED (8 assertions), MUT-02 KILLED (2 assertions). DB privacy run #137 (47270560301) and Evidence checks run #25 (47270560213) both PASS; each reported `Files=15, Tests=255` and `Result: PASS`.
- PR #28 final head 0e7722a: DB privacy run 156, Lab run 26, Evidence run 34 all PASS, 363 pgTAP tests, MUT-01 and MUT-02 KILLED (reported by the owner; not re-checked by Codex).
- PR #31 had all 5 checks green (owner screenshot); the "Lint SQL tests" log line was not read.
- share_entry is defined only in supabase/migrations/20261015100100_phase0_rls.sql.
- MUT-02 mutated share_entry differs from the original only by the removed owner check (and its comment).
- PR #40 Lab run 50230246448 succeeded; SUMMARY.md shows "Redactions: 0 (lab 0, order 0, mutate 0)"; MUT-01, MUT-02, MUT-03 all KILLED (from mutations.json); EXIT=3 measured locally on INFRA_DOWN with no SUR-17 FAIL line. Note: the redaction path when a secret is actually found is proven by safe-text.test.mjs (98/98 tests locally), not by that CI run.
- PR #42 Lab run 50247385005: verdict PASS, MUT-01, MUT-02, MUT-03 KILLED, roadmap generated; script tests 100/100 (reported by the owner; not re-read from the artifact). The skip path (`shouldSkipRoadmap`) is proven by scripts/lab-roadmap-skip.test.mjs only, not by a CI run.

## Not verified
- DIRTY (a mutant that fails to restore) has never been triggered in CI.
- The BASELINE line from mutate.mjs was not seen in the CI log.
- Contents of the lab-evidence artifact (SUMMARY.md, mutations.json, TAP files) were not opened.
- Branch protection settings are not readable (API 403). No CODEOWNERS file. AGENTS.md rule 4 is the only protection of docs/lab/app-map.lab.json.
- docs/lab/app-map.lab.json changed by 4 lines in the PR #23 range; the reason was not reviewed.
- Node.js 20 deprecation warning in the Lab workflow (actions forced to Node 24); not reviewed.

## Open owner decisions
- Spec (docs/adversarial-lab.md): DIRTY exists in code but not in the spec; MASKED is undefined and not implemented; BASELINE behavior was added by Card D.

## Side items
- BASE-04: therapist reads 0 today, differs from the golden table.
- Check the rejection reason of BASE-08 "D forges share on C priv".
- 01_meta.test.sql prints WARN "plan not countable (set-returning assertion)" by design; pg_prove checks it at run time.

## Next
1. Decide the spec updates (DIRTY, MASKED, BASELINE).
2. Review the remaining side items and unverified checks.

## Open items / known gaps
- `safeText` is now applied in lab, order-independence and mutate; application to raw TAP and snapshot writes is UNPROVEN until someone reads the code.
- `mutate.mjs` exits 4 (REFUSED non-local DB) and 5 (DIRTY) now skip the roadmap step (Card S); proven by unit test, not by a CI run.
- BASE-12 waits for the twin helper.
- `docs/adversarial-lab.md` is a design doc that differs from the implementation in places (for example, `app-map.yaml` vs `app-map.lab.json`); handle it in a separate card.

## How to continue (for any agent or ChatGPT)
- Local machine has no psql: npm run lab stops with INFRA_DOWN. Run the Lab through GitHub Actions (Lab workflow: PR or manual run).
- main is protected: changes only through a pull request. Required check: pgtap.
- Read this file first. Do not trust summaries over raw logs.
