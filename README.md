# AI Website Translator Chrome Extension (AI 웹사이트 번역 크롬 확장 프로그램)

AI Website Translator는 OpenAI (GPT) 및 Google Gemini와 같은 강력한 AI 모델을 활용하여 웹페이지를 원활하게 번역해주는 크롬 확장 프로그램입니다. 웹사이트의 원래 구조와 서식을 유지하면서 고품질의 문맥에 맞는 번역을 제공합니다.

## 주요 기능

- **다양한 AI 모델 지원:** 번역에 사용할 AI 모델로 OpenAI (예: GPT-3.5/GPT-4o) 또는 Google Gemini (예: Gemini 2.0 Flash) 중 하나를 선택할 수 있습니다.
- **다국어 지원:** 한국어, 영어, 일본어, 스페인어, 중국어, 프랑스어, 독일어 등 다양한 타겟 언어로 웹페이지를 번역할 수 있습니다.
- **개인정보 보호 및 보안:** 사용자의 API 키는 브라우저의 로컬 저장소에 안전하게 저장되며, 오직 백그라운드 스크립트에서만 안전하게 사용됩니다. (웹페이지에서 직접 접근할 수 없습니다.)
- **스마트 DOM 파싱:** 원본 HTML 구조, 속성 및 스타일을 보존하면서 번역이 필요한 텍스트 노드만 추출하여 번역합니다 (`<script>`, `<style>`, `<code>` 태그 등은 안전하게 무시합니다).
- **일괄 처리 (Batch Processing):** API 속도 제한(Rate limits)을 준수하고 체감 성능을 높이기 위해 번역 요청을 여러 청크(Chunks)로 나누어 전송합니다.

## 기술 스택

- **프레임워크:** React 19 + TypeScript
- **번들러:** Vite
- **스타일링:** Tailwind CSS v4
- **크롬 확장 프로그램 도구:** CRXJS Vite Plugin (Manifest V3)

## 사전 준비 사항 (Prerequisites)

이 확장 프로그램을 사용하려면 OpenAI 또는 Google Gemini의 API 키가 필요합니다.

- **OpenAI API Key:** [OpenAI 플랫폼](https://platform.openai.com/api-keys)에서 발급받을 수 있습니다.
- **Google Gemini API Key:** [Google AI Studio](https://aistudio.google.com/app/apikey)에서 발급받을 수 있습니다.

## 설치 및 실행 방법 (개발 모드)

1. **저장소를 클론합니다:**
   ```bash
   git clone https://github.com/your-username/TranslateAI.git
   cd TranslateAI
   ```

2. **의존성 패키지를 설치합니다:**
   ```bash
   npm install
   ```

3. **개발 서버를 시작합니다:**
   ```bash
   npm run dev
   ```
   *이 명령어는 Vite를 감시(Watch) 모드로 실행하며, 확장 프로그램을 `dist` 폴더에 빌드합니다.*

4. **크롬에 확장 프로그램을 로드합니다:**
   - Chrome 브라우저를 열고 주소창에 `chrome://extensions/`를 입력하여 이동합니다.
   - 우측 상단의 **개발자 모드(Developer mode)**를 활성화합니다.
   - 좌측 상단의 **압축해제된 확장 프로그램을 로드합니다(Load unpacked)** 버튼을 클릭합니다.
   - `TranslateAI` 프로젝트 디렉토리 내에 생성된 `dist` 폴더를 선택합니다.

## 사용 방법

1. **확장 프로그램 고정:** 크롬 우측 상단 툴바의 퍼즐 조각 아이콘을 클릭하고 "AI Website Translator"를 핀으로 고정하여 쉽게 접근하세요.
2. **설정 구성:**
   - 확장 프로그램 아이콘을 클릭하여 팝업을 엽니다.
   - 선호하는 **AI Provider**(OpenAI 또는 Google Gemini)를 선택합니다.
   - 선택한 제공자의 **API Key**를 입력합니다.
   - 원하는 **Target Language (도착 언어)**를 선택합니다.
   - **Save Settings(설정 저장)** 버튼을 클릭합니다.
3. **페이지 번역하기:**
   - 번역하고 싶은 웹페이지로 이동합니다.
   - 확장 프로그램 팝업을 엽니다.
   - **Translate Page(페이지 번역)** 버튼을 클릭합니다.
   - AI가 텍스트를 처리하고 페이지의 내용을 교체할 때까지 잠시 기다립니다!

## 프로젝트 구조

- `src/App.tsx`: 확장 프로그램 팝업(UI)을 위한 메인 React 컴포넌트입니다.
- `src/background/index.ts`: OpenAI 및 Gemini로 안전하게 API 호출을 처리하는 백그라운드 서비스 워커입니다.
- `src/content/index.tsx`: 웹페이지에 주입되어 텍스트 노드를 추출하고, 번역된 텍스트로 DOM을 업데이트하는 콘텐츠 스크립트입니다.
- `manifest.json`: 크롬 확장 프로그램 설정 파일 (Manifest V3)입니다.
- `vite.config.ts`: 확장 프로그램 빌드를 위한 CRXJS 플러그인이 포함된 Vite 설정 파일입니다.

## 라이선스

이 프로젝트는 MIT 라이선스에 따라 배포됩니다.
