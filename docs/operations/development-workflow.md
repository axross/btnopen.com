# Development Workflow

How a change gets from an idea to a merged pull request here.

Development in this repository is agent-assisted via
[Claude Code](https://claude.com/claude-code). The working agreement lives in
[`CLAUDE.md`](../../CLAUDE.md). It states how every session runs and defers the
detail to the skills under [`.claude/skills/`](../../.claude/skills/), which
agents find through their own frontmatter, and to the documents under `docs/`.
Another assistant reading this repository should treat `CLAUDE.md` as its working
agreement, the way the tool-agnostic [AGENTS.md](https://agents.md) convention
would otherwise signal.

Human and agent contributors follow the same loop — plan → implement →
self-review → verify → report — and changes made without an agent meet the same
bar: branch, implement, run the checks the [README](../../README.md) lists, open a
pull request, and get it reviewed before merge.

## Delivering a Unit of Work End-to-End

The change loop is the installed `loop-engineering` capability. It runs
model-invoked — there is no slash command — so describing the work is enough: a
GitHub issue, a pull request, or a free-form request drives from intake to a
merge-ready pull request in one continuing session.

1. **Plan** — reads the issue and its thread, asks the product and scope
   questions the spec leaves open, and rewrites the issue body into a reviewable
   plan with acceptance criteria. It then **pauses for approval**: nothing is
   built until you review the plan and say to continue.
2. **Code + verify** — implements on an agent-namespaced `claude/` branch, runs
   the checks the changed surface requires, and self-reviews the diff.
3. **Independent review** — opens a draft pull request and requests the CI
   reviewer, a separate bot session, so the code's author never certifies its own
   work.
4. **Address** — fixes review findings and CI failures, tying each resolved
   thread to the resolving commit, for up to eight rounds.
5. **Ready** — flips the pull request to ready once CI is green and the review is
   clean. Merging always stays a human decision.

The run pauses whenever it genuinely needs a human — an ambiguous requirement,
the plan approval, a judgment call on conflicting changes — and telling the
session to continue picks it back up where it stopped.

The policy a posted review applies is [`REVIEW.md`](../../REVIEW.md).

## Verify a Claude CI review

A completed round requires a successful [review job](../../.github/workflows/claude-review.yaml)
and identifiable [review output](../../REVIEW.md). The comment
workflow runs from the default branch. Changes to it take effect after merge.

Use the first authorized review after a workflow change merges to verify
the new settings. A lockfile change that advances
`anthropics/claude-code-action` counts as a workflow change, and the job log
of that review MUST show "Using locked action versions from the workflow's
lockfile". Check the Claude GitHub App's installed permissions for
both inline and top-level comments. Confirm the job used the new settings
and exchanged its OpenID Connect token for an App token. Compare the
commands and actual posts with the approved assignment. Verify each intended
post appeared on the assigned pull request before the job finished. If any
check fails or lacks evidence, leave the round incomplete and do not rely
on the new settings.

By default, the Claude Action skips pull requests from forks even on a
trusted request. If the job succeeds without a review, leave the round
incomplete.

Before requesting review, copy the approved criteria into **Acceptance
criteria** in the pull request body. Record the request time and pull request
number. Save the criteria and explicit scope with the target branch and both
commit IDs. A new trusted request on the same pull request cancels the
previous job.

Match the request to its `issue_comment` job. Check the logged pull
request number and target against the request. Compare both logged commits
with the saved and current values. The run's
`head_sha` refers to the default branch. Verify the checkout and the Action's
configuration restoration used that same trusted target. Check the history
for pushes and retargets since the request. Inspect edits to the criteria
and required scope.
An intervening change invalidates the round even if later reverted. If the
target branch advanced during restoration or the source is uncertain,
leave the round incomplete.

Read all pages of inline and top-level comments. Count only review output
from `claude[bot]` during that job and before any later request. Match each
inline's `original_commit_id` to the reviewed head. A standalone clean comment
must map uniquely to the same job. Exclude status messages and stale posts.

Keep the round incomplete for any ambiguous evidence or missing required
coverage. Only a successful job counts, even when another job left posts.
Require confirmed delivery of every finding. A failed or unconfirmed
inline blocks completion even if the remaining findings reached the thread.
A successful job alone cannot reveal silent omissions. Address all findings
under the usual change loop.

## Branches and Merging

A session MUST NOT push to the default branch. Work on a `claude/`-prefixed
branch and leave merging to the maintainer, @axross.

Every agent-authored GitHub comment MUST begin with the fixed marker line
`<!-- agent -->`, reused identically across every run and session, so a later run
can tell its own output from human input.

## Blog Post Authoring

Writing and editing blog post content — driving a post from an idea or outline to
a reviewed draft, and refining existing posts — is handled by a separate
agent-skills library that connects to this site through the Payload MCP server
and operates on drafts you review before publishing. This repository is the source
of truth for the content model those skills read and write — see
[../specs/content-authoring.md](../specs/content-authoring.md) — and keeps the
code-facing conventions here.
