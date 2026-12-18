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

// guards the report-actions-relock composite: it downloads the artifact that
// the relock-actions-lock composite uploads, only when something changed, and
// runs one script with the job's `github.token`, which appears once, in that
// step's `env`. it has no input for a token. it uses only a first-party action
// besides that script. a pull request can edit this spec, so it flags an
// accidental change only.
const name = "report-actions-relock";
const firstPartyActions = ["actions/download-artifact@v8"];
const callers = ["actions-relock"];
// the slowest shell test took about 25 seconds locally
const shellTestTimeout = 120_000;
const bashRunWords = 3;
const inlineExpression = /\$\{\{/;
const whitespace = /\s+/;
const headingMarks = /^#+/;
const notInAnchor = /[^\w\- ]/g;
const tokenOrSecret = /token|secret/i;
const tokenVariable = "GH_TOKEN";
const pipeSegment = /\|/;
const leadingCommand = /^(?:command\s+)?grep\s+/;
// an option that makes grep stop at its first match: -q, -m, --quiet, --silent, --max-count
const earlyExitOption = /^(?:-[a-zA-Z]*[qm]|--(?:quiet|silent|max-count))/;

const { load } = createRequire(import.meta.url)("js-yaml");

function loadYaml<T>(url: URL): T {
	return load(readFileSync(url, "utf8")) as T;
}

function expression(path: string) {
	return `\${{ ${path} }}`;
}

/**
 * The one step of a composite with the given name.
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

// the GitHub anchor of a Markdown heading
function slug(heading: string) {
	return heading
		.trim()
		.toLowerCase()
		.replace(notInAnchor, "")
		.replaceAll(" ", "-");
}

/**
 * The value of a `name=value` constant line in a script.
 * @throws When the script has no such line.
 */
function constant(script: string, constantName: string) {
	const match = script.match(new RegExp(`^${constantName}=(\\S+)$`, "m"));
	if (!match) {
		throw new Error(`no constant ${constantName}`);
	}
	return match[1];
}

const actionUrl = new URL("./action.yml", import.meta.url);
const text = readFileSync(actionUrl, "utf8");
const action = loadYaml<Action>(actionUrl);
const reportScript = new URL("./report-actions-relock.sh", import.meta.url);
const scriptText = readFileSync(reportScript, "utf8");
const upload = step(
	loadYaml<Action>(
		new URL("../relock-actions-lock/action.yml", import.meta.url),
	),
	"Upload Relock Result",
);
const download = step(action, "Download Relock Result");
const report = step(action, "Report Moved Action Refs");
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

// whether a pipe in the line feeds a grep given an early-exit option before
// its pattern
function pipesIntoEarlyExitGrep(line: string) {
	return line
		.split(pipeSegment)
		.slice(1)
		.some((segment) => {
			const command = segment.trim();
			if (!leadingCommand.test(command)) {
				return false;
			}
			const options: string[] = [];
			for (const word of command
				.replace(leadingCommand, "")
				.split(whitespace)) {
				if (word === "-e" || !word.startsWith("-")) {
					break;
				}
				options.push(word);
			}
			return options.some((option) => earlyExitOption.test(option));
		});
}

const testScript = new URL("./test-report-actions-relock.sh", import.meta.url);
const testScriptText = readFileSync(testScript, "utf8");

describe("report-actions-relock", () => {
	it("pipes into no grep that stops reading at its first match", () => {
		const earlyExits = [scriptText, testScriptText].flatMap((source) =>
			source.split("\n").filter(pipesIntoEarlyExitGrep),
		);

		expect(earlyExits).toEqual([]);
	});

	it("downloads the artifact that the relock composite uploads, only when something changed", () => {
		expect(action.runs.steps.map((candidate) => candidate.name)).toEqual([
			"Download Relock Result",
			"Report Moved Action Refs",
		]);
		// no artifact exists when nothing changed, so the composite downloads it only then
		expect(download.if).toBe("inputs.changed == 'true'");
		expect(download.uses).toBe("actions/download-artifact@v8");
		expect(download.with?.name).toBe(upload.with?.name);
		expect(download.with?.path).toBe(parseBashRun(report.run).argument);
	});

	it("runs only a first-party action and one script, under bash", () => {
		expect(
			action.runs.steps.flatMap((candidate) =>
				candidate.uses === undefined ? [] : [candidate.uses],
			),
		).toEqual(firstPartyActions);
		expect(report.shell).toBe("bash");
		expect(parseBashRun(report.run).path).toBe(
			'"$GITHUB_ACTION_PATH/report-actions-relock.sh"',
		);
	});

	it("has no token input and gives the job token to the report script and to nothing else", () => {
		expect(
			Object.keys(action.inputs ?? {}).filter((input) =>
				tokenOrSecret.test(input),
			),
		).toEqual([]);
		expect(text.split("github.token").length - 1).toBe(1);
		expect(report.env?.[tokenVariable]).toBe(expression("github.token"));
		expect(text).not.toContain("secrets.");
	});

	it("declares every variable that the report script reads, and maps each input into one", () => {
		expect(Object.keys(action.inputs ?? {})).toEqual([
			"changed",
			"propose-result",
			"propose-outcome",
			"propose-pull-request",
			"assignee",
		]);
		expect(action.inputs?.changed.required).toBe(true);
		expect(Object.keys(report.env ?? {}).sort()).toEqual(
			listEnv(reportScript).sort(),
		);
		for (const input of Object.keys(action.inputs ?? {})) {
			expect(
				report.env?.[input.toUpperCase().replaceAll("-", "_")],
				input,
			).toBe(expression(`inputs.${input}`));
		}
	});

	it("links only headings that exist in the document it names", () => {
		const document = constant(scriptText, "lockfile_document");
		const headings = readFileSync(
			new URL(`../../../${document}`, import.meta.url),
			"utf8",
		)
			.split("\n")
			.filter((line) => line.startsWith("#"))
			.map((line) => slug(line.replace(headingMarks, "")));

		expect(headings).toContain(constant(scriptText, "reading_anchor"));
		expect(headings).toContain(constant(scriptText, "token_anchor"));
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

	it(
		"passes its shell test",
		() => {
			const result = runShellTest(testScript);

			expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
		},
		shellTestTimeout,
	);
});
