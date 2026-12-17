---
status: superseded
superseded_by: 2026-12-17-lock-actions-with-major-tags-and-a-lockfile.md
---

# Use a release tag for the Claude review Action

We deferred workflow dependency locking. In the meantime, the maintainer
requested that Claude review identify the Action by release version.
To meet that request, we chose a release tag over a commit SHA for the
Claude review Action alone. If the tag moves, the review can run different
code without a workflow edit.
