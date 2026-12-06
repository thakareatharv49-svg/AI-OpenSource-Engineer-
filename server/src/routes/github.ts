import { Router } from "express";
import { createHash } from "node:crypto";
import dotenv from "dotenv";
import { inspectProposedChanges } from "../security/diffSafety.js";
import { getContribution, recordPullRequestOutcome } from "../security/contributionLifecycle.js";

dotenv.config();

const router = Router();

/* ---------------- Search GitHub Repositories ---------------- */

router.get("/repositories", async (req, res) => {
  const token = res.locals.githubSession?.accessToken as string | undefined;
  if (!token) {
    return res.status(401).json({ error: "Sign in with GitHub to search repositories.", code: "AUTH_REQUIRED" });
  }

  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (query.length < 3 || query.length > 200 || /[\u0000-\u001f\u007f]/.test(query)) {
    return res.status(400).json({ error: "Repository search query must contain 3 to 200 printable characters.", code: "INVALID_SEARCH_QUERY" });
  }

  const sortValue = typeof req.query.sort === "string" ? req.query.sort : "stars";
  const sort = ["stars", "forks", "updated", "help-wanted-issues"].includes(sortValue) ? sortValue : null;
  const orderValue = typeof req.query.order === "string" ? req.query.order : "desc";
  const order = orderValue === "asc" || orderValue === "desc" ? orderValue : null;
  const page = typeof req.query.page === "string" && /^[1-9][0-9]*$/.test(req.query.page) ? Number(req.query.page) : 1;
  const perPage = typeof req.query.per_page === "string" && /^[1-9][0-9]*$/.test(req.query.per_page) ? Number(req.query.per_page) : 20;
  if (!sort || !order || !Number.isSafeInteger(page) || page > 100 || !Number.isSafeInteger(perPage) || perPage > 30) {
    return res.status(400).json({ error: "Invalid repository search pagination or sorting options.", code: "INVALID_SEARCH_OPTIONS" });
  }

  try {
    const searchQuery = `${query} archived:false fork:false`;
    const url = new URL("https://api.github.com/search/repositories");
    url.searchParams.set("q", searchQuery);
    url.searchParams.set("sort", sort);
    url.searchParams.set("order", order);
    url.searchParams.set("page", String(page));
    url.searchParams.set("per_page", String(perPage));
    const response = await fetch(url, {
      headers: githubHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json() as {
      total_count?: unknown;
      incomplete_results?: unknown;
      items?: Array<{
        id?: unknown; full_name?: unknown; name?: unknown; description?: unknown;
        html_url?: unknown; default_branch?: unknown; language?: unknown;
        stargazers_count?: unknown; forks_count?: unknown; open_issues_count?: unknown;
        updated_at?: unknown; pushed_at?: unknown; topics?: unknown;
        archived?: unknown; disabled?: unknown; fork?: unknown;
        license?: { spdx_id?: unknown; name?: unknown } | null;
      }>;
      message?: unknown;
    };
    if (!response.ok) {
      const status = response.status === 401 || response.status === 403 || response.status === 422 ? response.status : 502;
      return res.status(status).json({
        error: typeof data.message === "string" ? data.message : "GitHub repository search failed.",
        code: response.status === 403 ? "GITHUB_RATE_LIMITED_OR_FORBIDDEN" : "GITHUB_SEARCH_FAILED",
      });
    }

    const repositories = (Array.isArray(data.items) ? data.items : [])
      .filter((item) => item && item.archived !== true && item.disabled !== true && item.fork !== true &&
        typeof item.id === "number" && typeof item.full_name === "string" && typeof item.html_url === "string")
      .map((item) => ({
        id: item.id,
        fullName: item.full_name,
        name: typeof item.name === "string" ? item.name : (typeof item.full_name === "string" ? item.full_name.split("/").at(-1) ?? null : null),
        description: typeof item.description === "string" ? item.description : null,
        htmlUrl: item.html_url,
        defaultBranch: typeof item.default_branch === "string" ? item.default_branch : null,
        language: typeof item.language === "string" ? item.language : null,
        stars: typeof item.stargazers_count === "number" ? item.stargazers_count : 0,
        forks: typeof item.forks_count === "number" ? item.forks_count : 0,
        openIssues: typeof item.open_issues_count === "number" ? item.open_issues_count : 0,
        updatedAt: typeof item.updated_at === "string" ? item.updated_at : null,
        pushedAt: typeof item.pushed_at === "string" ? item.pushed_at : null,
        topics: Array.isArray(item.topics) ? item.topics.filter((topic): topic is string => typeof topic === "string").slice(0, 20) : [],
        license: item.license && typeof item.license.spdx_id === "string"
          ? { spdxId: item.license.spdx_id, name: typeof item.license.name === "string" ? item.license.name : null }
          : null,
      }));

    return res.json({
      query,
      totalCount: typeof data.total_count === "number" ? data.total_count : repositories.length,
      incompleteResults: data.incomplete_results === true,
      page,
      perPage,
      repositories,
    });
  } catch {
    return res.status(502).json({ error: "GitHub repository search is temporarily unavailable.", code: "GITHUB_SEARCH_UNAVAILABLE" });
  }
});

const isValidRepositoryPart = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 100 &&
  value !== "." &&
  value !== ".." &&
  /^[A-Za-z0-9_.-]+$/.test(value);

const isValidGitRef = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 240 &&
  !value.startsWith("/") &&
  !value.endsWith("/") &&
  !value.includes("..") &&
  !value.includes("@{") &&
  !/[\s~^:?*\[\]\\]/.test(value) &&
  !value.endsWith(".lock") &&
  !value.split("/").some((part) => !part || part.startsWith(".") || part.endsWith("."));

const githubHeaders = (token: string) => ({
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "AI-OpenSource-Engineer",
});

type ForkCheck =
  | { ok: true; login: string; userId?: number; parentFullName: string }
  | { ok: false; status: number; error: string };

async function verifyAuthenticatedFork(
  token: string,
  owner: string,
  repo: string
): Promise<ForkCheck> {
  const headers = githubHeaders(token);
  const userResponse = await fetch("https://api.github.com/user", { headers });
  if (!userResponse.ok) {
    return { ok: false, status: 502, error: "Unable to verify the GitHub account for this operation." };
  }

  const user = (await userResponse.json()) as { login?: string; id?: number };
  if (!user.login || user.login.toLowerCase() !== owner.toLowerCase()) {
    return { ok: false, status: 403, error: "Write operations are allowed only on a repository owned by the authenticated GitHub account." };
  }

  const repositoryResponse = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { headers }
  );
  if (!repositoryResponse.ok) {
    return { ok: false, status: repositoryResponse.status === 404 ? 404 : 502, error: "Unable to verify the target repository." };
  }

  const repository = (await repositoryResponse.json()) as {
    full_name?: string;
    fork?: boolean;
    parent?: { full_name?: string };
  };
  if (
    repository.fork !== true ||
    !repository.parent?.full_name ||
    repository.parent.full_name.toLowerCase() === repository.full_name?.toLowerCase()
  ) {
    return { ok: false, status: 403, error: "For safety, branch creation and file commits are restricted to a fork of an upstream repository." };
  }

  return { ok: true, login: user.login, userId: Number.isSafeInteger(user.id) && Number(user.id) > 0 ? Number(user.id) : undefined, parentFullName: repository.parent.full_name };
}

export type UpstreamBranchResolution =
  | { ok: true; sha: string }
  | { ok: false; status: number; error: string };

export async function resolveCanonicalUpstreamBranch(
  token: string,
  upstreamFullName: string,
  baseBranch: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamBranchResolution> {
  const parts = upstreamFullName.split("/");
  if (parts.length !== 2 || !isValidRepositoryPart(parts[0]) || !isValidRepositoryPart(parts[1]) || !isValidGitRef(baseBranch)) {
    return { ok: false, status: 400, error: "Invalid canonical upstream or base branch." };
  }
  const response = await fetchImpl(
    `https://api.github.com/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/git/ref/heads/${encodeURIComponent(baseBranch)}`,
    { headers: githubHeaders(token), signal: AbortSignal.timeout(10_000) },
  );
  const data = await response.json() as { object?: { sha?: unknown }; message?: unknown };
  if (!response.ok || typeof data.object?.sha !== "string") {
    return {
      ok: false,
      status: response.status || 502,
      error: typeof data.message === "string" ? data.message : "Unable to resolve the base branch on the canonical upstream.",
    };
  }
  return { ok: true, sha: data.object.sha };
}

/* ---------------- Get Repository Information ---------------- */

router.get("/repository/:owner/:repo", async (req, res) => {
  try {
    const { owner, repo } = req.params;

    if (!isValidRepositoryPart(owner) || !isValidRepositoryPart(repo)) {
      return res.status(400).json({
        error: "Invalid GitHub repository owner or name",
      });
    }

    const token = res.locals.githubSession?.accessToken as string | undefined;

    if (!token) {
      return res.status(401).json({ error: "Sign in with GitHub to continue.", code: "AUTH_REQUIRED" });
    }

    const response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "AI-OpenSource-Engineer",
        },
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        error: data.message || "Failed to fetch repository information",
      });
    }

    return res.json({
      message: "Repository information fetched successfully",
      repository: {
        fullName: data.full_name,
        name: data.name,
        owner: data.owner.login,
        description: data.description,
        defaultBranch: data.default_branch,
        language: data.language,
        isPrivate: data.private,
        stars: data.stargazers_count,
        forks: data.forks_count,
        openIssues: data.open_issues_count,
        htmlUrl: data.html_url,
      },
    });
  } catch (error) {
    console.error("Repository information error:", error);

    return res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : "Failed to fetch repository information",
    });
  }
});
/* ---------------- Create GitHub Branch ---------------- */

