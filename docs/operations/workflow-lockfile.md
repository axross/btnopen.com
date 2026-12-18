# Workflow Lockfile

How the GitHub Actions lockfile,
[`.github/workflows/actions.lock`](../../.github/workflows/actions.lock), is kept
in step with the workflows: adding or bumping a reference, re-locking a moved
tag, reading a lockfile diff, what the lockfile leaves unlocked, and the two
workflows that check it. The rule it
serves is the CI supply-chain section of
[../conventions/security.md](../conventions/security.md).

## What the Lockfile Records

`actions.lock` lists, for each workflow, every action reference it reaches, and
for each reference its `ref`, the `commit` that ref resolved to, and the owner
and repository IDs. A composite action under `.github/actions/` cannot carry a
lockfile of its own, so each workflow that calls one records the references
inside it. An action that pins its own dependencies adds them as transitive
entries keyed by commit, such as `oven-sh/setup-bun` under
`anthropics/claude-code-action@v1`.

The runner reads the lockfile at "Set up job", which prints "Using locked action
versions from the workflow's lockfile" when it applies and, for a workflow that
has entries, rejects a reference that has none. That the locked commit is what runs after a tag moves rests
on GitHub's documentation
([Workflow dependency lockfiles](https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles)),
not on an observation made here.

## Adding, Bumping, and Re-locking

Install the GitHub CLI extension once, at the version the verify action uses:
`gh extension install github/gh-actions-lock --pin v0.5.1`. Cloud sessions do
not install it, so these procedures run on a maintainer's machine.

1. **Add or bump a reference.** Edit the `uses:` line, then run
   `gh actions-lock --no-narrow <workflow path>...` with the path of every
   workflow that reaches it, through a composite action included. Without
   `--no-narrow` the tool rewrites a newly locked major tag to the highest full
   release tag.
   Without paths it onboards every workflow.
2. **Add a workflow.** Lock it in the same change. A workflow with no entry fails
   `--verify` and runs unlocked.
3. **Remove or rename a workflow.** Run `gh actions-lock --no-narrow` without
   paths in the same change: only a full-directory run prunes the old entry, and
   `--verify` fails on the stale one.
4. **Edit a composite action.** The same change MUST re-lock every workflow that
   calls it, with the path-scoped command above.
