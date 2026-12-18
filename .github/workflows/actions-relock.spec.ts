import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

interface Step {
	name?: string;
	uses?: string;
	with?: Record<string, unknown>;
}

interface Job {
	if?: string;
	needs?: string | string[];
	outputs?: Record<string, string>;
	permissions?: Record<string, string>;
	steps?: Step[];
}

interface Workflow {
	permissions?: Record<string, string>;
	jobs: Record<string, Job>;
}

interface Action {
	runs: { steps?: Step[] };
}

// the wiring of the two workflows that run gh-actions-lock: who holds which
// token, which checkout keeps a credential, where the optional secret goes, and
// which actions run beside a write token. each check returns its violations,
// so the negative cases below show it able to fail.
const { load } = createRequire(import.meta.url)("js-yaml");

function loadYaml<T>(url: URL): T {
	return load(readFileSync(url, "utf8")) as T;
}

function expression(path: string) {
	return `\${{ ${path} }}`;
}

const workflows = {
	"actions-relock": loadYaml<Workflow>(
		new URL("./actions-relock.yaml", import.meta.url),
	),
	"actions-merge-checks": loadYaml<Workflow>(
		new URL("./actions-merge-checks.yaml", import.meta.url),
	),
};

const readOnly = { contents: "read" };
const expectedPermissions: Record<
	keyof typeof workflows,
	{ workflow: Record<string, string>; jobs: Record<string, object> }
> = {
	"actions-relock": {
		workflow: readOnly,
		jobs: {
			relock: readOnly,
			propose: readOnly,
			report: { contents: "read", issues: "write" },
		},
	},
	"actions-merge-checks": {
		workflow: readOnly,
		jobs: { verify: readOnly },
	},
};

const secretExpression = expression("secrets.ACTIONS_RELOCK_GITHUB_TOKEN");
const proposeAction = "$/.github/actions/propose-actions-relock";
// the jobs that hold a write token or the secret. github/gh-actions-lock is
// third-party code here, like any action outside actions/*, so it is not allowed
// in them
const firstPartyJobs = ["propose", "report"];
const firstPartyUses = /^actions\/[^/@]+@|^\$\/\.github\/actions\//;
const missingPath = /^missing /;
const secretsReference = /\bsecrets\b/;

function permissionViolations(
	workflow: Workflow,
	expected: { workflow: Record<string, string>; jobs: Record<string, object> },
) {
	const violations: string[] = [];
	if (
		JSON.stringify(workflow.permissions) !== JSON.stringify(expected.workflow)
	) {
		violations.push("workflow permissions");
	}
	for (const [jobName, job] of Object.entries(workflow.jobs)) {
		if (
			JSON.stringify(job.permissions) !== JSON.stringify(expected.jobs[jobName])
		) {
			violations.push(`${jobName} permissions`);
		}
	}
	return violations;
}

function checkoutViolations(workflow: Workflow) {
	return Object.entries(workflow.jobs).flatMap(([jobName, job]) =>
		(job.steps ?? [])
			.filter((step) => step.uses?.startsWith("actions/checkout@"))
			.filter((step) => step.with?.["persist-credentials"] !== false)
			.map(() => `${jobName} checkout keeps its credentials`),
	);
}

// every path in a parsed document whose string value reads a secret
function secretPaths(value: unknown, path: string): string[] {
	if (typeof value === "string") {
		return secretsReference.test(value) ? [`${path}=${value}`] : [];
	}
	if (value && typeof value === "object") {
		return Object.entries(value).flatMap(([key, child]) =>
			secretPaths(child, `${path}.${key}`),
		);
	}
	return [];
}

function secretViolations(name: string, workflow: Workflow) {
	const propose = workflow.jobs.propose?.steps ?? [];
	const index = propose.findIndex((step) => step.uses === proposeAction);
	const allowed =
		name === "actions-relock"
			? [`.jobs.propose.steps.${index}.with.github-token=${secretExpression}`]
			: [];
	const found = secretPaths(workflow, "");
	return [
		...found.filter((path) => !allowed.includes(path)),
		...allowed
			.filter((path) => !found.includes(path))
			.map((path) => `missing ${path}`),
	];
}

// the steps of a job, and of each composite it calls from this repository
function reachedSteps(steps: Step[]): Step[] {
	return steps.flatMap((step) => {
		if (!step.uses?.startsWith("$/")) {
			return [step];
		}
		const composite = loadYaml<Action>(
			new URL(`../../${step.uses.slice(2)}/action.yml`, import.meta.url),
		);
		return [step, ...reachedSteps(composite.runs.steps ?? [])];
	});
}