router.post("/branch", async (req, res) => {
  try {
    const { owner, repo, branchName, baseBranch } = req.body;

    if (!isValidRepositoryPart(owner) || !isValidRepositoryPart(repo)) {
      return res.status(400).json({
        error: "Invalid GitHub repository owner or name",
      });
    }
    if (!isValidGitRef(branchName) || !isValidGitRef(baseBranch)) {
      return res.status(400).json({
        error: "Branch name and base branch must be valid Git refs",
      });
    }

    const token = res.locals.githubSession?.accessToken as string | undefined;

    if (!token) {
      return res.status(401).json({ error: "Sign in with GitHub to continue.", code: "AUTH_REQUIRED" });
    }

    const forkCheck = await verifyAuthenticatedFork(token, owner, repo);
    if (!forkCheck.ok) {
      return res.status(forkCheck.status).json({ error: forkCheck.error });
    }

    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "AI-OpenSource-Engineer",
    };

    // Resolve the approved base from the canonical upstream, never from a
    // potentially stale fork branch.
    const upstreamBase = await resolveCanonicalUpstreamBranch(token, forkCheck.parentFullName, baseBranch);
    if (!upstreamBase.ok) {
      return res.status(upstreamBase.status).json({
        error: upstreamBase.error,
        code: "UPSTREAM_BASE_NOT_FOUND",
      });
    }
    const baseSha = upstreamBase.sha;

    // A matching pre-existing branch is safe to reuse; a stale or divergent
    // branch is never overwritten automatically.
    const existingRefResponse = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branchName)}`,
      { headers }
    );
    if (existingRefResponse.ok) {
      const existingRef = await existingRefResponse.json();
      if (existingRef.object?.sha === baseSha) {
        return res.status(200).json({
          message: "Branch already exists at the exact canonical upstream base; safely reusing it",
          branch: { name: branchName, sha: baseSha, ref: existingRef.ref },
          upstream: forkCheck.parentFullName,
          reused: true,
        });
      }
      return res.status(409).json({
        error: "The branch already exists at a different commit. It was left unchanged; inspect or explicitly reconcile it before retrying.",
        code: "BRANCH_BASE_MISMATCH",
        retryable: false,
      });
    }
    if (existingRefResponse.status !== 404) {
      return res.status(existingRefResponse.status).json({
        error: "Unable to verify whether the requested branch already exists.",
        retryable: existingRefResponse.status >= 500,
      });
    }

    // Create the fork branch at the exact upstream commit SHA.
    const branchResponse = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: `refs/heads/${branchName}`,
          sha: baseSha,
        }),
      }
    );

    const branchData = await branchResponse.json();

    if (!branchResponse.ok) {
      if (branchResponse.status === 422) {
        // The create request may have succeeded even if the client lost its response.
        // Reuse only an existing branch still at the exact requested base; never overwrite it.
        const existingRefResponse = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branchName)}`,
          { headers }
        );
        if (existingRefResponse.ok) {
          const existingRef = await existingRefResponse.json();
          if (existingRef.object?.sha === baseSha) {
            return res.status(200).json({
              message: "Branch already exists at the requested base; safely reusing it",
              branch: { name: branchName, sha: baseSha, ref: existingRef.ref },
              upstream: forkCheck.parentFullName,
              reused: true,
            });
          }
          return res.status(409).json({
            error: "The branch already exists at a different commit. It was left unchanged; inspect it before retrying.",
            retryable: false,
          });
        }
      }
      return res.status(branchResponse.status).json({
        error: branchData.message || "Failed to create branch",
        retryable: branchResponse.status === 408 || branchResponse.status === 429 || branchResponse.status >= 500,
      });
    }

    return res.status(201).json({
      message: "Branch created successfully",
      branch: {
        name: branchName,
        sha: baseSha,
        ref: branchData.ref,
      },
      upstream: forkCheck.parentFullName,
      reused: false,
    });
  } catch (error) {
    console.error("Branch creation error:", error);

    return res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : "Failed to create GitHub branch",
    });
  }
});
/* ---------------- Proposed Diff Safety Gate ---------------- */

