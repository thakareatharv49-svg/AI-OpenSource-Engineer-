const REPOSITORY_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Validate repository names and Git refs received from GitHub or API callers. */
export function isValidRepositorySlug(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 200 || !REPOSITORY_SLUG.test(value)) return false;
  const [owner, repository] = value.split("/");
  return Boolean(owner && repository && owner !== "." && owner !== ".." && repository !== "." && repository !== "..");
}

/** GitHub default branch names are Git refs and may legitimately contain slashes. */
export function isValidRepositoryDefaultBranch(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 240 ||
      value.startsWith("/") || value.endsWith("/") || value.includes("..") || value.includes("@{") ||
      /[\s~^:?*\[\]\\\u0000-\u001f\u007f]/.test(value) || value.endsWith(".lock")) return false;
  return value.split("/").every((part) => part.length > 0 && !part.startsWith(".") && !part.endsWith("."));
}