function thirdPartyViolations(workflow: Workflow) {
	return firstPartyJobs.flatMap((jobName) =>
		reachedSteps(workflow.jobs[jobName]?.steps ?? [])
			.filter((step) => step.uses && !firstPartyUses.test(step.uses))
			.map((step) => `${jobName} runs ${step.uses}`),
	);
}

const relock = workflows["actions-relock"];

describe("the lockfile workflows", () => {
	it.each(Object.entries(workflows))(
		"%s grants each job only the permissions it needs",
		(name, workflow) => {
			expect(
				permissionViolations(
					workflow,
					expectedPermissions[name as keyof typeof workflows],
				),
			).toEqual([]);
		},
	);

	it.each(Object.entries(workflows))(
		"%s checks out without keeping a credential",
		(_name, workflow) => {
			expect(checkoutViolations(workflow)).toEqual([]);
		},
	);

	it.each(Object.entries(workflows))(
		"%s maps the optional secret only into the propose composite's input",
		(name, workflow) => {
			expect(secretViolations(name, workflow)).toEqual([]);
		},
	);

	it("runs only actions/* and this repository's composites in the jobs that hold a write token or the secret", () => {
		expect(thirdPartyViolations(relock)).toEqual([]);
	});

	it("chains propose and report to the relock job's outputs", () => {
		const { relock: relockJob, propose, report } = relock.jobs;
		const reportInputs = report.steps?.find((step) =>
			step.uses?.startsWith("$/.github/actions/report-actions-relock"),
		)?.with;

		expect(relockJob.outputs).toEqual({
			changed: expression("steps.relock.outputs.changed"),
		});
		expect(propose.needs).toBe("relock");
		expect(propose.if).toBe("needs.relock.outputs.changed == 'true'");
		expect(propose.outputs).toEqual({
			outcome: expression("steps.propose.outputs.outcome"),
			"pull-request": expression("steps.propose.outputs.pull-request"),
		});
		expect(report.needs).toEqual(["relock", "propose"]);
		expect(report.if).toBe(
			expression("!cancelled() && needs.relock.result == 'success'"),
		);
		expect(reportInputs).toEqual({
			changed: expression("needs.relock.outputs.changed"),
			"propose-result": expression("needs.propose.result"),
			"propose-outcome": expression("needs.propose.outputs.outcome"),
			"propose-pull-request": expression("needs.propose.outputs.pull-request"),
			assignee: expression("vars.ACTIONS_RELOCK_ASSIGNEE"),
		});
	});
});

describe("the lockfile workflow checks", () => {
	it("reject a job given a broader permission", () => {
		const changed = structuredClone(relock);
		changed.jobs.relock.permissions = { contents: "write" };

		expect(
			permissionViolations(changed, expectedPermissions["actions-relock"]),
		).toEqual(["relock permissions"]);
	});

	it("reject a checkout that keeps its credentials", () => {
		const changed = structuredClone(relock);
		const checkout = changed.jobs.report.steps?.find((step) =>
			step.uses?.startsWith("actions/checkout@"),
		);
		if (checkout?.with) {
			checkout.with["persist-credentials"] = true;
		}

		expect(checkoutViolations(changed)).toEqual([
			"report checkout keeps its credentials",
		]);
	});

	it("reject the secret mapped into another job", () => {
		const changed = structuredClone(relock);
		changed.jobs.relock.steps?.push({
			name: "Leak",
			uses: "$/.github/actions/relock-actions-lock",
			with: { token: secretExpression },
		});

		expect(secretViolations("actions-relock", changed)).toHaveLength(1);
	});

	it("reject the secret mapped away from the propose composite", () => {
		const changed = structuredClone(relock);
		const propose = changed.jobs.propose.steps?.find(
			(step) => step.uses === proposeAction,
		);
		if (propose?.with) {
			propose.with["github-token"] = "";
		}

		expect(secretViolations("actions-relock", changed)).toEqual([
			expect.stringMatching(missingPath),
		]);
	});

	it("reject the lockfile tool's action in the propose job", () => {
		const changed = structuredClone(relock);
		changed.jobs.propose.steps?.push({
			uses: "github/gh-actions-lock@verify/v0.5.1",
		});

		expect(thirdPartyViolations(changed)).toEqual([
			"propose runs github/gh-actions-lock@verify/v0.5.1",
		]);
	});

	it("reject a third-party action in the report job", () => {
		const changed = structuredClone(relock);
		changed.jobs.report.steps?.push({ uses: "someone/action@v1" });

		expect(thirdPartyViolations(changed)).toEqual([
			"report runs someone/action@v1",
		]);
	});
});
