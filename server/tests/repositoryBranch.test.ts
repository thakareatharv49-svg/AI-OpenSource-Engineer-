import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidRepositoryDefaultBranch, isValidRepositorySlug } from "../src/security/repositoryBranch.js";

test("accepts valid owner/repository identifiers and rejects dot segments", () => {
  for (const value of ["octocat/hello-world", "owner.name/repo_name", "owner-name/repo-name"]) assert.equal(isValidRepositorySlug(value), true);
  for (const value of ["", "../repo", "owner/..", "./repo", "owner/.", "owner/repo/extra", "owner name/repo"]) assert.equal(isValidRepositorySlug(value), false);
});

test("accepts GitHub default branch names containing nested slash segments", () => {
  for (const value of ["main", "develop", "release/1.x", "feature/platform/api", "users/octocat/topic"]) assert.equal(isValidRepositoryDefaultBranch(value), true, value);
});

test("rejects malformed and unsafe Git refs returned as default branches", () => {
  for (const value of ["", "../main", "/main", "main/", "main..backup", "main@{1}", "branch name", "branch.lock", ".hidden", "topic/.hidden", "topic/ends.", "topic//main", "topic\\main"]) assert.equal(isValidRepositoryDefaultBranch(value), false, value);
});
