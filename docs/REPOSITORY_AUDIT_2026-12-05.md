# Repository-wide engineering audit — 2026-12-05

**Repository:** https://github.com/thakareatharv49-svg/AI-OpenSource-Engineer-
**Audited branch:** `main`
**Audited commit:** `179c5dd185d9314e6ea274701358f75bf9529844`
**Default branch:** `main`
**Purpose:** reconcile repository contents, implementation, documentation, CI/security evidence, and the next engineering workstream.

## Executive result

The repository is a substantial local-first AI open-source contribution prototype. It is not yet a production-ready, live-verified multi-user contribution service. The current main commit has passing CI and CodeQL, and Parts 1–3 have merged implementation evidence. The next engineering work must prioritize correctness of fork/branch/commit operations and close the security and documentation gaps listed below.

## Verified repository facts

- Repository visibility: public. Default branch: `main`.
- Main HEAD at audit time: `179c5dd185d9314e6ea274701358f75bf9529844`.
- No open pull requests were returned by the repository PR search.
- Main push CI run `42161258964`: success.
- Main push CodeQL run `42161258971`: success.
- Recursive Git tree: 138 entries, not truncated; 62 files under the frontend/backend source and test areas.
- Branch inventory: 158 branches across two pages; only `main` is protected in the returned branch metadata. The remaining branches include historical milestone, feature, Dependabot, and documentation branches. Do not delete them blindly: classify merged, unmerged, and still-useful work first.
- The repository has one current context snapshot (`docs/PROJECT_CONTEXT.md`) but also several older context snapshots and a 113 KB root status/roadmap document whose last-updated date is 2026-10-15.

## Current capability assessment

### Implemented in main; automated evidence exists

- GitHub OAuth callback/session lifecycle and server-side token storage.
- Per-GitHub-login contribution lifecycle isolation and exact-proposal human approval binding.
- Issue search with validated filters, pagination, eligibility heuristics, and exclusion counts.
- Repository source selection with guidance-file prioritization and fail-closed behavior when source context is absent.
- AI planning/proposal/review routes and deterministic proposal safety checks.
- Fork-only write restrictions, atomic multi-file Git Data API commit construction, and non-force branch-ref updates.
- Explicit PR creation with upstream/fork/author response checks and a post-create upstream-owner reviewer request attempt.
- Owner-scoped contribution history API and a My Contributions page.
- Opt-in Docker sandbox runner with bounded files, output, time, CPU, memory, process count, read-only root, no network, and cleanup.

These are code-presence and automated-test observations. They do not prove that a real GitHub OAuth app, two real accounts, Redis, fork operations, reviewer notifications, or a real repository sandbox workflow have been exercised successfully.

### Deployment boundary

- The backend deliberately rejects non-loopback binding. Keep it loopback-only.
- The lifecycle store uses a local JSON file unless shared Redis is configured; local file storage is single-process and not a multi-instance production store.
- Production deployment, Redis operations, browser OAuth, and two-account acceptance remain open release gates.
- Sandbox execution is disabled by default and is not a hardened multi-tenant execution service.

## Dependency audit refresh during this revision

The first PR #175 CI run exposed advisories that had been published after the last main-branch green run:
- Frontend: `cross-spawn` 7.0.6 (critical/high Windows argument and command injection advisories) and `minimatch` 11.0.4 (high/moderate denial-of-service advisories).
- Backend: `ws` 8.21.2 (high memory-exhaustion denial-of-service advisory).

The repository's existing lockfile-refresh workflow was safely run on a refreshed security-remediation branch. It completed successfully with `npm audit fix --package-lock-only` followed by `npm audit` in both workspaces. The audited lockfile versions are now:
- Frontend `cross-spawn@7.1.2`
- Frontend `minimatch@11.0.10`
- Backend `ws@8.23.1`

Workflow run: `47532300682` (success). These regenerated lockfiles have been copied into PR #175 and must pass the full CI audit again on the updated PR head. This remediation uses semver-compatible lockfile updates; it does not suppress audit findings or force a major-version upgrade.

## Findings requiring engineering work

### P0 — Main branch protection does not enforce CI or review

The active `Protect main` ruleset (ID `26421027`) blocks deletion and non-fast-forward updates, but has `required_approving_review_count: 0` and an empty `required_status_checks` list. CI and CodeQL are green on the audited main commit, but GitHub does not require them for a merge. Configure required CI and CodeQL checks and an intentional approval policy through repository administration, then re-read the ruleset to verify it.

### P1 — Sandbox cancellation is not bound to the initiating account

`server/src/routes/sandbox.ts` stores one process-global `activeRun` containing a run ID and AbortController. The cancel route checks that the caller is signed in and knows the run ID, but the active run does not record/verify the initiating GitHub login. A different authenticated user who obtains the run ID could cancel that run. Bind each run to its initiating account and test cross-account cancellation denial before enabling sandbox execution for multiple users.

