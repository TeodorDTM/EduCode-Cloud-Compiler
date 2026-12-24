'use strict';
// Construct a fresh record. Never serialize the caller's object, error, request
// or transport response. New fields require an explicit review.
const words=s=>new Set(s.split(/\s+/));
const events=words(`startup database server file_request mail oauth deletion operator migration install
manager sandbox_verification worker_startup worker_cleanup worker_sweep worker_reaped file_reap upload_reap
detach grace_expired session_reap_failed expiry session_create reconcile duplicate_start reattach`);
const operations=words(`health verify reset notify login recover list retry revoke live exec attach worker
open remove init resume terminal language install projectList projectInspect projectMkdir projectCreate
mkdirWorkspace read inspect snippet binary version write list mkdir delete copy rename sample download
uploadStart uploadChunk uploadStatus uploadAbort uploadFinish create upload build run reserve begin follow
stopRun forgetSessions request requested revoking revoked hold restoring erasing completed`);
for(const name of require('./lifecycle'))operations.add(name);
const reasons=words(`NONZERO_EXIT CLEANUP_FAILED TIMEOUT BUSY DISCONNECTED RATE_LIMIT STOP START EXIT
SANDBOX_UNVERIFIED SANDBOX_RESTART UNCERTAIN INVALID_REQUEST FILE_LIMIT ENTRY_LIMIT PATH_LIMIT TOO_LARGE
OUTPUT_LIMIT IDLE SESSION_EXPIRED UNKNOWN_OPERATION BAD_PEER MANAGER_UNAVAILABLE queued starting running
interrupted killed finished expired stuck`);
const checks=words(`storage metadata runtime legacy provision quota egress cgroup sentry init inspect identity
timeout host binding changed start state privilege lifecycle capabilities security namespaces devices mounts
ports network bridge peers cpu memory pids nofile dns exec_create exec_binding exec_start terminal_generation not_running`);
function redact(row){
    const safe={timestamp:new Date().toISOString(),event:events.has(row.event)?row.event:'unknown'};
    if(operations.has(row.operation))safe.operation=row.operation;
    if(['allow','deny','ok'].includes(row.result))safe.result=row.result;
    if(reasons.has(row.reason))safe.reason=row.reason;
    if(Number.isInteger(row.status) && row.status>=100 && row.status<=599)safe.status=row.status;
    if(Array.isArray(row.failedChecks))safe.failedChecks=row.failedChecks.slice(0,40).filter(key=>checks.has(key));
    // Preserve the existing dedicated-lab denial diagnostics for synthetic owners only.
    if(typeof row.student==='string' && /^9\d{30}$/.test(row.student))safe.student=row.student;
    return safe;
}
function audit(event,result,operation,reason,status){
    console.log(JSON.stringify(redact({event,result,operation,reason,status})));
}
module.exports={audit,redact};
