# STATUS - Link & Heal

Last updated: 2026-12-04

Single source of truth for progress. Agents update this file in the same PR as their work.
Every claim needs evidence (run id, commit, or raw output). Without evidence, mark it UNPROVEN.

## Now
Card D is merged to main (PR #23, 0d5aed9). Card E-FIX is on PR #25; all required CI checks passed for commit 1095d83.

## Lab cast
- `npm run lab` and `supabase test db` both run the SQL files under `supabase/tests/lab/`.
- The single shared cast SQL copy is `supabase/tests/lab/cast.inc`; the manifest remains `seed/manifest.json`.

## Done (merged to main)
- PR #17: lab spec, app map, agent rules (e5122e8)
- PR #18: Card A - runner, CI workflow, control test (a2cde57)
- PR #19: Card B - BASE-02, BASE-04, BASE-08 with controls (c6f52e0)
- PR #20: Card C - mutants MUT-01, MUT-02 (5a05aae)
- PR #23: Card D - mutant verdicts, derived baseline, roadmap in lab and CI (0d5aed9)

## Verified (with evidence)
- PR #23 Lab run (log read by the owner and pasted): PASS; MUT-01 KILLED (8 assertions flipped: BASE-02 and BASE-04); MUT-02 KILLED (2 assertions flipped: BASE-08); roadmap line "claimed 2/16, verified by CI 1/16, blocked 4, Evidence fresh: true".
- ROADMAP.lab.json from the PR #23 artifact: L-00 computes as verified.
- Lab run #9 on main, trigger push, commit 0d5aed9: https://github.com/linknheal-apps/LinknHealApp/actions/runs/46813459637 . Status Success, 1m 39s, Verdict PASS (summary page seen as screenshot: BASE-02 4, BASE-04 4, BASE-08 8, CTL-01 17, CTL-02 28 assertions). The MUT lines of this run were not seen; MUT results rely on the PR #23 log.
- lab.yml now also triggers on push to main. scripts/lab.mjs now runs scripts/lab-roadmap.mjs at the end.
- Mutant logic unit tests: node --test scripts/mutate-logic.test.mjs, 14 passed (the CI step ran green; the count was not seen in the CI log).
- PR #20 Lab run 46505228277: success. TAP: 17 + 44 = 61 ok, 0 not ok.
- PR #25 Card E-FIX, commit 1095d83: Lab run #15 (47270560300) PASS; CTL-01 17, CTL-02 28, CTL-03 18; MUT-01 KILLED (8 assertions), MUT-02 KILLED (2 assertions). DB privacy run #137 (47270560301) and Evidence checks run #25 (47270560213) both PASS; each reported `Files=15, Tests=255` and `Result: PASS`.
- share_entry is defined only in supabase/migrations/20261015100100_phase0_rls.sql.
- MUT-02 mutated share_entry differs from the original only by the removed owner check (and its comment).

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
- 08_audit_events.test.sql: plan(45) but 42 ran, shown ok.
- BASE-04: therapist reads 0 today, differs from the golden table.
- Check the rejection reason of BASE-08 "D forges share on C priv".

## Next
1. Decide the spec updates (DIRTY, MASKED, BASELINE).
2. Review the remaining side items and unverified checks.

## How to continue (for any agent or ChatGPT)
- Local machine has no psql: npm run lab stops with INFRA_DOWN. Run the Lab through GitHub Actions (Lab workflow: PR or manual run).
- main is protected: changes only through a pull request. Required check: pgtap.
- Read this file first. Do not trust summaries over raw logs.
