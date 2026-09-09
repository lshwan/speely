# Speely development workflow

- Commit completed implementation and verification checkpoints to Git. The user explicitly requested ongoing commits; do not leave all development as one uncommitted worktree.
- Use focused commit messages describing the actual change. Record known failures and pending checks honestly; a commit does not mean the MVP is complete.
- Before committing, inspect the staged diff and run checks appropriate to the change. Keep private card samples, credentials, local databases, model weights and generated build/test artifacts out of Git.
- Do not push, publicly deploy or submit to app stores without the user's authorization.
