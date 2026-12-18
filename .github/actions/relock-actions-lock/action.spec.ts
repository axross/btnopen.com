import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

interface Step {
	name?: string;
	id?: string;
	if?: string;
	uses?: string;
	shell?: string;
	run?: string;
	env?: Record<string, string>;
	with?: Record<string, unknown>;
}

interface Action {
	inputs?: Record<string, { required?: boolean }>;
	outputs?: Record<string, { value: string }>;
	runs: { steps: Step[] };
}

interface Workflow {
	jobs: Record<string, { steps?: Step[] }>;
}

// guards the relock-actions-lock composite: it relocks with the locked
// `github/gh-actions-lock` verify action, collects the result and uploads the
// relocked lockfile as the artifact that the propose and report composites
// read. it takes no input and holds no secret and no write token (the verify
// action reads with the job's read-only token). a pull request can edit this
// spec, so it flags an accidental change only.
const name = "relock-actions-lock";
const verifyAction = "github/gh-actions-lock@verify/v0.5.1";
const secret = "ACTIONS_RELOCK_GITHUB_TOKEN";
const callers = ["actions-relock"];
// the slowest shell test took about 25 seconds locally
const shellTestTimeout = 120_000;
const bashRunWords = 3;
const inlineExpression = /\$\{\{/;
const whitespace = /\s+/;

const { load } = createRequire(import.meta.url)("js-yaml");

function loadYaml<T>(url: URL): T {
	return load(readFileSync(url, "utf8")) as T;
}

function expression(path: string) {
	return `\${{ ${path} }}`;
}

/**
 * The one step of the composite with the given name.
 * @throws When no step or more than one step has the name.
 */
function step(subject: Action, stepName: string): Step {
	const matches = subject.runs.steps.filter(
		(candidate) => candidate.name === stepName,
	);
	if (matches.length !== 1) {
		throw new Error(`expected exactly one step named "${stepName}"`);
	}
	return matches[0];
}

/**
 * The script path and the one argument of a `run:` that is a single
 * `bash <path> <directory>` line.
 * @throws When the line has another shape.
 */
function parseBashRun(run: string | undefined) {
	const words = (run ?? "").trim().split(whitespace);
	if (words.length !== bashRunWords || words[0] !== "bash") {
		throw new Error(`run is not "bash <script> <directory>": ${run}`);
	}
	return { path: words[1], argument: words[2] };
}

/**
 * The names a script prints for `--list-env`.
 * @throws When the script fails.
 */
function listEnv(script: URL): string[] {
	const result = spawnSync("bash", [fileURLToPath(script), "--list-env"], {
		encoding: "utf8",
	});
	if (result.status !== 0) {
		throw new Error(`--list-env failed: ${result.stderr}`);
	}
	return result.stdout.split("\n").filter(Boolean);
}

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

const actionUrl = new URL("./action.yml", import.meta.url);
const text = readFileSync(actionUrl, "utf8");
const action = loadYaml<Action>(actionUrl);
const collectScript = new URL("./collect-actions-relock.sh", import.meta.url);
const calls = callers.flatMap((workflow) =>
	Object.values(
		loadYaml<Workflow>(
			new URL(`../../workflows/${workflow}.yaml`, import.meta.url),
		).jobs,
	).flatMap((job) =>
		(job.steps ?? []).filter(
			(candidate) => candidate.uses === `$/.github/actions/${name}`,
		),
	),
);

describe("relock-actions-lock", () => {
	it("relocks with the locked verify action, with no onboarding and no narrowing", () => {
		expect(action.runs.steps.map((candidate) => candidate.name)).toEqual([
			"Relock Workflow Dependencies",
			"Collect Relock Result",
			"Upload Relock Result",
		]);
		expect(action.runs.steps[0]).toEqual({
			name: "Relock Workflow Dependencies",
			uses: verifyAction,
			with: { args: "--relock --no-onboard --no-narrow" },
		});
	});

	it("takes no input and contains no secret and no token", () => {
		expect(action.inputs).toBeUndefined();
		expect(text).not.toContain("secrets.");
		expect(text).not.toContain("github.token");
		expect(text).not.toContain(secret);
	});

	it("hands the relocked lockfile over as one artifact, only when something changed, and outputs whether it did", () => {
		const collect = step(action, "Collect Relock Result");
		const upload = step(action, "Upload Relock Result");

		expect(collect.id).toBe("collect");
		expect(parseBashRun(collect.run).path).toBe(
			'"$GITHUB_ACTION_PATH/collect-actions-relock.sh"',
		);
		expect(upload.if).toBe("steps.collect.outputs.changed == 'true'");
		expect(upload.uses).toBe("actions/upload-artifact@v7");
		expect(upload.with?.name).toBe("actions-relock");
		expect(upload.with?.path).toBe(parseBashRun(collect.run).argument);
		expect(upload.with?.["if-no-files-found"]).toBe("error");
		// a re-run of the jobs after a failed propose uploads under the same name again
		expect(upload.with?.overwrite).toBe(true);
		expect(Object.keys(action.outputs ?? {})).toEqual(["changed"]);
		expect(action.outputs?.changed.value).toBe(
			expression("steps.collect.outputs.changed"),
		);
	});

	it("declares every variable that the collect script reads, and runs it under bash", () => {
		const collect = step(action, "Collect Relock Result");

		expect(collect.shell).toBe("bash");
		expect(Object.keys(collect.env ?? {}).sort()).toEqual(
			listEnv(collectScript).sort(),
		);
	});

	it("puts every input in env, never in a run line", () => {
		for (const candidate of action.runs.steps) {
			expect(candidate.run ?? "", candidate.name).not.toMatch(inlineExpression);
		}
	});

	it("is called by a workflow that passes only declared inputs and every required one", () => {
		expect(calls.length).toBeGreaterThan(0);
		for (const call of calls) {
			for (const input of Object.keys(call.with ?? {})) {
				expect(Object.keys(action.inputs ?? {})).toContain(input);
			}
			for (const [input, declaration] of Object.entries(action.inputs ?? {})) {
				if (declaration.required) {
					expect(Object.keys(call.with ?? {})).toContain(input);
				}
			}
		}
	});

	it.each(["test-actions-relock-lib.sh", "test-collect-actions-relock.sh"])(
		"passes its shell test %s",
		(script) => {
			const result = runShellTest(new URL(`./${script}`, import.meta.url));

			expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
		},
		shellTestTimeout,
	);
});
