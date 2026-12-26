<p align="center">
  <img src="docs/images/app-icon.png" width="96" height="96" alt="명조 뽑기 어시스턴트 Pro 아이콘">
</p>

<h1 align="center">명조 뽑기 어시스턴트 Pro</h1>

<p align="center">모든 뽑기 기록을 남기고, 운을 한눈에</p>
<p align="center">
  <img src="https://img.shields.io/badge/%EC%A7%80%EC%9B%90%20OS-Windows%2010%20%2F%2011-1f2937?style=flat-square" alt="Windows 10 또는 11">
  <img src="https://img.shields.io/badge/%EB%B0%B0%EB%84%88-1.0%20~%204.0-0d9488?style=flat-square" alt="배너 1.0 ~ 4.0">
  <img src="https://img.shields.io/badge/%EB%9D%BC%EC%9D%B4%EC%84%A0%EC%8A%A4-MIT-2563eb?style=flat-square" alt="MIT 라이선스">
</p>
<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-6b7280?style=flat-square" alt="简体中文"></a>
  <a href="README.en.md"><img src="https://img.shields.io/badge/English-6b7280?style=flat-square" alt="English"></a>
  <a href="README.ja.md"><img src="https://img.shields.io/badge/%E6%97%A5%E6%9C%AC%E8%AA%9E-6b7280?style=flat-square" alt="日本語"></a>
  <img src="https://img.shields.io/badge/%ED%95%9C%EA%B5%AD%EC%96%B4-0d9488?style=flat-square" alt="한국어">
</p>

