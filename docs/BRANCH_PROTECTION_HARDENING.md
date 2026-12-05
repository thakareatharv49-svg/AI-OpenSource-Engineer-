# Protecting the `main` branch

**Audit date:** 2026-12-05  
**Target:** repository ruleset `Protect main` (ID `26421027`)

## Verified current configuration

The active ruleset currently protects the default branch against deletion and non-fast-forward updates. Its pull-request rule has:

- Required approving reviews: `0`
- Dismiss stale approvals on new pushes: `false`
- Require Code Owner review: `false`
- Require approval of the most recent reviewable push: `false`
- Require conversation resolution: `false`

Its required-status-checks rule has an empty `required_status_checks` list and does not require strict up-to-date branches. CI and CodeQL run in GitHub Actions, but the ruleset does not currently enforce either result before merging.

## Recommended hardening

Configure the ruleset through repository **Settings → Rules → Rulesets → Protect main**. The available GitHub connection used for this audit is read-only for ruleset administration, so these changes cannot be applied or verified from that connection.

1. Keep the ruleset active and scoped to the default branch.
2. Require these exact check names after confirming they appear on a recent successful run:
   - `Frontend build and lint`
   - `Backend typecheck and tests`
   - `Analyze JavaScript and TypeScript (javascript-typescript)`
3. Enable strict required status checks so the branch must be up to date with its base before merging.
4. Enable dismissal of stale approvals after new commits.
5. Require conversation resolution before merging.
6. Require one approving review only when an independent reviewer is available and the repository's collaboration model supports it. Do not configure a rule that silently makes the sole maintainer unable to merge legitimate changes; decide the approval policy explicitly.
7. Keep deletion and non-fast-forward protections enabled. Do not add broad bypass actors as a workaround.

## Safe rollout and verification

- Confirm the three check names from a completed PR run before adding them as required checks.
- Apply the ruleset in repository settings using an administrator account.
- Re-fetch ruleset ID `26421027` and verify the required checks, strict policy, review count, stale-review dismissal, and conversation-resolution settings.
- Open a small test PR and confirm merging is blocked when a required check is missing or failing.
- Confirm an approval becomes stale after a new commit and unresolved review threads block merge when those policies are enabled.
- Record the resulting ruleset JSON and test PR evidence in this document.

## Status

**Partially prepared; administrator action remains required.** The configuration above is a recommendation, not a claim that repository settings have already changed. As of the audit, the ruleset remains active with zero required approvals and no required status checks.
