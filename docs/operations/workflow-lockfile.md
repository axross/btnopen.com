# Workflow Lockfile

How the GitHub Actions lockfile,
[`.github/workflows/actions.lock`](../../.github/workflows/actions.lock), is kept
in step with the workflows: adding or bumping a reference, re-locking a moved
tag, reading a lockfile diff, and what the lockfile leaves unlocked. The rule it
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
5. **Re-lock moved refs.** `gh actions-lock --relock --no-onboard --no-narrow`
   advances every major tag that moved upstream to its new commit, onboards no
   workflow, and narrows no tag. Commit the result on its own branch so its diff
   is read as one change.
6. **Check.** `gh actions-lock --verify` exits 0 when every workflow agrees with
   the lockfile. [Actions Merge Checks](#the-verify-workflow) runs the same check
   on every change under `.github/workflows/` or `.github/actions/`.

**Bumping `github/gh-actions-lock` itself.** Its version is written in places no
tool keeps in step: the `uses:` line of
[`verify-actions-lock/action.yml`](../../.github/actions/verify-actions-lock/action.yml)
and the constant in its spec, the install command in the
[README](../../README.md), the vendor-documented ref in
[../conventions/security.md](../conventions/security.md), the install command
and the verify workflow's description on this page, and `actions.lock`. A bump
changes all of them together; search the repository for the old tag before
finishing. A Dependabot bump of the composite alone fails `npm run test:unit`
on the spec's constant until the rest follow in the same pull request.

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
they arrive by re-locking, which has no counterpart to Dependabot's three-day
cooldown, so a re-lock that adopts a release published the same week is read
with that in mind.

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
