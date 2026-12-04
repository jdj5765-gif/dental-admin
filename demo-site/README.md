# 닥터배치과 인사관리 데모

실제 운영 사이트와 분리된 정적 읽기 전용 화면입니다. 화면의 인물·근태·연차 수치는 모두 가짜 예시입니다. 데이터베이스 연결과 네트워크 요청이 없으며, 변경 사항은 저장되지 않습니다.

데모 로그인: `demo_view` / `demo1234`

```powershell
cd demo-site
npm run check
npm run build
```

Sites 등록 후 `.openai/hosting.json`에 반환된 `project_id`를 저장하고 `dist`를 정적 배포 대상으로 사용합니다.
