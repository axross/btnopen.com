import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflowConcurrency = /^concurrency:/m;
const workflow = readFileSync(
	new URL("./claude-review.yaml", import.meta.url),
	"utf8",
).replace(/^ *#.*$/gm, "");

function expression(path: string) {
	return `\${{ ${path} }}`;
}

describe("Claude CI review", () => {
	it("only lets trusted PR requests supersede a review on the same PR", () => {
		expect(workflow).toContain("issue_comment:\n    types: [created]");
		expect(workflow).not.toMatch(workflowConcurrency);
		expect(workflow.replace(/\s+/g, " ")).toContain(
			"if: >- github.event.issue.pull_request && contains(github.event.comment.body, '@claude review') && " +
				"(github.event.comment.author_association == 'OWNER' || github.event.comment.author_association == 'MEMBER' || github.event.comment.author_association == 'COLLABORATOR') " +
				`concurrency: group: claude-review-${expression("github.event.issue.number")} cancel-in-progress: true`,
		);
	});

	it("uses the verified default branch for checkout and configuration", () => {
		expect(workflow).toContain(
			`REVIEW_BRANCH: ${expression("github.event.repository.default_branch")}`,
		);
		expect(workflow).toContain(
			`ref: refs/heads/${expression("env.REVIEW_BRANCH")}`,
		);
		expect(workflow).toContain(
			`base_branch: ${expression("env.REVIEW_BRANCH")}`,
		);
		expect(workflow).toContain(
			`CHECKOUT_SHA: ${expression("steps.checkout.outputs.commit")}`,
		);
		expect(workflow).toContain(
			".[0].number == $pr and .[0].base.ref == $branch",
		);
		expect(workflow).toContain(".[0].base.sha == $checkout");
		expect(workflow).toContain(
			`head ${expression("steps.target.outputs.head")}`,
		);
	});

	it("limits the job token and shell grants to review operations", () => {
		expect(workflow).toContain(
			"permissions:\n      contents: read\n      id-token: write\n    env:",
		);
		expect(workflow).toContain("persist-credentials: false");
		expect(workflow).not.toContain("github_token:");
		expect(workflow).toContain("--permission-mode dontAsk");
		expect(workflow.match(/--allowedTools .+/g)).toEqual([
			'--allowedTools "mcp__github_inline_comment__create_inline_comment,Read,Grep,Glob,Bash(gh pr view:*),Bash(gh pr diff:*),Bash(gh pr comment:*)"',
		]);
		expect(workflow).toContain("Bash(gh pr comment *--body-file*)");
		expect(workflow).toContain("Bash(gh pr comment *-F*)");
		expect(workflow).toContain("Bash(gh pr comment *--attach*)");
	});

	it("assigns the official plugin to publish synchronously on the requested PR", () => {
		expect(workflow).toContain(
			'plugin_marketplaces: "https://github.com/anthropics/claude-code.git"',
		);
		expect(workflow).toContain('plugins: "code-review@claude-code-plugins"');
		expect(workflow).toContain(
			`prompt: "/code-review:code-review https://github.com/${expression("github.repository")}/pull/${expression("github.event.issue.number")} --comment"`,
		);
		expect(workflow).toContain('classify_inline_comments: "false"');
		expect(workflow).toContain("synchronously");
		expect(workflow).toContain(
			"CLAUDE.md, REVIEW.md and applicable Agent Skills",
		);
		expect(workflow).toContain("full diff");
		expect(workflow).toContain("PR-body acceptance criterion");
	});
});
