import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface Step {
	id?: string;
	uses?: string;
	with: Record<string, string | boolean>;
	env: Record<string, string>;
	run?: string;
}

const { load } = createRequire(import.meta.url)("js-yaml");
const workflow = load(
	readFileSync(new URL("./claude-review.yaml", import.meta.url), "utf8"),
) as {
	on: unknown;
	concurrency?: unknown;
	jobs: {
		review: {
			if: string;
			concurrency: unknown;
			permissions: unknown;
			env: Record<string, string>;
			steps: Step[];
		};
	};
};
const job = workflow.jobs.review;
const checkout = job.steps.find((step) => step.id === "checkout");
const targetIndex = job.steps.findIndex((step) => step.id === "target");
const target = job.steps[targetIndex];
const actionIndex = job.steps.findIndex((step) =>
	step.uses?.startsWith("anthropics/claude-code-action@"),
);
const action = job.steps[actionIndex];
const shaLength = 40;
const pull = {
	number: 17,
	base: { ref: "main", sha: "a".repeat(shaLength) },
	head: { sha: "b".repeat(shaLength) },
};

function expression(path: string) {
	return `\${{ ${path} }}`;
}

/**
 * Run only the target check with synthetic GitHub responses and one optional absent file.
 * @throws If the workflow has no target check.
 */
function verifyTarget(response: typeof pull, missing = "", curlExit = 0) {
	if (!target?.run) {
		throw new Error("Missing target check");
	}
	const script = `
        PR_NUMBER=${pull.number} CHECKOUT_SHA=${pull.base.sha} REVIEW_BRANCH=${pull.base.ref}
        GITHUB_API_URL=https://api.invalid GITHUB_REPOSITORY=example/repo GITHUB_OUTPUT=$3
        missing=$1 curlExit=$2
        test() { [[ "$2" != "$missing" ]] && builtin test "$@"; }
        curl() {
            [[ "\${!#}" == "https://api.invalid/repos/example/repo/pulls/$PR_NUMBER" ]] || exit 1
            cat
            return "$curlExit"
        }
        ${target.run}
    `;
	const directory = mkdtempSync(join(tmpdir(), "claude-review-"));
	try {
		const output = join(directory, "output");
		writeFileSync(output, "");
		const { status, stderr } = spawnSync(
			"bash",
			["-c", script, "target", missing, String(curlExit), output],
			{ encoding: "utf8", input: JSON.stringify(response) },
		);
		return { status, stderr, output: readFileSync(output, "utf8") };
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

describe("Claude CI review", () => {
	it("only lets trusted PR requests supersede a review on the same PR", () => {
		expect(workflow.on).toHaveProperty("issue_comment.types", ["created"]);
		expect(workflow.concurrency).toBeUndefined();
		expect(job.if.replace(/\s+/g, " ")).toBe(
			"github.event.issue.pull_request && contains(github.event.comment.body, '@claude review') && " +
				"(github.event.comment.author_association == 'OWNER' || github.event.comment.author_association == 'MEMBER' || github.event.comment.author_association == 'COLLABORATOR')",
		);
		expect(job.concurrency).toEqual({
			group: `claude-review-${expression("github.event.issue.number")}`,
			"cancel-in-progress": true,
		});
	});

	it("checks the default branch before using it for configuration", () => {
		expect(job.env.REVIEW_BRANCH).toBe(
			expression("github.event.repository.default_branch"),
		);
		expect(checkout?.with).toMatchObject({
			ref: `refs/heads/${expression("env.REVIEW_BRANCH")}`,
			"persist-credentials": false,
		});
		expect(target.env.PR_NUMBER).toBe(expression("github.event.issue.number"));
		expect(target.env.CHECKOUT_SHA).toBe(
			expression("steps.checkout.outputs.commit"),
		);
		expect(action?.with.base_branch).toBe(expression("env.REVIEW_BRANCH"));
		expect(targetIndex).toBeLessThan(actionIndex);
	});

	it("publishes the verified head when the target matches", () => {
		const result = verifyTarget(pull);
		expect(result.status, result.stderr).toBe(0);
		expect(result.output.trim()).toBe(`head=${pull.head.sha}`);
	});

	it.each([
		["wrong PR", { ...pull, number: 18 }],
		["wrong branch", { ...pull, base: { ...pull.base, ref: "other" } }],
		["wrong base", { ...pull, base: { ...pull.base, sha: pull.head.sha } }],
		["invalid head", { ...pull, head: { sha: "invalid" } }],
	] as const)("rejects a response with %s", (_, response) => {
		const result = verifyTarget(response);
		expect(result.status).toBeGreaterThan(0);
		expect(result.stderr).toContain("Cannot verify");
	});

	it("fails when the lookup fails even after returning valid data", () => {
		const curlFailure = 22;
		expect(verifyTarget(pull, "", curlFailure).status).toBe(curlFailure);
	});

	it.each([
		".claude/skills/professional-behavior/SKILL.md",
		".claude/skills/software-development/SKILL.md",
		".claude/skills/code-review/SKILL.md",
		".claude/skills/code-review/references/scoping.md",
	])("stops without %s", (missing) => {
		const result = verifyTarget(pull, missing);
		expect(result.status).toBeGreaterThan(0);
		expect(result.stderr).toContain(
			`Missing review instructions in ${missing}`,
		);
	});

	it("limits the job token and shell grants to review operations", () => {
		expect(job.permissions).toEqual({ contents: "read", "id-token": "write" });
		expect(action?.with).not.toHaveProperty("github_token");
		const args = String(action?.with.claude_args);
		expect(args).toContain("--permission-mode dontAsk");
		expect(args.match(/--allowedTools "[^"]+"/g)).toEqual([
			'--allowedTools "mcp__github_inline_comment__create_inline_comment,Read,Grep,Glob,Bash(gh pr view:*),Bash(gh pr diff:*),Bash(gh pr comment:*)"',
		]);
		expect(args).toContain("Bash(gh pr comment *--body-file*)");
		expect(args).toContain("Bash(gh pr comment *-F*)");
		expect(args).toContain("Bash(gh pr comment *--attach*)");
	});

	it("assigns the official plugin to publish synchronously on the requested PR", () => {
		expect(action.with.plugin_marketplaces).toBe(
			"https://github.com/anthropics/claude-code.git",
		);
		expect(action.with.classify_inline_comments).toBe("false");
		expect(action.with).toMatchObject({
			plugins: "code-review@claude-code-plugins",
			prompt: `/code-review:code-review https://github.com/${expression("github.repository")}/pull/${expression("github.event.issue.number")} --comment`,
		});
		const args = action?.with.claude_args;
		expect(args).toContain(expression("steps.target.outputs.head"));
		expect(args).toContain("synchronously");
		expect(args).toContain("CLAUDE.md, REVIEW.md and applicable Agent Skills");
		expect(args).toContain("full diff");
		expect(args).toContain("PR-body acceptance criterion");
	});
});
