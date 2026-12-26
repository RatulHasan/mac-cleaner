#!/usr/bin/env node
// Turn on GitHub's protections for this repository. Safe to run again: each
// step sets a setting to the same value, or replaces the ruleset of that name.
//
//     node scripts/protect.mjs
//
// Needs `gh` signed in as the owner. Some steps work only once the repository
// is public (or on a paid plan); those say so and the rest still run.

import { spawnSync } from "node:child_process";

const repo = spawnSync("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], { encoding: "utf8" }).stdout.trim();
if (!repo) {
  console.error("gh cannot see this repository. Run gh auth login.");
  process.exit(1);
}

function api(method, path, body) {
  const args = ["api", "--method", method, `repos/${repo}${path}`, "--silent"];
  if (body) args.push("--input", "-");
  const run = spawnSync("gh", args, { encoding: "utf8", input: body ? JSON.stringify(body) : undefined });
  return { ok: run.status === 0, text: (run.stderr || run.stdout).trim().split("\n").pop() };
}

function step(name, run) {
  const { ok, text } = run();
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${text}`}`);
  return ok;
}

/** Create the ruleset, or replace the one that has its name. */
function ruleset(wanted) {
  const found = spawnSync("gh", ["api", `repos/${repo}/rulesets`, "--jq", `.[] | select(.name == "${wanted.name}") | .id`], { encoding: "utf8" });
  if (found.status !== 0) return { ok: false, text: found.stderr.trim().split("\n").pop() };
  const id = found.stdout.trim();
  return id ? api("PUT", `/rulesets/${id}`, wanted) : api("POST", "/rulesets", wanted);
}

// The owner may still push small commits straight to main; everyone else, and
// every token that is not the owner's, goes through a pull request.
const owner = [{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" }];

const results = [
  step("main: no force push, no deletion, pull request with code owner review, Check must pass", () =>
    ruleset({
      name: "main",
      target: "branch",
      enforcement: "active",
      bypass_actors: owner,
      conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
      rules: [
        { type: "deletion" },
        { type: "non_fast_forward" },
        { type: "required_linear_history" },
        {
          type: "pull_request",
          parameters: {
            required_approving_review_count: 1,
            dismiss_stale_reviews_on_push: true,
            require_code_owner_review: true,
            require_last_push_approval: true,
            required_review_thread_resolution: true,
          },
        },
        {
          type: "required_status_checks",
          parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: "check" }] },
        },
      ],
    })),
  step("release tags (v*): only the owner makes them; nobody moves or deletes one", () =>
    ruleset({
      name: "release tags",
      target: "tag",
      enforcement: "active",
      bypass_actors: owner,
      conditions: { ref_name: { include: ["refs/tags/v*"], exclude: [] } },
      rules: [{ type: "creation" }, { type: "update" }, { type: "deletion" }, { type: "non_fast_forward" }],
    })),
  step("releases cannot be changed after they are published", () => api("PUT", "/immutable-releases")),
  step("CI token is read-only and cannot approve pull requests", () =>
    api("PUT", "/actions/permissions/workflow", { default_workflow_permissions: "read", can_approve_pull_request_reviews: false })),
  step("CI on a pull request from any outside contributor waits for the owner", () =>
    api("PUT", "/actions/permissions/fork-pr-contributor-approval", { approval_policy: "all_external_contributors" })),
  step("private vulnerability reports are on", () => api("PUT", "/private-vulnerability-reporting")),
  step("secret scanning with push protection, Dependabot alerts and fixes", () => {
    const scan = api("PATCH", "", {
      security_and_analysis: { secret_scanning: { status: "enabled" }, secret_scanning_push_protection: { status: "enabled" } },
    });
    const alerts = api("PUT", "/vulnerability-alerts");
    const fixes = api("PUT", "/automated-security-fixes");
    return [scan, alerts, fixes].find((answer) => !answer.ok) ?? scan;
  }),
  step("merged branches are deleted; no auto-merge", () => api("PATCH", "", { delete_branch_on_merge: true, allow_auto_merge: false })),
];

const missed = results.filter((ok) => !ok).length;
console.log(missed ? `\n${missed} not set. Most need the repository to be public; run this again after that.` : "\nAll set.");
process.exit(missed ? 1 : 0);
