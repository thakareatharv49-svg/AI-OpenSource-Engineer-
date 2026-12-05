# AI Open Source Engineer — Implementation Roadmap

**Updated:** 2026-12-05  
**Source of truth:** `docs/PRODUCT_REQUIREMENTS.md`

## Execution order

### Stage 0 — Stabilize the repository
- Inspect main and open dependency PRs (#142–#144).
- Repair dependency vulnerabilities with compatible, non-forced upgrades.
- Resolve TypeScript peer compatibility.
- Regenerate lockfiles using clean installs.
- Run backend/frontend install, audit, typecheck, tests, lint, and build.
- Verify CI and CodeQL on final PR heads.
- Do not suppress advisories or merge while required checks fail.

### Stage 1 — Identity and isolation (M100)
- Audit OAuth callback, session cookie, logout, token storage, and scopes.
- Add middleware-level identity-binding tests.
- Add cross-user tests for lifecycle list/detail/mutations and all contribution resources.
- Verify no maintainer-token fallback.
- Exercise two real GitHub accounts in separate browser profiles.

### Stage 2 — Issue and repository intelligence (Part 3)
- 3.1 Validate issue-search filters, labels, repository scoping, sort/order, bounded pagination, and query input.
- 3.2 Exclude malformed, closed, locked, duplicate-labelled, assigned/claimed, stale, and pull-request search results with explicit exclusion counts.
- 3.3 Use the signed-in GitHub token when available and return rate-limit information without silently hiding provider failures.
- 3.4 Prioritize README, CONTRIBUTING, AGENTS, SECURITY, architecture guidance, dependency manifests, implementation files, and tests in bounded repository context.
- 3.5 Fail closed when selected source files cannot be fetched, the selection is empty, or no implementation source is present.
- 3.6 Validate AI-selected issue IDs and repository-analysis file references against the exact supplied data.
- Record remaining limits honestly: language/framework facets need verified repository metadata support; linked-PR detection is not exhaustive from issue-search payloads alone; repository context is a bounded sample, not a full clone.

### Stage 3 — AI implementation and quality gates
- Verify approved proposal is bound to the exact patch.
- Improve focused multi-file patch generation.
- Run honest lint/typecheck/test/build/security checks.
- Add bounded repair/retry behavior and safe sandbox controls.

### Stage 4 — Fork, branch, and commit correctness
- Verify fork owner and upstream parent using GitHub metadata.
- Verify branch is created in the user's fork from the intended upstream base.
- Verify only approved files are committed.
- Verify commit SHA and attribution.
- Add idempotent retry tests.

### Stage 5 — Upstream PR targeting
- Resolve upstream repository from the source issue and verify canonical identity.
- Verify fork parent relationship and current authenticated fork ownership.
- Create PR with fork branch as head and original repository branch as base.
- Confirm PR author, head repo, head branch, base repo, and base branch from GitHub's returned PR object.
- Detect duplicate PRs before create/retry.
- Keep PR creation as explicit user action.

### Stage 6 — Original owner review request
- Derive owner login from original repository metadata.
- Check eligibility and avoid self-review.
- Request owner reviewer after PR creation.
- Record confirmed success or precise failure.
- Offer eligible maintainer/team alternative only when reliably identified.
- Test API errors, unavailable owner, and partial success (PR exists but reviewer request fails).

### Stage 7 — My Contributions dashboard
- Consume authenticated lifecycle list endpoint.
- Display all records with issue/upstream/fork/branch/commit/PR/reviewer/status/timestamps.
- Add pagination, search, filters, detail view, and event timeline.
- Remove reliance on one localStorage workflow pointer as the history source.
- Enforce server-side per-user scope.

### Stage 8 — GitHub status reconciliation
- Fetch/reconcile actual PR state, reviews, requested reviewers, and checks.
- Handle merged/closed externally.
- Distinguish app workflow state from GitHub state.
- Add safe polling/webhook strategy and rate-limit backoff.

### Stage 9 — Reliability, security, and production
- Verify restart recovery, cancellation, idempotency, concurrency, and partial failure.
- Complete threat model and multi-user isolation audit.
- Add monitoring, backups, deployment automation, and production secrets management.

### Stage 10 — Release acceptance
- Run two-real-account full workflow.
- Verify each PR is upstream-targeted and attributed to the contributor.
- Verify owner review request result.
- Verify dashboards are isolated and reconcile GitHub changes.
- Publish verification report and known limitations.

## Merge policy

- Never merge a PR unless all required CI checks and CodeQL pass on its latest head SHA.
- Recheck head SHA immediately before merge.
- Do not bypass required checks or hide dependency/security findings.
- If a check fails, inspect logs, fix the cause, and rerun.
- Keep feature work behind a green baseline when practical.

## Current known baseline (2026-11-03)

- Repository default branch: `main`.
- Main dependency state needs audit.
- Open Dependabot PRs #142, #143, and #144 require compatibility/CI review; do not assume their updates are safe.
- PR #145 contains the prior completion audit/dashboard requirement documentation and must be checked against its latest head/checks before merge.
- Existing OAuth, per-user lifecycle API, fork/branch/commit/PR foundations exist, but live OAuth and two-account behavior remain unverified.
- The frontend does not yet have a verified complete all-contributions history dashboard; a single localStorage workflow pointer is insufficient.
- Original-repository PR target and owner reviewer request must be verified in code and end-to-end tests.

## Evidence discipline

Every milestone report must state:
- code changed;
- tests actually run and results;
- CI/CodeQL run IDs and exact head SHA;
- verified behavior;
- untested integrations/limitations;
- PR URL and merge SHA, if merged.

Do not mark live GitHub OAuth, real-account isolation, external PR reviewer notification, or contribution graph visibility as verified based solely on mocked/synthetic tests.


## Current status reconciliation — 2026-11-06

### Part 1 — engineering foundation

**Status: substantially complete; administrative merge-gate hardening remains blocked.** The architecture/CI audit and compatible dependency cleanup are complete. PRs #154 and #155 record the audit and ruleset inspection. PR #157 safely consolidated the substantive requirements/roadmap/audit material from stale PRs #145 and #146. The incompatible TypeScript 7 PR #151 was not merged; compatible TypeScript 6 tooling was merged through #156.

The active `Protect main` ruleset currently prevents deletion and non-fast-forward updates, but requires zero approving reviews and has no required status checks. This leaves CI and CodeQL green checks as a disciplined workflow practice, not an enforced ruleset gate. The available GitHub connection is read-only for ruleset administration; a repository administrator must configure required CI/CodeQL checks and the intended approval policy.

Live OAuth/browser verification, two-real-account acceptance, production Redis, and production deployment validation remain separate release gates. They are not grounds to falsely mark mocked automated tests as live-passed.

### Part 2 — GitHub authentication and account isolation

**Status: automated implementation/test scope complete and merged.** PR #162 merged as `7a9be63238d9eb71f618dfe9c98b2139aa29d2f1`. CI run `42152104926` and CodeQL run `42152104966` passed on its final PR head; post-merge CI `42153366880` and CodeQL `42153366890` passed on the merge commit. Real OAuth/browser and production Redis acceptance remain outstanding.


## Part 3 completion — 2026-11-06

**Status: automated implementation and test scope complete and merged.**

- PR #164: https://github.com/thakareatharv49-svg/AI-OpenSource-Engineer-/pull/164
- Final PR head: `189082590390e5c72a00d8c778b99b9de2134ec2`
- Merge commit: `8c8595f9c4874a2e49d75d525954fa9b9854d5b2`
- CI run `42160691292` passed on the final head: backend typecheck, all 286 backend tests, frontend build, and frontend lint.
- CodeQL run `42160691436` passed on the same final head.

The contribution UI now exposes search terms, repository, labels, sort/order, freshness threshold, matching issue links, exclusion reasons, and pagination. The API validates and bounds these filters, uses OR semantics for label alternatives, returns exclusion counts, and uses the current user's GitHub token when available. Repository analysis prioritizes contribution guidance/manifests and fails closed on missing or documentation-only source context.

**Remaining integration acceptance:** live GitHub issue-search behavior, real public/private repository file retrieval, and large/truncated repository behavior must still be exercised against representative repositories. Language/framework facets are not a dedicated filter yet; linked-PR detection is not exhaustive from search payloads; assignment/claim labels remain heuristics. Do not describe those integrations as verified by unit tests.


## Repository-wide status refresh — 2026-12-05

See [the full repository audit](./REPOSITORY_AUDIT_2026-12-05.md) for exact evidence and findings. The main commit audited was `179c5dd185d9314e6ea274701358f75bf9529844`; push CI `42161258964` and CodeQL `42161258971` both passed on that SHA. There were no open PRs at the audit snapshot.

### Part completion reconciliation

- **Part 1:** substantially complete; the active `Protect main` ruleset still has zero required approvals and no required status checks. Administrative action remains outstanding.
- **Part 2:** automated implementation and test scope complete; live OAuth, two-account browser isolation, and production Redis acceptance remain outstanding.
- **Part 3:** automated issue/repository intelligence implementation and test scope complete and merged in PR #164; live GitHub search and representative large/private repository integration remain outstanding.
- **Part 4:** not complete. Branch creation currently resolves the requested base ref from the fork, not the canonical upstream. Change it to verify the upstream base SHA and create/reuse the fork branch only at that exact commit. Verify commit author/committer attribution before reporting success.
- **Part 5:** partially implemented. Upstream/fork/author identity is checked and owner review is requested after PR creation, but exact duplicate-PR lookup and lost-response retry reconciliation remain to be added.
- **Parts 6–10:** retain as implementation/acceptance workstreams; do not mark complete without current code review and real-provider evidence.

### New security task before sandbox multi-user use

Bind the active sandbox run to the initiating GitHub login and reject cancellation from any other account, even when a run ID is known. Add a cross-account regression test. Keep `SANDBOX_ENABLED=false` until this is fixed and tested.

### Repository hygiene

Historical October 2026 context documents and the root `PROJECT_STATUS_AND_ROADMAP.md` are labelled as archives. Do not use their older milestone number or next-action statements as current state. Branch cleanup is a separate controlled task: compare each branch to `main` and associated PRs before deleting anything.
