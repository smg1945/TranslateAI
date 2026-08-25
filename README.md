# Local AI Translator (로컬 AI 번역 · YouTube 요약 크롬 확장 프로그램)

Local AI Translator는 **여러분이 직접 실행하는 로컬 LLM**(OpenAI 호환 API)을 활용하여 웹페이지를 번역하고 YouTube 영상을 요약·분석하는 크롬 확장 프로그램입니다. 모든 처리는 로컬 서버에서 이루어지므로 클라우드 API 키가 필요 없고, 텍스트가 외부로 전송되지 않습니다.

> 참고: 이 확장 프로그램은 클라우드(OpenAI/Gemini)가 아니라 `http://localhost:8080/v1` 같은 **로컬 OpenAI 호환 엔드포인트**를 호출합니다. `llama.cpp`의 `llama-server`, LM Studio, Ollama(OpenAI 호환 모드) 등에서 제공하는 `/chat/completions` 엔드포인트와 함께 동작합니다.

## 주요 기능

- **페이지 번역:** 현재 페이지의 텍스트 노드만 추출하여 원래 구조·서식을 유지한 채 번역합니다. 화면에 보이는 영역을 먼저 번역(우선순위)하고, 나머지는 백그라운드에서 이어서 처리합니다.
- **스마트 DOM 파싱:** `<script>`, `<style>`, `<code>`, `<pre>` 등 번역이 불필요한 태그와 숫자·기호만 있는 노드는 건너뜁니다.
- **YouTube AI companion (사이드바):**
  - **Summary** — 자막을 기반으로 상세 요약 생성
  - **Chapters** — 주제별 챕터 분할 + 타임스탬프 클릭 시 해당 시점으로 이동
  - **Subtitles** — 2분 단위 세그먼트로 자막 표시 및 번역
  - **Chat** — 영상 내용에 대한 Q&A
- **자막/텍스트 다운로드:** YouTube 자막 또는 일반 페이지 텍스트를 `.txt`로 저장합니다.
- **다국어 지원:** 한국어, 영어, 일본어, 스페인어, 중국어, 프랑스어, 독일어.
- **개인정보 보호:** 로컬 서버 주소는 브라우저 로컬 저장소에 저장되며, 번역/요약 요청은 백그라운드 서비스 워커에서만 전송됩니다.

## 기술 스택

- **프레임워크:** React 19 + TypeScript (팝업 UI)
- **번들러:** Vite
- **스타일링:** Tailwind CSS v4 (팝업)
- **크롬 확장 프로그램 도구:** CRXJS Vite Plugin (Manifest V3)

## 사전 준비 사항 (Prerequisites)

OpenAI 호환 API를 제공하는 로컬 LLM 서버가 필요합니다. 예:

- **llama.cpp** — `llama-server -m <model.gguf> --port 8080` (엔드포인트: `http://localhost:8080/v1`)
- **LM Studio** — Local Server 기능 활성화
- **Ollama** — OpenAI 호환 엔드포인트(`http://localhost:11434/v1`) 사용

확장 프로그램 팝업의 **Local API URL**에 해당 서버의 base URL(`/v1`까지)을 입력하면 됩니다.

## 설치 및 실행 방법 (개발 모드)

1. **저장소를 클론합니다:**

   ```bash
   git clone https://github.com/your-username/TranslateAI.git
   cd TranslateAI/Chrome_Extension_App
   ```

2. **의존성 패키지를 설치합니다:**

   ```bash
   npm install
   ```

3. **개발 서버(감시 모드)를 실행하거나 프로덕션 빌드를 만듭니다:**

   ```bash
   npm run dev     # Vite watch 모드 → dist 폴더에 빌드
   # 또는
   npm run build   # 타입 체크(tsc) 후 프로덕션 빌드
   ```

4. **크롬에 확장 프로그램을 로드합니다:**
   - `chrome://extensions/`로 이동합니다.
   - 우측 상단 **개발자 모드(Developer mode)**를 활성화합니다.
   - **압축해제된 확장 프로그램을 로드합니다(Load unpacked)**를 클릭합니다.
   - `Chrome_Extension_App/dist` 폴더를 선택합니다.

## 사용 방법

1. **로컬 LLM 서버를 먼저 실행**하고, 확장 프로그램 팝업에서 **Local API URL**과 **Target Language**를 설정한 뒤 **Save Settings**를 누릅니다.
2. **페이지 번역:** 원하는 페이지에서 팝업을 열고 **Translate Page**를 클릭합니다.
3. **텍스트 다운로드:** **Download Translated Text (Subtitles)** — 페이지 텍스트 또는 YouTube 자막을 `.txt`로 저장합니다.
4. **YouTube 요약:** YouTube 영상 페이지에서 **Summarize YouTube Video**를 클릭하면 우측 사이드바가 열립니다.

## 프로젝트 구조

- `src/App.tsx` — 팝업 UI (React) 메인 컴포넌트.
- `src/background/index.ts` — 로컬 LLM 호출(번역/요약/Q&A) 및 YouTube 자막 서버사이드 추출을 담당하는 백그라운드 서비스 워커. YouTube 플레이어 제어(seek/player response)는 `chrome.scripting.executeScript`(MAIN world)로 처리합니다.
- `src/content/index.tsx` — 페이지에 주입되어 텍스트 노드 추출·치환 및 YouTube 사이드바 UI를 담당하는 콘텐츠 스크립트.
- `src/lib/transcript.ts` — 자막 트랙 선택·XML 파싱·엔티티 디코딩 등 background/content 공용 헬퍼.
- `src/lib/markdown.ts` — 사이드바 패널용 안전한(HTML 이스케이프) 마크다운 렌더러.
- `manifest.json` — 크롬 확장 프로그램 설정 파일 (Manifest V3).
- `vite.config.ts` — CRXJS 플러그인이 포함된 Vite 설정.

## 라이선스

이 프로젝트는 MIT 라이선스에 따라 배포됩니다.