> **참고**: 현재 앱은 중국어만 지원합니다. 더 많은 언어 지원을 원하시면 [Issue](https://github.com/GitZhiQing/wuwa-gacha-assistant-pro/issues)를 남겨주세요.

**주요 특징**

- **다양한 가져오기 방식**: 로컬 로그, 클라우드 명조, 뽑기 기록 링크, 기존 데이터 마이그레이션 등 다양한 상황을 지원하며 간편하고 빠릅니다.
- **로컬에서 안전하게 처리**: 모든 데이터는 이 PC에서만 처리되며, 어떤 사용자 정보도 수집하지 않고 게임 파일도 수정하지 않습니다.
- **깔끔하고 우아한 인터페이스**: Kuro Games 스타일에 맞춘 모던하고 우아한 디자인으로, 정보가 한눈에 들어옵니다.

## 스크린샷

<p align="center">
  <img src="docs/images/preview-data.webp" width="32%" alt="뽑기 데이터 페이지">
  <img src="docs/images/preview-codex.webp" width="32%" alt="게임 도감 페이지">
  <img src="docs/images/preview-sync.webp" width="32%" alt="뽑기 기록 가져오기 창">
</p>

<p align="center">왼쪽부터: 뽑기 데이터, 게임 도감, 뽑기 기록 가져오기</p>

## 빠른 시작

[Releases](https://github.com/GitZhiQing/wuwa-gacha-assistant-pro/releases)에서 최신 설치 패키지 또는 포터블 버전을 다운로드한 뒤, 앱을 열고 오른쪽 상단의 "获取抽卡记录"(뽑기 기록 가져오기)를 클릭하여 창의 안내에 따라 동기화하면 됩니다. 덮어쓰기 설치 또는 새 버전으로 교체해도 기존 기록은 지워지지 않으며, 설치판과 포터블판은 같은 로컬 데이터를 공유합니다.

스크린샷은 데모 데이터를 사용하며, 실제 내용은 현재 버전에 따라 달라질 수 있습니다.

## 자주 묻는 질문

### 1. 왜 최근 몇 달의 기록만 보이나요?

공식 API는 최근 일정 기간의 기록만 보관합니다. 더 오래된 기록은 설정의 데이터 관리에서 이전 버전 어시스턴트 데이터나 전체 백업으로 복원할 수 있습니다.

### 2. 국제 서버를 지원하나요?

지원합니다. 배너 일정은 중국 서버와 국제 서버를 모두 포함합니다. 처음 동기화하거나 새 계정을 만들 때 서버를 선택하고, 이후 설정에서 시간대를 조정할 수 있습니다. 기존 계정의 서버는 이후 링크 확인으로 덮어쓰이지 않습니다.

### 3. 계정 비밀번호를 읽거나 게임을 수정하나요?

아니요. 앱은 계정 비밀번호를 수집하지 않으며, 패킷 캡처, 인증서 설치, 게임 메모리 읽기, 게임 파일 수정을 하지 않습니다. 뽑기 기록 링크는 만료될 때까지 Windows 자격 증명 관리자에 자동 저장됩니다.

### 4. 데이터를 다른 디렉터리에 저장할 수 있나요?

네. 설정의 "데이터" 영역에서 "디렉터리 변경"을 클릭한 뒤 빈 폴더를 선택하고, 기존 데이터를 이전할지 새로 시작할지 결정하세요. 확인 후 앱이 자동으로 다시 시작되며, 기존 디렉터리의 데이터는 유지됩니다. 기본 디렉터리는 %APPDATA%\com.wuwa.gacha-assistant입니다.

### 5. 실행 시 인터넷이 필요한가요?

아니요. 모든 배너 데이터와 이미지가 앱에 내장되어 있으며, 외부 출처 링크를 직접 클릭할 때만 브라우저가 열립니다.

### 6. 새 버전으로 어떻게 업데이트하나요?

새 버전을 다운로드해 덮어쓰기 설치하거나 프로그램을 교체하면 됩니다. 플레이어 데이터는 삭제되지 않으며, 실행 시 자동으로 다시 계산됩니다. 현재 온라인 자동 업데이트는 제공하지 않습니다.

### 7. 이전 버전 어시스턴트 데이터는 아직 남아 있나요?

새 버전 앱은 첫 실행 시 남아 있는 이전 버전의 gacha.db와 data 디렉터리 파일을 %LOCALAPPDATA%\WuwaGachaAssistantBackup\legacy로 자동 백업합니다. 이전 어시스턴트 데이터로 마이그레이션을 완료하기 전에는 이전 버전을 제거하거나 앱 데이터 삭제를 선택하지 마세요.

## 데이터 및 고지

현재 게임 4.0까지 수록되어 있으며, 배너 일정은 중국 서버와 국제 서버를 포함합니다. 메인 비주얼은 명조: 워더링 웨이브 공식 공지, Bilibili 게시물 및 프로모션 이미지에서 가져왔고, 캐릭터 및 무기 아이콘과 일러스트는 공개 게임 데이터 인덱스 Nanoka에서 가져왔습니다. 일부 과거 메인 비주얼은 BWiki 또는 GameKee를 사용합니다. 전체 출처와 권리 고지 내용은 [NOTICE.md](NOTICE.md)에서 확인하거나 앱 설정 페이지에서 직접 볼 수 있습니다.

소스 코드, 스크립트, 문서는 [MIT License](LICENSE)를 따릅니다. 이 프로젝트는 비공식·비상업 팬 제작 도구로, Kuro Games와 제휴, 허가, 협력, 보증 관계가 없습니다. 명조: 워더링 웨이브의 게임 이름, 캐릭터, 무기, 아트, 텍스트 데이터는 Kuro Games 소유이며, 내장 게임 리소스와 제3자 리소스는 MIT 라이선스 범위에 포함되지 않으며 비상업 팬 전시 용도로만 사용됩니다.

<details>
<summary>소스에서 실행</summary>

Windows 10 또는 11, Node.js 20 이상, Rust stable + MSVC Build Tools, WebView2 Runtime이 필요합니다.

    npm install
    npm run tauri dev
    npm run dev
    npm run data:update -- --online

추가 문서(중국어): [아키텍처 및 디렉터리](docs/ARCHITECTURE.md), [버전 업데이트 및 데이터 유지보수](docs/VERSION_UPDATE.md), [앱 릴리스 및 Release Notes](docs/RELEASE.md)

</details>
