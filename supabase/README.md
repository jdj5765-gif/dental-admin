# 닥터배치과 Supabase 백엔드

프로덕션 구조는 Sites 정적 프런트엔드 → Supabase Edge Function `dental-admin` → 비공개 PostgreSQL 스키마 `dental_hr`입니다. `dental_hr`는 Data API 노출 스키마에 포함되지 않으며 `anon`/`authenticated`에 접근 권한을 주지 않습니다.

## 검증

```powershell
npx --yes deno check --quiet --config supabase/functions/dental-admin/deno.json supabase/functions/dental-admin/index.ts
npx --yes deno test --quiet --allow-read --config supabase/functions/dental-admin/deno.json supabase/functions/dental-admin/kasi_test.ts supabase/migrations/initial_hr_test.ts
```

## 최초 대표원장 계정

권장 절차는 대표원장 본인이 HTTPS 사이트에서 먼저 회원가입하는 것입니다. 신청은 `dental_hr.signup_requests`에 승인 대기로 저장됩니다. 운영 담당자가 사용자에게 신청 아이디를 별도로 확인하고 정확한 신청 행을 잠근 뒤, 기존 대표원장 계정이 없음을 확인하면서 같은 비밀번호 해시를 `dental_hr.users`의 `owner` 계정으로 옮깁니다. 처리 후 신청 행을 삭제하고 변경 이력을 남깁니다. 사용자 비밀번호를 전달받거나 채팅·SQL 기록에 남길 필요가 없습니다. 계정이 만들어지면 다른 직원은 대표원장 또는 실장의 승인을 받습니다.

`scripts/bootstrap-owner.mjs`는 임시 계정이 꼭 필요한 경우의 예비 도구입니다. 출력되는 임시 비밀번호는 소스·로그·채팅·SQL 기록에 남기지 않아야 합니다. 이 도구로 만든 계정은 `must_change_password=true`로 넣고 첫 로그인에서 즉시 비밀번호를 바꿉니다.

## 계정 복구

현재 가입 정보에는 인증된 이메일·전화번호가 없어 자동 복구를 제공하지 않습니다. 직원이 아이디를 잊으면 실장 또는 대표원장이 대면 확인 후 `인사관리 → 직원`의 아이디를 안내합니다. 비밀번호는 조회할 수 없으며, 같은 화면에서 임시 비밀번호를 설정합니다. 재설정 시 기존 로그인과 해당 계정이 연결한 스캔 기기는 해제되고 다음 로그인에서 본인이 비밀번호를 변경해야 합니다. 실장은 대표원장 계정을 재설정할 수 없으므로 대표원장 계정 복구는 별도 본인 확인과 운영 담당자의 처리가 필요합니다.

## 운영 준비

1. Supabase 서울 리전 프로젝트에 마이그레이션을 적용합니다. 실제 DB 적용 전 로컬 검증과 리뷰가 필요합니다.
2. Edge Function을 `--no-verify-jwt`로 배포합니다. 앱은 자체 불투명 세션 토큰과 스캐너 토큰을 검증합니다. `SUPABASE_DB_URL`은 Supabase Edge Function 기본 비밀값이며, 추가 DB 비밀번호를 클라이언트에 공개하지 않습니다.
3. 직원별 7일 근무표를 저장합니다. 날짜별 근무 예외가 없고 요일표가 미설정이면 QR 처리를 거부합니다.
4. 해당 연도의 근무 일정 화면을 처음 열면 한국천문연구원 공휴일 자료를 자동으로 가져옵니다. 실장 또는 대표원장이 휴무일을 확인한 뒤 화면의 `올해 공휴일 확인`을 눌러 연도를 확정합니다. 미확정 연도는 QR 및 연차 신청을 거부합니다. 공식 발표 전 자료는 `provisional`로 표시됩니다. 치과의 별도 휴무일은 화면에서 직접 등록할 수 있습니다.
5. 직원별 해당 연도의 지급 연차를 입력·확인합니다.

API 기본 URL은 `https://<project-ref>.supabase.co/functions/v1/dental-admin/api/`입니다. 사이트 브라우저는 서울 함수 실행을 위해 `?forceFunctionRegion=ap-northeast-2`를 붙입니다. CORS는 운영 Sites와 Vercel의 정확한 주소만 허용합니다.
