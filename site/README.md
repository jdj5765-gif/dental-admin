# 닥터배치과 정적 화면 (Sites)

이 폴더는 대시보드와 갤럭시·PC QR 스캐너 화면만 배포합니다. 직원 정보와 인증은 Supabase 서울 리전의 `dental-admin` Edge Function에서 처리합니다. 브라우저에는 데이터베이스 비밀 키를 넣지 않습니다.

## 빌드

```powershell
cd site
npm ci
npm run sync    # 상위 저장소 public/의 최신 화면을 site/src/에 복사
npm run build   # site/dist/ 생성
```

`site/src/`는 Sites 소스 저장소에서 독립적으로 빌드할 수 있도록 버전 관리합니다. 상위 `public/` 화면을 수정하거나 브랜치를 병합한 뒤에는 `npm run sync`를 다시 실행하고 변경된 `site/src/`를 커밋하세요.

기본 API 주소는 `https://cnhzdbymqrwhwmmhiywi.supabase.co/functions/v1/dental-admin`입니다. 다른 Supabase 프로젝트로 배포할 때만 `DENTAL_EDGE_FUNCTION_URL` 환경 변수로 전체 Edge Function 주소를 지정하고 다시 빌드하세요. 빌드 결과의 두 화면 모두 기존 `/api/...` 경로를 이 주소로 보내며 `forceFunctionRegion=ap-northeast-2`를 붙입니다.

`dist/index.html`은 대시보드, `dist/scanner/index.html`은 `/scanner/` 스캔 화면입니다. `html5-qrcode` 파일은 로컬 번들로 `dist/vendor/`에 들어갑니다.

Sites 등록 후 반환된 `project_id`를 `.openai/hosting.json`에 저장하고, `dist`를 정적 배포 대상으로 사용하세요. Edge Function의 CORS에는 실제 Sites 주소 하나만 허용해야 합니다.
