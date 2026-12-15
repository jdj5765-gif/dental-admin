import { bad, denied, type Role } from './utils.ts';

export function correctionDecision(role: Role, actorId: number, userId: number,
  path: string, managerConfirmedAt: unknown, status: string, decision: string) {
  if (status !== 'pending') bad('이미 처리된 수정 신청입니다.');
  if (decision !== 'approved' && decision !== 'rejected')
    bad('승인 또는 반려를 선택하세요.');
  if (path === 'two_stage' && !managerConfirmedAt) {
    if (role !== 'manager' || actorId === userId) denied();
    return decision === 'approved' ? 'manager_confirm' as const :
      'manager_reject' as const;
  }
  if ((path !== 'two_stage' && path !== 'owner_only') ||
      role !== 'owner' || actorId === userId) denied();
  return decision === 'approved' ? 'final_approve' as const : 'final_reject' as const;
}
