import { correctionDecision } from './correction_policy.ts';
import { HttpError, type Role } from './utils.ts';

function expectStage(role: Role, actorId: number, userId: number, path: string,
  confirmed: unknown, status: string, decision: string, expected: string) {
  const actual = correctionDecision(role,actorId,userId,path,confirmed,status,decision);
  if (actual !== expected) throw new Error(`expected ${expected}, got ${actual}`);
}
function expectDenied(role: Role, actorId: number, userId: number, path: string,
  confirmed: unknown, status: string, decision: string) {
  let blocked = false;
  try { correctionDecision(role,actorId,userId,path,confirmed,status,decision); }
  catch (error) { blocked = error instanceof HttpError; }
  if (!blocked) throw new Error(`${role} should not decide ${path} ${status}`);
}

Deno.test('attendance correction follows manager then owner and blocks self approval',()=>{
  expectStage('manager',2,3,'two_stage',null,'pending','approved','manager_confirm');
  expectStage('manager',2,3,'two_stage',null,'pending','rejected','manager_reject');
  expectDenied('manager',3,3,'two_stage',null,'pending','approved');
  expectDenied('owner',1,3,'two_stage',null,'pending','approved');
  expectStage('owner',1,3,'two_stage','2026-12-12T01:00:00Z','pending',
    'approved','final_approve');
  expectStage('owner',1,3,'two_stage','2026-12-12T01:00:00Z','pending',
    'rejected','final_reject');
  expectDenied('manager',2,3,'two_stage','2026-12-12T01:00:00Z','pending','approved');
  expectDenied('staff',3,3,'two_stage','2026-12-12T01:00:00Z','pending','approved');
});

Deno.test('manager own correction needs owner and finalized requests cannot repeat',()=>{
  expectStage('owner',1,2,'owner_only',null,'pending','approved','final_approve');
  expectStage('owner',1,2,'owner_only',null,'pending','rejected','final_reject');
  expectDenied('manager',2,2,'owner_only',null,'pending','approved');
  expectDenied('manager',4,2,'owner_only',null,'pending','approved');
  expectDenied('owner',1,2,'owner_only',null,'approved','approved');
  expectDenied('owner',1,2,'owner_only',null,'rejected','approved');
  expectDenied('owner',1,2,'owner_only',null,'canceled','approved');
  expectDenied('owner',1,2,'owner_only',null,'pending','invalid');
});
