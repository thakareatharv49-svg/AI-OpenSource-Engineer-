import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveCanonicalUpstreamBranch } from "../src/routes/github.js";

test("resolves the requested branch from canonical upstream, not a fork", async () => {
  const requested: string[] = [];
  const result = await resolveCanonicalUpstreamBranch(
    "token",
    "upstream/project",
    "release/stable",
    async (input) => {
      requested.push(String(input));
      return new Response(JSON.stringify({ object: { sha: "upstream-commit-sha" } }), { status: 200 });
    },
  );
  assert.deepEqual(result, { ok: true, sha: "upstream-commit-sha" });
  assert.deepEqual(requested, [
    "https://api.github.com/repos/upstream/project/git/ref/heads/release%2Fstable",
  ]);
  assert.equal(requested.some(url => url.includes("/repos/contributor/")), false);
});

test("rejects missing upstream base branch instead of falling back to the fork", async () => {
  const requested: string[] = [];
  const result = await resolveCanonicalUpstreamBranch(
    "token",
    "upstream/project",
    "main",
    async (input) => {
      requested.push(String(input));
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    },
  );
  assert.deepEqual(result, { ok: false, status: 404, error: "Not Found" });
  assert.equal(requested.length, 1);
  assert.match(requested[0], /repos\/upstream\/project\/git\/ref\/heads\/main$/);
});

test("rejects invalid upstream identities and branch refs without making a request", async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    throw new Error("fetch must not be called");
  }) as typeof fetch;
  assert.equal((await resolveCanonicalUpstreamBranch("token", "upstream/project/extra", "main", fetchImpl)).ok, false);
  assert.equal((await resolveCanonicalUpstreamBranch("token", "upstream/project", "../main", fetchImpl)).ok, false);
  assert.equal(calls, 0);
});