5. **Re-lock moved refs.** [Actions Relock](#the-relock-workflow) reports moved
   tags every week. `gh actions-lock --relock --no-onboard --no-narrow` advances
   every major tag that moved upstream to its new commit, onboards no workflow,
   and narrows no tag. Commit the result on its own branch so its diff is read
   as one change; with the optional token the workflow opens that pull request
   itself.
6. **Check.** `gh actions-lock --verify` exits 0 when every workflow agrees with
   the lockfile. [Actions Merge Checks](#the-verify-workflow) runs the same check
   on every change under `.github/workflows/` or `.github/actions/`.

**Bumping `github/gh-actions-lock` itself.** Its version is written in places no
tool keeps in step: the `uses:` line of
[`verify-actions-lock/action.yml`](../../.github/actions/verify-actions-lock/action.yml)
and the constant in its spec, the same `uses:` line of
[`relock-actions-lock/action.yml`](../../.github/actions/relock-actions-lock/action.yml)
and the constant in its spec, the install command in the
[README](../../README.md), the vendor-documented ref in
[../conventions/security.md](../conventions/security.md), the install command
and the verify and relock workflows' descriptions on this page, and
`actions.lock`. A bump changes all of them together; search the repository for
the old tag before finishing. A Dependabot bump of the composite alone fails
`npm run test:unit` on the spec's constant until the rest follow in the same
pull request.

### Reading a lockfile diff

A lockfile diff is a change to the code CI runs, so it MUST be read before it
merges, whatever opened it: a Dependabot pull request, a re-lock, or a hand
edit of a `uses:` line. A posted review leaves lockfiles out, so the maintainer
does this reading. For each changed `commit`, open the upstream comparison
(`https://github.com/<owner>/<repo>/compare/<old>...<new>`) and read what the
advance changes in the action's handling of tokens, secrets, network access and
downloads, and whether it adds a dependency.

- An advance of `anthropics/claude-code-action` MUST also be read for changes in
  tool access and publication, as
  [How Claude CI uses the trusted target](../conventions/security.md#how-claude-ci-uses-the-trusted-target)
  requires, and the first Claude review after it merges verifies the new commit
  as [Verify a Claude CI review](./development-workflow.md#verify-a-claude-ci-review)
  sets out.
- An advance of an action in a job that holds a write token or a secret —
  `peter-evans/create-pull-request` in the end-to-end job is one — that changes
  how the action handles that token goes to the maintainer before it merges.
- `--verify` does not flag a tag that moved backwards to an older commit. Read
  the direction of each comparison as well as its content.

## Dependabot

Dependabot's `github-actions` updates
([`.github/dependabot.yml`](../../.github/dependabot.yml), monthly) raise the
major tag a workflow names. GitHub documents that Dependabot regenerates the
matching lockfile entry in the same pull request, so its pull request carries
the lockfile diff to read. Moves within a major tag do not come from Dependabot;
they arrive by re-locking, which [Actions Relock](#the-relock-workflow) prompts
every week. A re-lock has no counterpart to Dependabot's three-day cooldown, so
one that adopts a release published the same week is read with that in mind.

The configuration lists `/.github/actions/*` beside `/`, but whether Dependabot
reads a nested `.github/actions/<name>/action.yml` is unverified. Until a
Dependabot pull request shows it, the references inside composite actions are
checked by hand from time to time.

## What Stays Unlocked

- **What an action downloads while it runs**: the Claude review's marketplace
  plugin, and the Vercel CLI and other tools a `run:` step installs. The verify
  action downloads its own release binary and checks it against the checksum
  list in the action before running it.
- **A reusable-workflow call** (`uses:` on a job). The repository makes none.
- **Container images** (`container:`, `services:`, `docker://`). The repository
  uses none.
- **Everything outside `.github/`**: npm packages are held by
  `package-lock.json`.

## The Verify Workflow

[`actions-merge-checks.yaml`](../../.github/workflows/actions-merge-checks.yaml)
(**Actions Merge Checks**) runs on a pull request or a push to `main` that changes
anything under `.github/workflows/` or `.github/actions/`, the lockfile
included. GitHub skips a path-filtered workflow when the only matching file lies
beyond the first 300 changed files. Its one job, **Verify Workflow Lockfile**,
has `contents: read`, checks out without keeping a credential, and runs the
[`verify-actions-lock`](../../.github/actions/verify-actions-lock/action.yml)
composite, whose one step is `github/gh-actions-lock@verify/v0.5.1` with its
default, unscoped `--verify`.

It fails when a `uses:` line has no entry, an entry does not match its line, an
entry is stale, or a locked commit no longer verifies upstream. A tag that moved
upstream is a warning, not a failure, so it never fails an unrelated pull
request. The check is advisory: no branch protection makes it required.

## The Relock Workflow

[`actions-relock.yaml`](../../.github/workflows/actions-relock.yaml)
(**Actions Relock**) notices tags that moved upstream. It runs every Friday at
17:00 UTC (`cron: '0 17 * * 5'`) and on demand
(`gh workflow run actions-relock.yaml`). Runs never overlap, because two reports seconds apart can open the same issue
twice: at most one run waits for the running one, and a newer run replaces it.
Each of its three jobs runs on `ubuntu-latest`, checks out without keeping a
credential, and runs one composite action from this repository:

- **Relock Workflow Dependencies** (`relock`, `contents: read`) runs
  `github/gh-actions-lock@verify/v0.5.1` with
  `--relock --no-onboard --no-narrow`, fails unless the lockfile is the only
  file that changed, and uploads the relocked lockfile as an artifact when it
  changed.
- **Propose Relock Pull Request** (`propose`, `contents: read`) runs only when
  the lockfile changed, and only with [the optional token](#the-optional-token)
  does anything: it commits the relocked lockfile on the branch
  `actions-relock` and opens or updates one pull request onto `main`. A run on
  another branch uses `actions-relock-<base key>` and targets that branch.
- **Report Moved Action Refs** (`report`, `contents: read` and `issues: write`)
  runs whenever `relock` succeeded, and keeps one issue up to date.

`propose` and `report` run only GitHub's actions and this repository's scripts.
Neither trusts the artifact: each accepts it only when it equals the checked-out
lockfile in everything but `commit:` values, and builds its own list of changes
from the two files.

### How the report issue behaves

- **Moved tags open one issue**, titled "Moved action refs in actions.lock",
  that lists each moved entry with its old and new commit and a link to the
  upstream comparison, and says what to do: review the relock pull request, or
  re-lock by hand as step 5 above sets out. A hidden marker line identifies the
  issue, so renaming it does not detach it.
- **A later run with the same moves** rewrites the body silently. **A run with
  different moves** also comments with the new list, because a body edit
  notifies nobody.
- **A run with no moves** comments and closes the issue as completed. After a
  relock pull request merges, the issue therefore stays open until the next
  run. A closed issue is never reopened; the next run that finds moves opens a
  new one.
- **A rejected lockfile**, one that changed in any way other than its commit
  values (an added or removed entry, a changed transitive entry keyed by its
  commit, a new format version), still updates the issue, which then says that
  the relocked lockfile failed validation and lists no entries, and the run
  fails. Re-lock by hand and read the whole diff.
- **A failed proposal**, typically an expired token, is stated in the issue with
  the manual steps.
- **A new issue is assigned** to the login in the repository variable
  `ACTIONS_RELOCK_ASSIGNEE`, or to the repository owner when it is unset. The
  login is assigned only when GitHub lists it as assignable; otherwise the run
  warns and leaves the issue unassigned. An update never assigns again, so an
  unassignment stands.
- **A run on another branch** reports in its own issue, whose title names that
  branch.

### The optional token

Without the repository secret `ACTIONS_RELOCK_GITHUB_TOKEN` the workflow only
reports. `GITHUB_TOKEN` cannot open the pull request itself: GitHub refuses a
push of a workflow file, the lockfile included, without the `workflows`
permission, which a job's token never has.

The secret, if created, is a fine-grained personal access token limited to this
repository with **Contents**, **Pull requests** and **Workflows** set to read
and write, beside the read-only **Metadata** every such token carries, and
nothing else. Because `main` has no branch protection, such a
token could also push to `main`; it reaches only the `propose` job's one script
step, in a job that runs no third-party action. A pull request it opens starts
Merge Checks, Actions Merge Checks and Preview Deploy as one a person pushes
does. Preview Deploy skips its deploy job for a change under `.github/` alone,
but its teardown job runs when the pull request closes, merged or not, with
`TURSO_API_TOKEN` and a token that can write issues and pull requests: closing
an unread proposal runs the moved commits of `actions/*` beside them. No third-party action runs there. Its
lockfile diff is read like any other before it merges.

### Schedule and manual runs

GitHub reads the cron in UTC, can delay a scheduled run or drop it at busy
times, and disables the schedule of a public repository after 60 days without
repository activity. A manual run is the fallback for each:
`gh workflow run actions-relock.yaml`, or **Run workflow** on the Actions tab. A
workflow GitHub has disabled is first re-enabled with
`gh workflow enable actions-relock.yaml`, which also restores its schedule. A
scheduled run's failure notice goes to the user who last changed the cron line.