router.post("/safety-check", (req, res) => {
  const { changes } = req.body ?? {};
  const report = inspectProposedChanges(changes);
  if (!report.safeToCommit) {
    return res.status(422).json({
      message: "The proposed changes need security review before they can be committed.",
      safetyReport: report,
    });
  }
  return res.json({ message: "No configured safety checks were triggered.", safetyReport: report });
});

/* ---------------- Create or Update GitHub File ---------------- */

router.put("/file", (_req, res) => {
  return res.status(410).json({ error: "Direct single-file commits are disabled. Use the reviewed, human-approved atomic proposal workflow.", code: "LEGACY_WRITE_DISABLED" });
});

/* ---------------- Atomic Proposal Commit ---------------- */

// Validate the whole proposal, build a single Git tree/commit, then advance the
// branch ref once. A failure before the final ref update leaves the branch unchanged.
router.post("/commit-proposal", async (req, res) => {
  try {
    const { owner, repo, branchName, commitMessage, changes, workflowId, proposalHash } = req.body ?? {};

    if (!isValidRepositoryPart(owner) || !isValidRepositoryPart(repo)) {
      return res.status(400).json({ error: "Invalid GitHub repository owner or name" });
    }
    if (!isValidGitRef(branchName)) {
      return res.status(400).json({ error: "Branch name must be a valid Git ref" });
    }
    if (typeof commitMessage !== "string" || !commitMessage.trim() || commitMessage.length > 200) {
      return res.status(400).json({ error: "Commit message must be non-empty text no longer than 200 characters" });
    }

    if (
      !Array.isArray(changes) ||
      changes.length === 0 ||
      changes.length > 30 ||
      changes.some((change: unknown) =>
        !change ||
        typeof change !== "object" ||
        typeof (change as { filePath?: unknown }).filePath !== "string" ||
        typeof (change as { content?: unknown }).content !== "string"
      )
    ) {
      return res.status(400).json({
        error: "A proposal must contain 1 to 30 changes with a filePath and text content for every file",
      });
    }

    const safetyReport = inspectProposedChanges(changes);
    if (!safetyReport.safeToCommit) {
      return res.status(422).json({
        error: "Proposal blocked by the safety gate",
        safetyReport,
      });
    }

    const proposalIdempotencyKey = createHash("sha256")
      .update(JSON.stringify({
        message: commitMessage.trim(),
        changes: (changes as Array<{ filePath: string; content: string }>)
          .map(change => ({ filePath: change.filePath.trim(), content: change.content }))
          .sort((a, b) => a.filePath.localeCompare(b.filePath)),
      }))
      .digest("hex")
      .slice(0, 24);

    const token = res.locals.githubSession?.accessToken as string | undefined;
    if (!token) {
      return res.status(401).json({ error: "Sign in with GitHub to continue.", code: "AUTH_REQUIRED" });
    }

    const sessionLogin = (res.locals.githubSession as { login?: string } | null)?.login;
    if (typeof workflowId !== "string" || !workflowId || typeof proposalHash !== "string" || proposalHash !== proposalIdempotencyKey) {
      return res.status(403).json({ error: "A matching server-recorded human approval is required before committing.", code: "HUMAN_APPROVAL_REQUIRED" });
    }
    if (!sessionLogin) return res.status(401).json({ error: "Authenticated GitHub identity is missing.", code: "AUTH_REQUIRED" });
    const approval = await getContribution(sessionLogin, workflowId);
    if (!approval || approval.approvedProposalHash !== proposalIdempotencyKey || !approval.approvedAt) {
      return res.status(403).json({ error: "This exact proposal has not been approved by the signed-in user.", code: "HUMAN_APPROVAL_REQUIRED" });
    }
    if (!["fork_pending", "fork_ready", "branch_ready", "commit_preparing", "commit_complete"].includes(approval.state)) {
      return res.status(409).json({ error: "This contribution workflow is not in a state that permits committing.", code: "WORKFLOW_STATE_INVALID" });
    }
    const forkCheck = await verifyAuthenticatedFork(token, owner, repo);
    if (!forkCheck.ok) {
      return res.status(forkCheck.status).json({ error: forkCheck.error });
    }
    if (approval.repository.toLowerCase() !== forkCheck.parentFullName.toLowerCase()) {
      return res.status(403).json({ error: "The approved contribution belongs to a different upstream repository.", code: "APPROVAL_SCOPE_MISMATCH" });
    }

    const headers = {
      ...githubHeaders(token),
      "Content-Type": "application/json",
    };
    const apiBase = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const refResponse = await fetch(
      `${apiBase}/git/ref/heads/${encodeURIComponent(branchName)}`,
      { headers }
    );
    const refData = await refResponse.json();
    if (!refResponse.ok || typeof refData.object?.sha !== "string") {
      return res.status(refResponse.status || 502).json({
        error: refData.message || "Unable to read the target branch head",
      });
    }
    const parentSha = refData.object.sha;

    const commitResponse = await fetch(`${apiBase}/git/commits/${encodeURIComponent(parentSha)}`, { headers });
    const parentData = await commitResponse.json();
    if (!commitResponse.ok || typeof parentData.tree?.sha !== "string") {
      return res.status(commitResponse.status || 502).json({
        error: parentData.message || "Unable to read the target branch tree",
        retryable: commitResponse.status === 408 || commitResponse.status === 429 || commitResponse.status >= 500,
      });
    }

    // If a previous request advanced the ref but its HTTP response was lost,
    // the deterministic trailer prevents creating a duplicate commit on retry.
    if (typeof parentData.message === "string" && parentData.message.includes(`[ai-ose-proposal:${proposalIdempotencyKey}]`)) {
      return res.status(200).json({
        message: "Proposal was already committed; returning the existing commit",
        commit: { sha: parentSha, htmlUrl: `https://github.com/${owner}/${repo}/commit/${parentSha}` },
        branch: branchName,
        filesCommitted: changes.length,
        alreadyCommitted: true,
        safetyReport,
      });
    }

    const treeEntries: Array<{ path: string; mode: "100644"; type: "blob"; sha: string }> = [];
    for (const change of changes as Array<{ filePath?: unknown; content?: unknown }>) {
      // inspectProposedChanges already validated the full proposal and normalized field types.
      const filePath = (change.filePath as string).trim();
      const blobResponse = await fetch(`${apiBase}/git/blobs`, {
        method: "POST",
        headers,
        body: JSON.stringify({ content: change.content, encoding: "utf-8" }),
      });
      const blobData = await blobResponse.json();
      if (!blobResponse.ok || typeof blobData.sha !== "string") {
        return res.status(blobResponse.status || 502).json({
          error: blobData.message || `Unable to prepare proposed file: ${filePath}`,
          failedFile: filePath,
          branchUnchanged: true,
        });
      }
      treeEntries.push({ path: filePath, mode: "100644", type: "blob", sha: blobData.sha });
    }

    const treeResponse = await fetch(`${apiBase}/git/trees`, {
      method: "POST",
      headers,
      body: JSON.stringify({ base_tree: parentData.tree.sha, tree: treeEntries }),
    });
    const treeData = await treeResponse.json();
    if (!treeResponse.ok || typeof treeData.sha !== "string") {
      return res.status(treeResponse.status || 502).json({
        error: treeData.message || "Unable to prepare the proposal tree",
        branchUnchanged: true,
      });
    }

    if (!forkCheck.userId) {
      return res.status(502).json({ error: "GitHub did not return a verified numeric account ID; refusing to create an unattributed commit.", code: "COMMIT_IDENTITY_UNAVAILABLE", branchUnchanged: true });
    }
    const commitIdentity = {
      name: forkCheck.login,
      email: `${forkCheck.userId}+${forkCheck.login}@users.noreply.github.com`,
    };
    const newCommitResponse = await fetch(`${apiBase}/git/commits`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: `${commitMessage.trim()}\n\n[ai-ose-proposal:${proposalIdempotencyKey}]`,
        tree: treeData.sha,
        parents: [parentSha],
        author: commitIdentity,
        committer: commitIdentity,
      }),
    });
    const newCommitData = await newCommitResponse.json();
    if (!newCommitResponse.ok || typeof newCommitData.sha !== "string") {
      return res.status(newCommitResponse.status || 502).json({
        error: newCommitData.message || "Unable to create the proposal commit",
        branchUnchanged: true,
      });
    }

    // Verify GitHub stored the requested identity before advancing the branch ref.
    const verifiedCommitResponse = await fetch(`${apiBase}/git/commits/${encodeURIComponent(newCommitData.sha)}`, { headers });
    const verifiedCommit = await verifiedCommitResponse.json() as {
      commit?: { author?: { name?: string; email?: string }; committer?: { name?: string; email?: string } };
    };
    const identityMatches = verifiedCommit.commit?.author?.name === commitIdentity.name &&
      verifiedCommit.commit?.author?.email?.toLowerCase() === commitIdentity.email.toLowerCase() &&
      verifiedCommit.commit?.committer?.name === commitIdentity.name &&
      verifiedCommit.commit?.committer?.email?.toLowerCase() === commitIdentity.email.toLowerCase();
    if (!verifiedCommitResponse.ok || !identityMatches) {
      return res.status(502).json({
        error: "GitHub did not confirm the requested author and committer identity. The branch was not advanced.",
        code: "COMMIT_IDENTITY_VERIFICATION_FAILED",
        branchUnchanged: true,
      });
    }

    // Non-force update: if another writer moved the branch, GitHub rejects this
    // update instead of overwriting their work. All proposed files land together.
    const updateRefResponse = await fetch(
      `${apiBase}/git/refs/heads/${encodeURIComponent(branchName)}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ sha: newCommitData.sha, force: false }),
      }
    );
    const updateRefData = await updateRefResponse.json();
    if (!updateRefResponse.ok) {
      return res.status(updateRefResponse.status).json({
        error: updateRefData.message || "Unable to advance the branch to the proposal commit",
        branchUnchanged: true,
        retryable: updateRefResponse.status === 409 || updateRefResponse.status === 422,
      });
    }

    return res.status(201).json({
      message: "Proposal committed atomically",
      commit: {
        sha: newCommitData.sha,
        htmlUrl: newCommitData.html_url,
      },
      branch: branchName,
      filesCommitted: treeEntries.length,
      safetyReport,
    });
  } catch (error) {
    console.error("Atomic proposal commit error:", error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Failed to commit the proposal",
    });
  }
});

/* ---------------- Create GitHub Pull Request ---------------- */

router.post("/pull-request", async (req, res) => {
  try {
    const {
      owner,
      repo,
      title,
      body,
      headBranch,
      headRepository,
      baseBranch,
      workflowId,
      proposalHash,
    } = req.body;

    if (!isValidRepositoryPart(owner) || !isValidRepositoryPart(repo)) {
      return res.status(400).json({
        error: "Invalid GitHub repository owner or name",
      });
    }
    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 256 ||
      !isValidGitRef(baseBranch) ||
      !isValidRepositoryPart(headRepository) ||
      typeof headBranch !== "string" ||
      !/^[A-Za-z0-9_.-]+:[^\\s]+$/.test(headBranch) ||
      !isValidGitRef(headBranch.split(":").slice(1).join(":"))
    ) {
      return res.status(400).json({
        error: "Title, head branch, and base branch must be valid; title is required",
      });
    }

    if (body !== undefined && (typeof body !== "string" || body.length > 20_000)) {
      return res.status(400).json({ error: "Pull request description must be text no longer than 20,000 characters." });
    }

    const token = res.locals.githubSession?.accessToken as string | undefined;
    if (!token) {
      return res.status(401).json({ error: "Sign in with GitHub to continue.", code: "AUTH_REQUIRED" });
    }

    const authenticatedUserResponse = await fetch("https://api.github.com/user", {
      headers: githubHeaders(token),
    });
    if (!authenticatedUserResponse.ok) {
      return res.status(502).json({ error: "Unable to verify the GitHub account for pull request creation." });
    }
    const authenticatedUser = (await authenticatedUserResponse.json()) as { login?: string };
    const headOwner = headBranch.split(":")[0];
    if (!authenticatedUser.login || headOwner.toLowerCase() !== authenticatedUser.login.toLowerCase()) {
      return res.status(403).json({ error: "Pull requests may only use a head branch owned by the authenticated GitHub account." });
    }

    if (typeof workflowId !== "string" || typeof proposalHash !== "string" || !/^[a-f0-9]{24}$/.test(proposalHash)) {
      return res.status(403).json({ error: "A recorded human approval is required before creating a pull request.", code: "HUMAN_APPROVAL_REQUIRED" });
    }
    const sessionLogin = (res.locals.githubSession as { login?: string } | null)?.login;
    const approval = sessionLogin ? await getContribution(sessionLogin, workflowId) : null;
    if (!approval || approval.approvedProposalHash !== proposalHash || !approval.approvedAt || approval.state !== "commit_complete" || approval.repository.toLowerCase() !== (owner + "/" + repo).toLowerCase()) {
      return res.status(403).json({ error: "The approved workflow must match this upstream repository and have a completed commit before PR creation.", code: "APPROVAL_SCOPE_MISMATCH" });
    }

    // Resolve canonical upstream metadata from GitHub; never trust caller-supplied casing/identity.
    const upstreamResponse = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      { headers: githubHeaders(token) }
    );
    if (!upstreamResponse.ok) {
      return res.status(404).json({ error: "Unable to verify the original upstream repository." });
    }
    const upstreamData = await upstreamResponse.json() as {
      full_name?: string; owner?: { login?: string }; default_branch?: string;
    };
    const canonicalUpstream = upstreamData.full_name;
    const upstreamOwnerLogin = upstreamData.owner?.login;
    if (!canonicalUpstream || !upstreamOwnerLogin ||
        canonicalUpstream.toLowerCase() !== `${owner}/${repo}`.toLowerCase() ||
        approval.repository.toLowerCase() !== canonicalUpstream.toLowerCase()) {
      return res.status(403).json({ error: "The requested PR target does not match the canonical original issue repository.", code: "UPSTREAM_IDENTITY_MISMATCH" });
    }
    if (!isValidGitRef(baseBranch)) {
      return res.status(400).json({ error: "A valid upstream base branch is required." });
    }

    // Confirm the selected head repository is actually a fork of the requested upstream.
    const headRepositoryResponse = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepository)}`,
      { headers: githubHeaders(token) }
    );
    if (!headRepositoryResponse.ok) {
      return res.status(403).json({ error: "Unable to verify the selected fork for this pull request." });
    }
    const headRepositoryData = (await headRepositoryResponse.json()) as {
      fork?: boolean;
      parent?: { full_name?: string };
    };
    if (
      headRepositoryData.fork !== true ||
      headRepositoryData.parent?.full_name?.toLowerCase() !== `${owner}/${repo}`.toLowerCase()
    ) {
      return res.status(403).json({ error: "The pull request head repository must be a fork of the selected upstream repository." });
    }

    const headRefResponse = await fetch("https://api.github.com/repos/" + encodeURIComponent(headOwner) + "/" + encodeURIComponent(headRepository) + "/git/ref/heads/" + encodeURIComponent(headBranch.split(":").slice(1).join(":")), { headers: githubHeaders(token) });
    if (!headRefResponse.ok) return res.status(409).json({ error: "Unable to verify the committed head branch before creating the pull request." });
    const headRef = await headRefResponse.json() as { object?: { sha?: string } };
    if (!headRef.object?.sha) return res.status(409).json({ error: "The selected head branch has no verifiable commit." });
    const headCommitResponse = await fetch("https://api.github.com/repos/" + encodeURIComponent(headOwner) + "/" + encodeURIComponent(headRepository) + "/git/commits/" + encodeURIComponent(headRef.object.sha), { headers: githubHeaders(token) });
    const headCommit = await headCommitResponse.json() as { message?: string };
    if (!headCommitResponse.ok || typeof headCommit.message !== "string" || !headCommit.message.includes("[ai-ose-proposal:" + proposalHash + "]")) {
      return res.status(403).json({ error: "The head branch does not contain the exact approved proposal commit.", code: "APPROVED_COMMIT_MISMATCH" });
    }

    const pullsUrl = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/pulls";
    const pullsHeaders = githubHeaders(token);
    const headRefName = headBranch.split(":").slice(1).join(":");
    const listMatchingPullRequests = async () => {
      const query = new URLSearchParams({ state: "open", head: headOwner + ":" + headRefName, base: baseBranch, per_page: "100" });
      const listResponse = await fetch(pullsUrl + "?" + query.toString(), { headers: pullsHeaders, signal: AbortSignal.timeout(10_000) });
      if (!listResponse.ok) throw new Error("Unable to verify existing pull requests.");
      const items = await listResponse.json() as Array<Record<string, any>>;
      if (!Array.isArray(items)) throw new Error("GitHub returned an invalid pull request list.");
      return items.find(item => item.head?.ref === headRefName &&
        item.head?.repo?.full_name?.toLowerCase() === (headOwner + "/" + headRepository).toLowerCase() &&
        item.base?.ref === baseBranch &&
        item.base?.repo?.full_name?.toLowerCase() === canonicalUpstream.toLowerCase()) ?? null;
    };

    // Reconcile before creating: a previous request may have succeeded even if its response was lost.
    let data: Record<string, any> | null;
    try {
      data = await listMatchingPullRequests();
    } catch {
      return res.status(502).json({ error: "Unable to check for an existing pull request. No create request was sent.", code: "PULL_REQUEST_PREFLIGHT_FAILED", retryable: true });
    }
    let alreadyExists = Boolean(data);
    if (!data) {
      let response: Response | null = null;
      try {
        response = await fetch(pullsUrl, { method: "POST", headers: { ...pullsHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ title, body: body || "", head: headBranch, base: baseBranch }), signal: AbortSignal.timeout(15_000) });
      } catch {
        try {
          data = await listMatchingPullRequests();
        } catch {
          return res.status(502).json({ error: "The pull request outcome is unknown. Inspect the upstream repository before retrying.", code: "PULL_REQUEST_OUTCOME_UNKNOWN", retryable: true });
        }
        if (!data) return res.status(502).json({ error: "The pull request outcome is unknown. Inspect the upstream repository before retrying.", code: "PULL_REQUEST_OUTCOME_UNKNOWN", retryable: true });
        alreadyExists = true;
      }
      if (!data && response) {
        let responseData: Record<string, any> | null = null;
        try {
          responseData = await response.json() as Record<string, any>;
        } catch {
          // A successful HTTP status with an unreadable body is still an ambiguous
          // outcome: GitHub may have created the PR, so reconcile before returning.
        }
        if (!response.ok || !responseData || !Number.isInteger(responseData.number) ||
            typeof responseData.html_url !== "string") {
          try {
            data = await listMatchingPullRequests();
          } catch {
            return res.status(502).json({ error: "GitHub's create response could not be verified and reconciliation failed. Inspect the upstream repository before retrying.", code: "PULL_REQUEST_OUTCOME_UNKNOWN", retryable: true });
          }
          if (!data) {
            if (response.ok || !responseData) {
              return res.status(502).json({ error: "GitHub's pull request creation outcome could not be verified. Inspect the upstream repository before retrying.", code: "PULL_REQUEST_OUTCOME_UNKNOWN", retryable: true });
            }
            return res.status(response.status).json({ error: responseData.message || "Failed to create pull request" });
          }
          alreadyExists = true;
        } else {
          data = responseData;
        }
      }
    }

    if (!data) return res.status(502).json({ error: "Unable to verify or create the pull request.", code: "PULL_REQUEST_OUTCOME_UNKNOWN", retryable: true });

    // Validate the minimum PR identity fields before persisting or requesting review.
    if (!Number.isInteger(data.number) || data.number < 1 || typeof data.html_url !== "string" ||
        typeof data.state !== "string" || typeof data.created_at !== "string") {
      return res.status(502).json({ error: "GitHub returned an incomplete pull request response. Inspect the upstream repository before retrying.", code: "PULL_REQUEST_RESPONSE_INVALID" });
    }

    // Verify GitHub's returned PR really targets the canonical upstream and the authenticated fork.
    if (data.base?.repo?.full_name?.toLowerCase() !== canonicalUpstream.toLowerCase() ||
        data.head?.repo?.full_name?.toLowerCase() !== `${headOwner}/${headRepository}`.toLowerCase() ||
        data.user?.login?.toLowerCase() !== authenticatedUser.login.toLowerCase()) {
      return res.status(502).json({ error: "GitHub created a pull request, but its returned head/base/author identity did not match the verified request. Inspect GitHub before retrying.", code: "PULL_REQUEST_IDENTITY_MISMATCH", pullRequestUrl: data.html_url ?? null });
    }

    let reviewerRequest: { reviewer: string; status: "requested" | "skipped_contributor_is_owner" | "failed"; requestedAt: string | null; reason?: string };
    if (upstreamOwnerLogin.toLowerCase() === authenticatedUser.login.toLowerCase()) {
      reviewerRequest = { reviewer: upstreamOwnerLogin, status: "skipped_contributor_is_owner", requestedAt: null };
    } else {
      const reviewResponse = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${data.number}/requested_reviewers`,
        { method: "POST", headers: { ...githubHeaders(token), "Content-Type": "application/json" },
          body: JSON.stringify({ reviewers: [upstreamOwnerLogin] }) }
      );
      const reviewData = await reviewResponse.json().catch(() => ({})) as { message?: string; requested_reviewers?: Array<{ login?: string }> };
      const confirmed = reviewResponse.ok && Array.isArray(reviewData.requested_reviewers) &&
        reviewData.requested_reviewers.some(reviewer => reviewer.login?.toLowerCase() === upstreamOwnerLogin.toLowerCase());
      reviewerRequest = confirmed
        ? { reviewer: upstreamOwnerLogin, status: "requested", requestedAt: new Date().toISOString() }
        : { reviewer: upstreamOwnerLogin, status: "failed", requestedAt: null, reason: reviewData.message || `GitHub returned HTTP ${reviewResponse.status} without confirming the requested reviewer.` };
    }

    try {
      await recordPullRequestOutcome({
        user: sessionLogin!, id: workflowId,
        pullRequest: { number: data.number, url: data.html_url, state: data.state,
          head: data.head?.label ?? headBranch, base: data.base?.label ?? baseBranch, createdAt: data.created_at ?? new Date().toISOString() },
        reviewerRequest,
      });
    } catch (persistError) {
      return res.status(201).json({
        message: "Pull request created, but its lifecycle record could not be updated. Do not retry PR creation until you inspect the existing PR.",
        code: "PULL_REQUEST_CREATED_RECORDING_FAILED",
        pullRequest: { number: data.number, title: data.title, state: data.state, htmlUrl: data.html_url, headBranch: data.head?.ref, baseBranch: data.base?.ref },
        reviewerRequest,
        recordingError: persistError instanceof Error ? persistError.message : "Unknown persistence error",
      });
    }

    return res.status(201).json({
      message: alreadyExists
        ? "An existing matching pull request was found and reused; no duplicate was created."
        : reviewerRequest.status === "requested"
          ? "Pull request created and upstream owner review request confirmed by GitHub."
          : reviewerRequest.status === "skipped_contributor_is_owner"
            ? "Pull request created. No self-review was requested because the contributor is the upstream owner."
            : "Pull request created, but GitHub did not confirm the upstream owner review request.",
      alreadyExists,
      pullRequest: { number: data.number, title: data.title, state: data.state, htmlUrl: data.html_url, headBranch: data.head?.ref, baseBranch: data.base?.ref },
      reviewerRequest,
    });
  } catch (error) {
    console.error("Pull request creation error:", error);

    return res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : "Failed to create pull request",
    });
  }
});
// Fork a repository
router.post("/fork", async (req, res) => {
  try {
    const { owner, repo } = req.body;

    if (!owner || !repo) {
      return res.status(400).json({
        error: "Owner and repository name are required",
      });
    }
    if (!isValidRepositoryPart(owner) || !isValidRepositoryPart(repo)) {
      return res.status(400).json({
        error: "Invalid GitHub repository owner or name",
      });
    }

    const token = res.locals.githubSession?.accessToken as string | undefined;

    if (!token) {
      return res.status(401).json({ error: "Sign in with GitHub to continue.", code: "AUTH_REQUIRED" });
    }

    const response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/forks`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "AI-OpenSource-Engineer",
        },
      }
    );

    let data = await response.json();

    if (!response.ok && response.status === 422) {
      // GitHub returns 422 when the authenticated user already has a fork.
      // Reuse that fork only when its parent is the requested upstream repo.
      const userResponse = await fetch("https://api.github.com/user", {
        headers: githubHeaders(token),
      });
      if (userResponse.ok) {
        const user = (await userResponse.json()) as { login?: string };
        if (user.login) {
          const existingResponse = await fetch(
            `https://api.github.com/repos/${encodeURIComponent(user.login)}/${encodeURIComponent(repo)}`,
            { headers: githubHeaders(token) }
          );
          if (existingResponse.ok) {
            const existing = await existingResponse.json();
            if (
              typeof existing.parent?.full_name === "string" &&
              existing.parent.full_name.toLowerCase() === `${owner}/${repo}`.toLowerCase()
            ) {
              data = existing;
            } else {
              return res.status(409).json({
                error: "A repository with this name already exists in your account but is not a fork of the selected upstream repository.",
              });
            }
          } else {
            return res.status(response.status).json({
              error: data.message || "GitHub rejected the fork request.",
            });
          }
        } else {
          return res.status(response.status).json({
            error: data.message || "GitHub rejected the fork request.",
          });
        }
      } else {
        return res.status(response.status).json({
          error: data.message || "GitHub rejected the fork request.",
        });
      }
    } else if (!response.ok) {
      return res.status(response.status).json({
        error: data.message || "Failed to fork repository",
      });
    }

    if (!data.full_name || !data.owner?.login || !data.name) {
      return res.status(503).json({
        error: "GitHub accepted the fork request, but the fork is still initializing. Retry the fork step shortly.",
        pending: true,
      });
    }

    return res.status(response.status === 422 ? 200 : 201).json({
      message: response.status === 422 ? "Existing fork reused successfully" : "Repository forked successfully",
      repository: {
        fullName: data.full_name,
        owner: data.owner.login,
        name: data.name,
        htmlUrl: data.html_url,
        defaultBranch: data.default_branch,
      },
    });
  } catch (error) {
    console.error("Repository fork error:", error);

    return res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : "Failed to fork repository",
    });
  }
});


export default router;