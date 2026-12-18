import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// the same ceiling as the composites' shell tests, which are far slower
const shellTestTimeout = 120_000;

// runs a shell test without the GitHub Actions variables of the job that runs
// the unit tests, which would otherwise stand in for the ones each test sets
function runShellTest(script: URL) {
	return spawnSync(
		"bash",
		[
			"-c",
			'for v in $(compgen -e); do case $v in GITHUB_*|RUNNER_*|GH_*|ACTIONS_*) unset "$v";; esac; done; exec bash "$0"',
			fileURLToPath(script),
		],
		{ encoding: "utf8", timeout: shellTestTimeout },
	);
}

describe("ci-log.sh", () => {
	it(
		"passes its shell test",
		() => {
			const result = runShellTest(new URL("./test-ci-log.sh", import.meta.url));

			expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
		},
		shellTestTimeout,
	);
});
