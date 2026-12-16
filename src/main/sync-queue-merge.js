'use strict';

// Keep edits made during a network request, and never restore an older retry
// over a newer operation for the same title or preference.
function mergeFlushedQueue(snapshot, retained, current, operationKey) {
  const original = new Set(snapshot.map(op => op.operationId));
  const added = current.filter(op => !original.has(op.operationId));
  const newerKeys = new Set(added.map(operationKey));
  const stillQueued = new Set(current.map(op => op.operationId));
  return [...retained.filter(op => stillQueued.has(op.operationId) && !newerKeys.has(operationKey(op))), ...added];
}
module.exports = { mergeFlushedQueue };
