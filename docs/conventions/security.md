# Security

Where environment access, an outbound fetch, a route handler's input, an upload,
and a GitHub Actions `uses:` entry are guarded here.

The OWASP-level discipline belongs to the installed application-security
capability. What follows is where each of those surfaces actually lives in this
repository and what already guards it.

## Environment Access

Each realm — the app under `app/`, Payload under `payload/` — reads runtime
configuration through one barrel: `app/(app)/_/runtime.ts` for the app,
`payload/helpers/runtime.ts` for Payload. A value belongs in its realm's barrel
however few modules consume it, and `clerkPublishableKey` — which has no
consumer outside `app/(app)/_/runtime.ts` at all — still lives there.

Two files inside those realms read `process.env` directly anyway. Each is an
exception bounded to a named list of variables rather than to the whole file:
`app/(app)/_/components/markdown.tsx` for `NODE_ENV`, and `payload/config.ts`
for the six the table names. The root `next.config.ts` and
`playwright.config.ts` and the modules under `e2e/` read directly for a
different reason — they have no barrel to read through — so they appear in the
table as well.

A deployment build needs all six of the values `payload/config.ts` reads, not
only the running server: that build reads the real database, rendering
`/sitemap.xml` and running the `onInit` seed against it. Both deploy pipelines
make the six available to the `vercel build` step;
[production-deployment.md](../operations/production-deployment.md) and
[preview-deployment.md](../operations/preview-deployment.md) make that a MUST
and own where each value comes from. None of the six is required for
`payload/config.ts` to resolve, though: `PAYLOAD_SECRET` falls back to
`"local"`, the two libSQL values to a local SQLite file, `BLOB_PAYLOAD_PREFIX`
to `""`, and the seed runs only when both `PAYLOAD_TEST_USER_*` values are set.
What a deployment build needs is their real values, not their presence. The six
are read at run time as well, since every server process that imports
`payload/config.ts` evaluates the same module.

Those six stay direct because nothing else in the Payload realm reads them:
routing them through the barrel would add six exports with one caller each.
Reader count is the history behind the list rather than a test to apply — the
list is closed at these six, and a seventh direct read here belongs in the
barrel whatever its reader count. `vercelBlobToken` is the value that went the
other way: `payload/config.ts` and `payload/helpers/image.ts` both read it, so
it lives in `payload/helpers/runtime.ts` and both import it from there.

The table below is the complete set of source files Biome lints that read
`process.env` outside an override — every one of them carries a directive naming
its reason. To check what a realm reads from the environment, look in two
places: that realm's barrel, and that realm's rows here.

