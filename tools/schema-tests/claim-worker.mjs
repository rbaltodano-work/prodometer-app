// Child process for the concurrent-claim test.
// Usage: node claim-worker.mjs <db path> <task id> <session id> <start at epoch ms>
// Prints "claimed" or "refused" and exits 0; any error exits non-zero.

import { open, sqlFile } from './harness.mjs';

const [dbPath, taskId, sessionId, startAt] = process.argv.slice(2);
const db = open(dbPath);
const claim = db.prepare(sqlFile('task_claim.sql'));

// Busy-wait to a shared start time so the workers collide as closely as possible.
while (Date.now() < Number(startAt)) {
  /* spin */
}

const rows = claim.all({ ':task_id': taskId, ':session_id': sessionId, ':now': Date.now() });
process.stdout.write(rows.length === 1 ? 'claimed' : 'refused');
db.close();
