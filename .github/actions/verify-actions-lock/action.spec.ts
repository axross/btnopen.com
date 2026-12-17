import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

interface Step {
	name?: string;
	uses?: string;
	with?: Record<string, unknown>;
}

interface Action {
	inputs?: Record<string, { required?: boolean }>;
	runs: { steps: Step[] };
}

interface Workflow {
	jobs: Record<string, { steps?: Step[] }>;
}

// the vendor documents this full tag: the plain release tag still defaults to
// the previous release of the binary
const verifyAction = "github/gh-actions-lock@verify/v0.5.1";
const reference = "$/.github/actions/verify-actions-lock";
const callers = ["actions-merge-checks"];

const { load } = createRequire(import.meta.url)("js-yaml");

function loadYaml<T>(url: URL): T {
	return load(readFileSync(url, "utf8")) as T;
}

const action = loadYaml<Action>(new URL("./action.yml", import.meta.url));
const calls = callers.flatMap((name) =>
	Object.values(
		loadYaml<Workflow>(new URL(`../../workflows/${name}.yaml`, import.meta.url))
			.jobs,
	).flatMap((job) =>
		(job.steps ?? []).filter((step) => step.uses === reference),
	),
);

describe("verify-actions-lock", () => {
	it("runs only the locked verify action, with its default unscoped arguments", () => {
		// no `with` means the default `--verify`, which checks every workflow; a
		// path or a flag here would narrow it
		expect(action.runs.steps).toEqual([
			{ name: "Verify Lockfile", uses: verifyAction },
		]);
		expect(action.inputs).toBeUndefined();
	});

	it("is called by the verify workflow through a $/ reference without inputs", () => {
		expect(calls.length).toBeGreaterThan(0);
		for (const call of calls) {
			expect(call.with).toBeUndefined();
		}
	});
});
