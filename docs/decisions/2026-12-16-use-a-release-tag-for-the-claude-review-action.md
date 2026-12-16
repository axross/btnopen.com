---
status: accepted
---

# Use a release tag for the Claude review Action

We deferred workflow dependency locking. In the meantime, the maintainer
requested that Claude review identify the Action by release version.
We ruled out an inline commit SHA for that Action alone to follow this
convention. If the tag moves, the review can run different code without
a workflow edit.
