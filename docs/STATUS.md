# STATUS - Link & Heal

Last updated: 2026-12-01

Single source of truth for progress. Agents update this file in the same PR as their work.
Every claim needs evidence (run id, commit, or raw output). Without evidence, mark it UNPROVEN.

## Now
Lab Step 0 (thin slice): Cards A, B, C are merged to main and the L-00 file list in the lab app map is fixed. Next: Card D.

## Done (merged to main)
- PR #17: lab spec, app map, agent rules (e5122e8)
- PR #18: Card A - runner, CI workflow, control test (a2cde57)
- PR #19: Card B - BASE-02, BASE-04, BASE-08 with controls (c6f52e0)
- PR #20: Card C - mutants MUT-01, MUT-02 (5a05aae)

## Verified (with evidence)
- Lab workflow run on main commit 5a05aae: Actions run 46576815877 (workflow_dispatch), conclusion success. Log shows MUT-01: KILLED (BASE-02 D cannot read C priv entry) and MUT-02: KILLED (BASE-08 D cannot forge a share on C priv).
- PR #20 Lab run 46505228277: success. TAP: 17 + 44 = 61 ok, 0 not ok.
- share_entry is defined only in supabase/migrations/20261015100100_phase0_rls.sql.
- MUT-02 mutated share_entry differs from the original only by the removed owner check (and its comment).
- Migration hash: migrationHash() in scripts/lab.mjs (lines 83-91) and in scripts/lab-roadmap.mjs (lines 42-48) use the same algorithm (sha256 over each file name then content in supabase/migrations, names sorted, README.md included). One difference: lab-roadmap.mjs uses a relative path, so it must run from the repo root (true in CI).
- Local run of node scripts/lab-roadmap.mjs on main plus the L-00 files fix (no CI evidence present): L-00 computes as "built" (4/4 files exist, tests "not run"), claimed 2/16, verified by CI 0/16, blocked 4.

## Not verified
- Contents of the lab-evidence artifact for the run on main (SUMMARY.md, mutations.json, TAP files) were not opened.
- lab.yml triggers only on pull_request to main and workflow_dispatch. There is no automatic Lab run on push to main.
- scripts/lab.mjs does not call scripts/lab-roadmap.mjs (rg found no match), although the header comment of lab-roadmap.mjs says it runs at the end of npm run lab. docs/lab/ROADMAP.lab.json, docs/lab/lab-roadmap.csv and docs/lab/milestones/M-A-thin-slice.md do not exist on main.
- Contents of the lab-evidence artifact of run 46576815877 were not opened (download failed twice).
- Branch protection settings are not readable (API 403). No CODEOWNERS file. AGENTS.md rule 4 is the only protection of docs/lab/app-map.lab.json.

## Card D candidates (scripts/mutate.mjs)
- MUT-01 counts as KILLED if only one of BASE-02 / BASE-04 flips (should require both).
- Reported "flipped" name shows only the first flipped assertion.
- Restore is checked by re-running the 44 assertions, not by comparing against the before-snapshot.
- Restore is tied to id === 'MUT-01' and restores only the "using" part of entries_select_own.
- The number 44 is hardcoded in mutate.mjs.
- MASKED class not implemented; DIRTY class exists in code but not in the spec.
- No check that the control assertion (CTL-02) stays ok under a mutant.
- Consider a push-to-main trigger for lab.yml.
- Wire scripts/lab-roadmap.mjs at the end of lab.mjs and decide where its outputs live (they are written inside the CI runner, not committed; evidence/ is gitignored).

## Side items
- 08_audit_events.test.sql: plan(45) but 42 ran, shown ok.
- BASE-04: therapist reads 0 today, differs from the golden table.
- Check the rejection reason of BASE-08 "D forges share on C priv".

## Next
1. Card D: wire scripts/lab-roadmap.mjs at the end of lab.mjs and fix the mutate.mjs items above.
2. After Card D: run the Lab in CI (workflow_dispatch on main) and check how L-00 computes with real evidence.

## How to continue (for any agent or ChatGPT)
- Local machine has no psql: npm run lab stops with INFRA_DOWN. Run the Lab through GitHub Actions (Lab workflow: PR or manual run).
- main is protected: changes only through a pull request. Required check: pgtap.
- Read this file first. Do not trust summaries over raw logs.