| File | Why it may read `process.env` |
| --- | --- |
| `app/(app)/_/runtime.ts` | The app realm's sanctioned barrel, and the authoritative list of its own exports — `urlOrigin`, `vercelEnvironment`, `sentryDsn`, and `mixpanelToken` are four examples, not the whole set |
| `payload/helpers/runtime.ts` | The Payload realm's counterpart, exporting `urlOrigin` and `vercelBlobToken`. It exists so the realm never imports `app/`, and resolves the origin through the same `shared/url-origin.ts` the app barrel uses |
| `payload/config.ts` | `PAYLOAD_SECRET`, `LIBSQL_PAYLOAD_TURSO_DATABASE_URL`, `LIBSQL_PAYLOAD_TURSO_AUTH_TOKEN`, `BLOB_PAYLOAD_PREFIX`, `PAYLOAD_TEST_USER_EMAIL`, and `PAYLOAD_TEST_USER_PASSWORD` — the closed list a deployment build needs, read nowhere else in the Payload realm |
| `next.config.ts` | Config-time access to `CI`, `SENTRY_ORG`, `SENTRY_PROJECT`, `DEPLOYMENT_ID`, and `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` |
| `playwright.config.ts` | Test config-time access to `CI`, `PLAYWRIGHT_BASE_URL`, `PLAYWRIGHT_SERVER_MODE`, and `VERCEL_AUTOMATION_BYPASS_SECRET` |
| `app/(app)/_/components/markdown.tsx` | `NODE_ENV`, which no other source file reads — see below |
| `e2e/helpers/api/auth.ts`, `e2e/helpers/api/mcp.ts`, `e2e/tests/routes/posts/comments.test.ts` | Test credentials and env-driven gates, reaching the real environment on purpose |
| `e2e/helpers/api/clerk.ts` | The `+clerk_test` reader identity (`TEST_CLERK_READER_EMAIL`) the Clerk-authenticated comment tests sign in as; unset skips them rather than substituting an account |
| `e2e/global-setup.ts` | The Clerk availability gate (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`), read once before the suite runs so a credential-less run skips Clerk setup and stays green |

**`markdown.tsx` is the one component in that table, and it is deliberate.** It
compares `process.env.NODE_ENV` to `"development"` to decide whether to
`await import("react/jsx-dev-runtime")`. Routing that through `runtime.ts` would
defeat the branch: bundlers prune the dev-only import by substituting the literal
and eliminating dead code, which requires the comparison to be statically visible
at the call site. An imported boolean is opaque to that pass, so the dev runtime
would ship to production. That static-visibility requirement is why the rule
below is scoped to *runtime configuration* rather than to `process.env` as a
token.

Runtime configuration MUST therefore be read through `app/(app)/_/runtime.ts`
from any component, repository, helper, or route handler, and through
`payload/helpers/runtime.ts` from anything inside `payload/`. Two exceptions
stand, each bounded to the variables the table names for it. The six
`payload/config.ts` reads are one, so a seventh direct read there belongs in the
barrel like any other. The inline `process.env.NODE_ENV` comparison a bundler
must see literally to eliminate a branch, as
`app/(app)/_/components/markdown.tsx` has, is the other; it reaches `NODE_ENV`
and no further variable, because it is build-time substitution rather than
deployment configuration.

Any sanctioned direct `process.env` access MUST carry a `noProcessEnv`
suppression with a reason, in whichever of Biome's three forms fits the site: a
single-line `// biome-ignore lint/style/noProcessEnv:` above one access, as
`app/(app)/_/components/markdown.tsx` has; a file-wide
`// biome-ignore-all lint/style/noProcessEnv:`, as both barrels have; or a
`// biome-ignore-start` / `// biome-ignore-end` pair around a block, as
`payload/config.ts` has. Whichever form is used — not a config whitelist — is
what exempts every file in the table above, and it is the marker a review
looks for.

`noProcessEnv` MUST stay at `"error"` in `biome.jsonc`, so an unsanctioned
access fails `npm run lint` instead of scrolling past as a warning. That
severity is what makes the rule above literal rather than aspirational: every
file in the table passes on its directive alone, and deleting one fails the
check. The `off` overrides cover only `*.config.js`, `*.config.cjs`,
`e2e/reporters/*.ts`, `e2e/check-scenario-coverage.mjs`, and `scripts/*.mjs` —
no file in the table above. A `biome.jsonc` override that exempts a file under
`app/`, `payload/`, or `shared/` from `noProcessEnv` MUST NOT be added; the
directive-per-site rule is what keeps the sanctioned set enumerable.

A `PAYLOAD_SECRET` literal MUST NOT be assigned outside `payload/config.ts`, and
a `PAYLOAD_TEST_USER_PASSWORD` literal MUST NOT be written anywhere but
`.env.example`.

A new `NEXT_PUBLIC_*` variable MUST be treated as a publication decision, not a
typing convenience — everything prefixed ships to every visitor. Prefer exposing
a derived boolean or public identifier over the underlying value.

`CLERK_SECRET_KEY` MUST NOT be read from anywhere in this repository, and it
MUST NOT be added to a `runtime.ts` barrel to "complete" the pair.
`@clerk/nextjs` reads it from the environment itself; only its public
counterpart passes through `app/(app)/_/runtime.ts`, as `clerkPublishableKey`. A
file here reading the secret is a finding, not the missing half of a convention.

## Outbound Fetch and SSRF

`app/(app)/_/repositories/get-webembed-metadata.ts` performs an unauthenticated
fetch where the URL originates from a CMS-authored markdown link. That is the
principal SSRF surface here, and it is guarded in two paired modules rather than
by any filter upstream of it.

`assertFetchableUrl` in `app/(app)/_/repositories/webembed-host.ts` refuses
anything that is not `http:`/`https:`, refuses a `*.internal` hostname without
resolving it, then resolves the host through the OS resolver and refuses the fetch
when **any** resolved address falls in a reserved range — loopback, private,
link-local (including `169.254.169.254`), unique-local, CGNAT, benchmarking,
multicast, and the IPv6 NAT64 and 6to4 ranges, whose embedded IPv4 address
`net.BlockList` does not unwrap on its own. `fetchPermittedUrl` in
`webembed-fetch.ts` fetches with `redirect: "manual"` and runs that same guard
against every `Location` before the next request leaves, bounded at
`maxRedirectHops`. The deployment's own `urlOrigin` is the single permitted
exception, with no environment branch: locally that is a loopback origin, and on
preview and production it is a public host the range check would pass anyway.

Every outbound fetch of a CMS-authored URL MUST be routed through
`fetchPermittedUrl`, and `assertFetchableUrl` MUST keep running **per redirect
hop** rather than once at the start. Calling `fetch` directly on such a URL,
widening the permitted-origin exception beyond `urlOrigin`, or restoring
`redirect: "follow"` on that path is a finding — each one reopens the surface the
guard exists to close.

The `URL.canParse(href)` validation in `remarkEmbeds` (in
`app/(app)/_/helpers/markdown.ts`) and the `isHttpUrl` scheme check in
`app/(app)/_/components/embed.tsx` MUST NOT be removed. The guard does not
replace them: they sit upstream of it, keeping a malformed URL out of the
directive and a `javascript:` URL out of a rendered anchor, which is a different
sink from the outbound fetch.

**What the guard does not close.** The address is validated by this resolver and
then `fetch` resolves the name again to open the connection, so a name whose
records change between those two moments can still land on a private address.
Closing that needs the socket pinned to the validated IP, which needs an `undici`
dispatcher and therefore a new dependency; it was weighed and deliberately left
out in [#220](https://github.com/axross/btnopen.com/issues/220). Treat the guard
as the standard mitigation for this class, not a complete one — and do not report
the gap as an oversight.

**Why the two avatar hosts are whole-origin.** `https://img.clerk.com/**` and
`https://avatars.githubusercontent.com/**` are the one `images.remotePatterns`
pair without a path scope, and the reason is that no path scope is pinnable
rather than that none was attempted. A comment row stores Clerk's `imageUrl`
verbatim and renders it through `next/image`, so the pattern gates a string this
repository never constructs or parses. Clerk's image-optimization guide documents
the query parameters for `img.clerk.com` and not its path structure, so any prefix
would be pinned to an undocumented, vendor-controlled shape that can change
without a release note — and a mismatch surfaces as a broken avatar at runtime,
not as a build failure. Nothing here produces an `avatars.githubusercontent.com`
URL either: that entry exists to accept a Clerk-returned URL pointing at GitHub's
host, and the e2e avatar fixtures are local. Narrow them once Clerk documents a
stable prefix, or once this repository constructs the URL itself.

Every `next.config.ts` `images.remotePatterns` entry MUST stay scoped to a single
origin, and prefer a path scope within it. Of the four existing entries,
`http://localhost:3000/api/**` and `https://cdn.hashnode.com/res/hashnode/**` are
the pattern to copy; the two avatar hosts are whole-origin for the reason above,
and MUST NOT be narrowed on the strength of an observed URL. A wildcard hostname
(`**`) is never acceptable.

An OG image route (`thumbnail.png`, or a future `route.tsx`) MUST NOT be allowed
to accept a `src` query parameter that flows into `fetch(src)` without an
allowlist; this is the canonical Next.js OG-image SSRF shape.

`sitemap.ts` and `robots.ts` MUST keep fetching only Payload data through the
repository layer, never an unbounded fetch to a CMS-controlled URL.

## Cross-Site Request Forgery

A `route.ts` mutation handler MUST check `Origin` or `Sec-Fetch-Site`, through
`isSameSiteRequest` from `app/(app)/_/helpers/request-origin.ts`. Even an
idempotent endpoint such as `posts/caches` `DELETE` can be abused — here, to
flush caches.

A mutation handler that acts on an authenticated user's behalf MUST additionally
carry a double-submit token, as `app/(app)/_/helpers/comment-csrf.ts` does for
the comment write path. That helper is this repository's worked CSRF example:
`GET .../comments/token` mints a token, returns it in the body, and pins it in an
`HttpOnly`, `SameSite=Strict` cookie; the `POST` handler accepts the write only
when the header matches the cookie, compared in constant time. Reuse it rather
than writing a second token scheme.

`app/(payload)/` MUST NOT be treated as in scope for this lens.
`isSameSiteRequest` and the double-submit helper are for handlers this repository
writes; the Payload realm's routes are mounted by Payload and are not ours to
wrap. What protects them is **the auth cookie's `SameSite=Lax` default**, which
keeps a cross-site `POST` from carrying a session at all — not Payload's `csrf`
allowlist, which enforces nothing here. That option defaults to `[]`, gains
`serverURL` only when one is configured, and `payload/config.ts` configures none;
`extractJWT`'s cookie strategy accepts the session cookie whenever
`payload.config.csrf.length === 0`, whatever `Origin` says. Verified against the
installed `payload` 3.87.1, in `dist/auth/extractJWT.js`,
`dist/config/defaults.js`, `dist/config/sanitize.js`, and
`dist/collections/config/defaults.js`.

That basis MUST be re-derived before adding a Payload collection `endpoints`
entry that mutates, rather than assuming the allowlist covers it. `SameSite=Lax`
exempts top-level `GET` navigations, so a mutating endpoint reachable by `GET`
would not be covered by it — the rotation endpoint at
`POST /api/blog-posts/:id/rotate-share-token` is `POST`-only for that reason as
well as its own. Populating `csrf` would be a global posture change across every
Payload route and belongs to its own decision, not to whichever change first
notices this.

## Input Validation

Everything crossing into the app from a URL, a request body, or an upload is
attacker-controlled until something proves otherwise, and the proof has to run
before the value is used rather than after.

A `searchParams` flag MUST be compared by value, not truthiness —
`params.draft === "true"`, as `app/(app)/(index)/page.tsx` and
`app/(app)/posts/[slug]/page.tsx` do. A truthy check treats `?draft=false` as
enabled. That comparison MUST happen at the route boundary rather than in the
data layer. `app/(app)/_/repositories/get-blog-post.ts` takes `draft` as an
already-parsed `boolean`, so a repository re-parsing a query string is a sign the
boundary leaked.

`request.json()`, `request.formData()`, or `request.url` in a `route.ts` handler
MUST be validated with a Zod schema or equivalent runtime check before use.
`CommentSubmission` from `shared/comments.ts`, parsed in the comment write path,
is the worked example — it is what bounds the only body a member of the public
can send this application.

Payload documents MUST be parsed through the matching schema in
`shared/payload-types.ts` before being returned from a route handler or server
action; returning them directly leaks fields the consumer never requested,
including draft-only ones.

Attribute values in a new custom MDAST directive MUST be validated, as
`remarkEmbeds` does with `URL.canParse(href)`.

Uploaded filenames in a new upload collection MUST be sanitized by adding
`createUploadFilenameHook(<collection label>)` from
`payload/helpers/upload-filename.ts` to its `beforeOperation` hooks. It rewrites
`req.file.name` to `${uuid}.${ext}`; reuse it rather than copying the body, so
the sanitization keeps one definition to audit.

## CI Workflow Supply Chain

A `uses:` entry is someone else's code running in a job that holds this
repository's tokens. Every reference names a major tag, and
[`.github/workflows/actions.lock`](../../.github/workflows/actions.lock) fixes
the commit each tag runs, the way `package-lock.json` fixes what an npm range
resolved to. That is one rule, with no per-action exception.

The exposure is per **job**, not per repository. `peter-evans/create-pull-request`
runs in `check-and-deploy.yaml`'s `e2e-tests` job, whose `GITHUB_TOKEN` carries
`contents: write` — and `actions/checkout` persists that token into `.git/config`,
so every later step in the job can read it. A push to `main` is what starts the
production deploy, which makes that token, rather than any deployment credential,
the escalation worth closing. `anthropics/claude-code-action` runs in
`claude-review.yaml` beside `CLAUDE_CODE_OAUTH_TOKEN` and
`CLAUDE_OTEL_EXPORTER_OTLP_HEADERS`. `github/gh-actions-lock` runs in
`actions-merge-checks.yaml`'s `verify` job and `actions-relock.yaml`'s `relock`
job, each of which holds only `contents: read` and a checkout that keeps no
credential. The relock workflow's write access sits in the jobs that run only
GitHub's actions and this repository's scripts: `report` holds `issues: write`,
and `propose` is the only job that reads the optional
`ACTIONS_RELOCK_GITHUB_TOKEN`, which reaches one script step. A spec beside the
workflow asserts this wiring. No third-party action shares a job with
`VERCEL_TOKEN`, `LIBSQL_PAYLOAD_TURSO_AUTH_TOKEN`,
`BLOB_PAYLOAD_READ_WRITE_TOKEN`, or `TURSO_API_TOKEN`: every job holding those
runs `actions/*` exclusively, and that separation is worth preserving on its own.

The installed application-security capability's supply-chain reference covers
the dependency manifest and its lockfile and names no CI surface, so what
follows is this repository's own convention, decided in
[#271](https://github.com/axross/btnopen.com/issues/271). How to add, bump,
re-lock and read a lockfile diff is in
[../operations/workflow-lockfile.md](../operations/workflow-lockfile.md).

- A reference to an action in another repository MUST name a major tag
  (`actions/checkout@v7`, `anthropics/claude-code-action@v1`), or the exact ref
  the vendor documents where a major tag would run the wrong release:
  `github/gh-actions-lock@verify/v0.5.1`, because its plain release tag still
  defaults to the previous release.
- A reference MUST NOT name a commit SHA. The lockfile fixes the commit, and a
  SHA in a workflow is one no re-lock moves.
- A reference to this repository's own composite action MUST be
  `$/.github/actions/<name>`, never `./.github/actions/<name>`. The lockfile
  tool never follows a `./` reference, while `$/` resolves to this repository at
  the commit the workflow runs from, so the actions that composite uses are
  locked too.
- Every workflow under `.github/workflows/` MUST have an entry in the lockfile,
  and the lockfile MUST be generated by `gh actions-lock`, never edited by hand.
  A change that adds or alters a `uses:` line commits the regenerated lockfile
  with it.
- Every lockfile diff MUST be read before it merges, whatever opened it, as
  [Reading a lockfile diff](../operations/workflow-lockfile.md#reading-a-lockfile-diff)
  sets out. A posted review does not report on lockfiles
  ([REVIEW.md](../../REVIEW.md)), so the maintainer reads each commit advance
  through its upstream comparison.

A tag can be repointed by whoever controls it. With the lockfile, a moved tag
changes nothing until a re-lock records the new commit in a diff. GitHub's
immutable releases MUST NOT be assumed to make a tag reference safe on their
own: they protect the tag cut for a release, never a floating major alias.

Parse each changed YAML file under `.github/` explicitly. `npm run lint`
checks the colocated TypeScript tests but skips workflow YAML.

### How Claude CI uses the trusted target

[Claude review](../../.github/workflows/claude-review.yaml) names
`anthropics/claude-code-action@v1`, and the lockfile fixes its commit
([decision](../decisions/2026-12-17-lock-actions-with-major-tags-and-a-lockfile.md)).
The official marketplace plugin it installs is not locked and can change
independently. Read every advance of the action's locked commit, and every
plugin update, for changes in tool access and publication.

The maintainer installs the Claude GitHub App and sets the
`CLAUDE_CODE_OAUTH_TOKEN` repository secret. The job needs only `contents: read`
for checkout and `id-token: write` for the App exchange via OpenID Connect.
Checkout MUST leave no credential. The Action obtains a separate App token
without a `github_token` override and can configure Git with it. The job
permissions do not limit that token. Keep App permissions minimal and check
them separately.

The public pull request lookup MUST match the requested number and the
default branch checkout before Claude starts. The Action restores configuration
from that same branch and can fetch a newer tip. Verify the
[reviewed revisions](../operations/development-workflow.md)
before counting a round.

Subprocess scrubbing needs bubblewrap and socat. It reduces exposure but
leaves GitHub credentials available to `gh`. Tool restrictions and prompts
cannot confine those credentials to one pull request or guarantee that
injected instructions fail. The review job MUST never run pull request code.

## Dependencies

A package excluded from the bundler keeps running from `node_modules` at runtime,
so the list is a standing exception rather than a preference. A new entry in
`next.config.ts` `serverExternalPackages` MUST therefore be justified. The
existing entries — `re2`, `pino`, `pino-pretty` — are there because they are
native or stream-based and incompatible with Next's bundler; the list should stay
minimal.

An entry MUST NOT be pruned merely because no file imports it. `re2` is declared
nowhere in `package.json` and imported nowhere in this repository, yet removing
it fails `npm run build` with `non-ecmascript placeable asset`: it is a native
binding reached transitively through `@metascraper/helpers` →
`metascraper-title` → `app/(app)/_/repositories/get-webembed-metadata.ts`. Trace
an entry's provenance through the lockfile before concluding it is dead.

Advisories against those packages are tracked separately, in
[../operations/dependency-advisories.md](../operations/dependency-advisories.md):
it holds the current `npm audit` counts, the reachability judgement behind every
finding still open, and the decision that no audit step gates CI. Read it before
concluding that an open finding is an oversight.
