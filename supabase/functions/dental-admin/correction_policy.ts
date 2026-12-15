import { bad, denied, validTime, type Role } from './utils.ts';

export function resolveCorrectionLunch(input: any, base: {lunch_start?:string|null;
  lunch_end?:string|null}|null) {
  const rawStart=String(input?.lunch_start ?? '').trim();
  const rawEnd=String(input?.lunch_end ?? '').trim();
  if (input?.clear_lunch===true) {
    if (rawStart || rawEnd) bad('점심 기록 삭제와 시각 입력을 함께 선택할 수 없습니다.');
    return {lunch_start:null,lunch_end:null};
  }
  if (!rawStart && !rawEnd) return {lunch_start:base?.lunch_start ?? null,
    lunch_end:base?.lunch_end ?? null};
  if (!rawStart || !rawEnd) bad('점심 시작과 끝 시각을 함께 입력하세요.');
  return {lunch_start:validTime(rawStart),lunch_end:validTime(rawEnd)};
}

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
