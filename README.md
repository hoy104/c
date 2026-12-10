# BLACK INK — Private Writing Studio

한국어 소설 집필을 위한 로컬 우선 웹 텍스트 편집기입니다. HTML/CSS/JavaScript로 만든 정적 사이트이므로 브라우저에서 실행하고 GitHub Pages로 배포할 수 있습니다.

## 주요 기능

- TXT 파일 열기 및 UTF-8 TXT 저장 (UTF-8 BOM 포함; 지원 브라우저는 파일 경로에 직접 열기/저장, 미지원 브라우저는 다운로드)
- 입력 중 IndexedDB 자동 저장, 브라우저를 닫았다가 다시 열어도 이어 쓰기
- 여러 문서 생성·전환·삭제
- 실행 취소 / 다시 실행: `Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y`
- TXT 열기: `Ctrl+O`, TXT 다운로드 저장: `Ctrl+S`
- 자동 글자 수·단어 수 계산
- 로컬 기본 규칙 검사 및 교정 제안 표시
- 선택형 온라인 한국어 맞춤법 검사 연동
- 문서 전체 JSON 백업 및 가져오기
- 선택형 Supabase 이메일 인증 준비

## 실행하기

### 가장 쉬운 방법

`index.html` 파일을 최신 Chrome, Edge, Firefox 또는 Safari에서 엽니다. ES Module과 IndexedDB를 정상적으로 사용하려면 아래의 로컬 서버 실행 방식을 권장합니다.

### Windows에서 로컬 서버 실행

Python이 설치되어 있다면 프로젝트 폴더에서 다음 명령을 실행합니다.

```bash
python -m http.server 8000
```

브라우저에서 `http://localhost:8000`을 엽니다.

VS Code를 사용하는 경우 Live Server 확장으로 열어도 됩니다.

## 저장 방식과 주의사항

- 문서 본문은 기본적으로 해당 브라우저 프로필의 IndexedDB에 저장됩니다. 외부 서버로 자동 업로드되지 않습니다.
- 브라우저 데이터/사이트 데이터를 지우거나 브라우저 프로필을 삭제하면 로컬 원고가 사라질 수 있습니다. 중요한 원고는 `TXT로 저장` 또는 `문서 전체 백업`으로 별도 백업하세요.
- IndexedDB 로컬 저장은 암호화된 금고가 아닙니다. 공용 PC에서는 사용을 피하고 운영체제 사용자 계정과 디스크 암호화를 사용하세요.
- TXT 저장은 UTF-8 BOM을 포함합니다. Chrome/Edge 등 File System Access API 지원 브라우저에서는 선택한 원본 TXT 파일에 자동 저장할 수 있고, 미지원 브라우저에서는 TXT 다운로드 방식으로 저장합니다. TXT 파일을 다시 열 때 UTF-8을 우선 시도하고, 실패하면 EUC-KR 디코딩을 시도합니다.

## 한국어 맞춤법 검사

### 기기 내 기본 검사

입력 후 자동으로 일부 자주 혼동하는 표현과 띄어쓰기 패턴을 확인합니다. 이 기본 규칙만으로 표준어 맞춤법 전체를 판정할 수는 없으며, 문맥에 따른 판단이 필요한 표현도 있습니다.

### 온라인 검사

더 폭넓은 교정 제안을 받으려면 `온라인 검사 꺼짐` 버튼 또는 `설정 → 온라인 한국어 검사 → 사용 설정`을 선택하고, 원고 전송에 동의해야 합니다.

온라인 검사는 공개된 Speller API(`POST https://speller.town`)에 텍스트를 전송합니다. API 저장소의 서버 코드는 CORS 미들웨어와 분당 10회 요청 제한을 사용하므로, BLACK INK는 요청 간격을 6.2초 이상으로 제한합니다. 서비스의 이용 조건, 가용성, 개인정보 처리 방식은 BLACK INK가 통제하지 않습니다. 미공개 원고·계약상 비밀·개인정보가 포함된 글은 전송하지 않는 것을 권장합니다. 온라인 서비스가 응답하지 않을 경우 기기 내 기본 규칙 검사로 돌아갑니다.

- API 프로젝트 안내: https://github.com/jhaemin/speller-api
- API 사용 형식: `POST https://speller.town` with JSON `{ "text": "검사할 문장" }`

맞춤법·띄어쓰기 결과는 제안입니다. 소설 속 인물의 말투, 방언, 의도적인 비문, 고유명사는 작가가 문맥에 맞게 최종 판단하세요.

## 선택형 Supabase 로그인 설정

로그인은 선택 기능입니다. Supabase를 설정하지 않아도 로컬 집필, 저장, TXT 내보내기는 사용할 수 있습니다. 계정 연결 기능은 인증만 수행하며 현재 버전은 원고를 클라우드로 동기화하지 않습니다.

1. Supabase 프로젝트를 생성합니다.
2. `js/config.js` 파일을 엽니다.
3. `SUPABASE_URL`에 Project URL을 입력합니다.
4. `SUPABASE_ANON_KEY`에 publishable/anon 공개 키를 입력합니다.
5. Supabase Authentication에서 이메일 로그인을 활성화합니다.
6. 필요하다면 `supabase/schema.sql`을 SQL Editor에서 실행해 미래의 사용자별 클라우드 백업 테이블을 준비합니다.

**절대 `service_role` 키를 브라우저 코드에 넣지 마세요.** anon/publishable key만 사용하고 데이터 접근은 RLS 정책으로 보호해야 합니다. 이 프로젝트의 문서 테이블은 준비용이며 현재 앱은 해당 테이블로 원고를 전송하지 않습니다.

## GitHub Pages 배포

1. GitHub에서 새 저장소를 만듭니다. 예: `black-ink`.
2. 이 폴더의 모든 파일을 저장소 루트에 업로드합니다.
3. 기본 브랜치 이름이 `main`인지 확인합니다.
4. 저장소 `Settings → Pages → Build and deployment`에서 Source를 `GitHub Actions`로 설정합니다.
5. `main`에 push하면 `.github/workflows/deploy.yml`이 실행되어 GitHub Pages로 배포합니다.
6. Actions 탭에서 배포 완료 후 사이트 URL을 확인합니다.

정적 사이트이므로 문서 내용이나 비밀키를 GitHub 저장소에 넣지 마세요. `js/config.js`의 Supabase anon key는 브라우저 공개용 키만 허용되며, 안전성은 Supabase Auth와 RLS 정책으로 확보해야 합니다.

## 파일 구성

```text
BLACK-INK/
├── index.html
├── css/style.css
├── js/
│   ├── app.js
│   ├── config.js
│   ├── storage.js
│   └── spellcheck.js
├── img/icons/ink.svg
├── supabase/schema.sql
├── .github/workflows/deploy.yml
└── README.md
```

## 현재 버전의 범위

- 계정 가입/로그인은 Supabase 설정 후 사용할 수 있습니다.
- 원고 데이터는 로컬에 저장됩니다. 계정 간 또는 기기 간 클라우드 동기화는 구현되어 있지 않습니다.
- 온라인 한국어 검사는 외부 서비스의 CORS 정책과 서비스 상태에 영향을 받습니다. 오류가 발생하면 로컬 기본 검사만 작동할 수 있습니다.
- 기본 로컬 검사 규칙은 참고용이며, 공식 표준어 사전 전체를 내장한 검사기가 아닙니다.
