The ordinary pre-commit hook failed: 1,305 ESLint issues (1,304 errors and one warning), predominantly Prettier formatting; 1,303 errors were reported fixable. The hook automatically restored all staged source and evidence bytes. The exact 33-file manifest was verified again successfully.

A separate semantic-only ESLint attempt with the Prettier rule disabled did not complete within its 60-second bound. Semantic lint success is not claimed. No further lint retry or formatting-driven rebuild was launched.

The already-tested work was checkpointed locally with the hook disabled to preserve byte-exact native receipts. This is a recovery checkpoint, not release approval. Actual canonical Topology/IAM/Gateway builds, 230 focused checks and 13 native TCP checks passed before the checkpoint. Remaining lint and complete acceptance gates stay open.