### P1 — Branch creation does not prove the branch base is the upstream base

`POST /api/github/branch` verifies that the target repository is an authenticated user's fork and identifies its parent. However, it resolves `baseBranch` from the fork repository itself. It does not resolve the requested base branch from the canonical upstream or verify that the fork ref is at the intended upstream commit. A stale fork can therefore create a contribution branch from stale code. Resolve and validate the upstream branch SHA, then create/reuse the fork branch only when its base is exactly the approved upstream SHA. Add tests for stale forks, wrong upstream, and existing branch conflicts.

### P1 — PR creation needs duplicate/retry protection

`POST /api/github/pull-request` validates the authenticated contributor, canonical upstream, fork parent, approved proposal marker, and GitHub's returned PR identity. It then posts a new PR without a preflight duplicate check. A retry after a lost response can attempt a duplicate PR. Add a bounded lookup for an existing PR with the exact upstream/head/base tuple and reconcile it before another create attempt.

### P2 — Commit attribution is not read back before success

The proposal commit path verifies the returned commit SHA and advances the branch non-force, but does not read back and assert the commit's author/committer identity against the authenticated GitHub account before returning success. Add an explicit attribution verification step and mocked integration coverage.

### P2 — Legacy server prototype remains in the repository

`src/index.tscode` is a single-file, older Express prototype with permissive CORS and a fixed port. The actual backend entrypoint is `server/src/index.ts`, and the legacy file is not part of the configured client/server build. It is removed in the repository revision PR to prevent accidental use and reduce ambiguity.

### P2 — Documentation has conflicting current-state handoffs

- `docs/PROJECT_CONTEXT.md` is the authoritative current handoff.
- `docs/IMPLEMENTATION_ROADMAP.md` is the active execution plan.
- `docs/PRODUCT_REQUIREMENTS.md` remains the product requirements baseline.
- `docs/AI-OPEN-SOURCE-ENGINEER-CONTEXT.md`, `docs/AI_OPEN_SOURCE_ENGINEER_CONTEXT.md`, and `docs/AI_WORK_SESSION_CONTEXT.md` contain October 14–15 snapshots and must be labelled historical.
- `PROJECT_STATUS_AND_ROADMAP.md` is a large October 15 historical milestone log and must no longer be treated as current status.
- `docs/PROJECT_COMPLETION_AUDIT_2026-11-03.md` is a dated November 3 audit and is superseded by this report for current findings.

### P2 — Historical branch inventory needs controlled cleanup

There are 158 branches in the first two pages of the branch listing, with many old milestone and duplicate experiment names. The audit does not delete branches: each candidate must first be compared with main and checked against its associated PR so unmerged user work is not lost.

## Part status after repository review

| Part | Status | Evidence / remaining boundary |
|---|---|---|
| Part 1 — Engineering foundation | Substantially complete | Dependency/CI foundation merged; main ruleset still has no required checks or reviews. |
| Part 2 — Authentication and account isolation | Automated implementation complete | OAuth/session and isolation tests merged; real OAuth, two real accounts, and production Redis remain unverified. |
| Part 3 — Issue and repository intelligence | Automated implementation complete | PR #164 merged; live GitHub search and representative large/private repository integration remain acceptance work. |
| Part 4 — Fork, branch, and commit correctness | Not complete | Fork ownership and atomic commit foundations exist; upstream base selection and commit attribution readback need work and tests. |
| Part 5 — Upstream PR targeting | Partially implemented | Upstream/fork/author checks and reviewer request exist; duplicate-PR retry reconciliation remains. |
| Parts 6–10 | Mixed / not fully accepted | Reviewer request, dashboard, reconciliation, production and live release acceptance must be tested against real provider behavior. |

## Required next sequence

1. Bind sandbox runs and cancellation to the initiating GitHub account; keep the sandbox disabled by default.
2. Correct Part 4 branch-base selection to use the canonical upstream base SHA; add route-level tests for fork owner, parent, stale fork, branch reuse/conflict, and failure handling.
3. Verify commit attribution and exact proposal/branch relationship after commit.
4. Add Part 5 duplicate-PR detection and safe retry reconciliation.
5. Exercise real OAuth and two-account isolation, then shared Redis restart/TTL/outage behavior in a disposable environment.
6. Validate the contribution dashboard and GitHub status reconciliation against real PR state/reviews/checks.
7. Have the repository administrator enforce CI/CodeQL and the intended approval policy in the main ruleset.
8. Classify stale branches against merged/unmerged PRs before any deletion.

## Evidence discipline

Every completion report must include exact commit/PR head SHA, CI and CodeQL run IDs, tests actually executed, merge SHA, verified behavior, and remaining integration limits. Never equate source-code presence or mocked tests with successful live GitHub behavior.
