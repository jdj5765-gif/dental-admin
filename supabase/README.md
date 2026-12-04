# 닥터배치과 Supabase 백엔드

프로덕션 구조는 Sites 정적 프런트엔드 → Supabase Edge Function `dental-admin` → 비공개 PostgreSQL 스키마 `dental_hr`입니다. `dental_hr`는 Data API 노출 스키마에 포함되지 않으며 `anon`/`authenticated`에 접근 권한을 주지 않습니다.

## 검증

```powershell
npx --yes deno check --quiet --config supabase/functions/dental-admin/deno.json supabase/functions/dental-admin/index.ts
npx --yes deno test --quiet --allow-read --config supabase/functions/dental-admin/deno.json supabase/functions/dental-admin/kasi_test.ts supabase/migrations/initial_hr_test.ts
```

## 최초 대표원장 계정

빈 DB에서 마이그레이션을 적용한 뒤, `node scripts/bootstrap-owner.mjs`를 로컬에서 실행합니다. 출력되는 임시 비밀번호는 안전한 곳에 보관하고 소스·로그·채팅·SQL 기록에 남기지 않습니다. 출력의 `salt`, `hash`, `iterations`, `hireDate`만 아래 SQL에 채웁니다.

```sql
insert into dental_hr.users
  (username,name,role,hire_date,pw_salt,pw_hash,pw_iterations,must_change_password)
values
  ('wonjang','대표원장','owner',:hire_date,:salt,:hash,:iterations,true);
```

첫 로그인은 비밀번호 변경 API만 사용할 수 있습니다. 변경 즉시 기존 세션이 폐기되므로 새 비밀번호로 다시 로그인합니다. 직원은 셀프 회원가입 후 대표원장 또는 실장이 승인합니다.

## 운영 준비

1. Supabase 서울 리전 프로젝트에 마이그레이션을 적용합니다. 실제 DB 적용 전 로컬 검증과 리뷰가 필요합니다.
2. Edge Function을 `--no-verify-jwt`로 배포합니다. 앱은 자체 불투명 세션 토큰과 스캐너 토큰을 검증합니다. `SUPABASE_DB_URL`은 Supabase Edge Function 기본 비밀값이며, 추가 DB 비밀번호를 클라이언트에 공개하지 않습니다.
3. 직원별 7일 근무표를 저장합니다. 날짜별 근무 예외가 없고 요일표가 미설정이면 QR 처리를 거부합니다.
4. `/api/holiday-years/:year/import`로 한국천문연구원 공휴일 초안을 가져오고 휴무일을 확인한 뒤 `/api/holiday-years/:year/confirm`으로 연도를 확정합니다. 미확정 연도는 QR 및 연차 신청을 거부합니다. 공식 발표 전 자료는 `provisional`로 표시됩니다.
5. 직원별 해당 연도의 지급 연차를 입력·확인합니다.

API 기본 URL은 `https://<project-ref>.supabase.co/functions/v1/dental-admin/api/`입니다. 사이트 브라우저는 서울 함수 실행을 위해 `?forceFunctionRegion=ap-northeast-2`를 붙입니다. CORS는 배포 사이트 주소 하나만 허용합니다.
