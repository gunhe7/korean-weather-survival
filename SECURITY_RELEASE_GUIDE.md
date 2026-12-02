# 한국 날씨에서 살아남기 — Google Play 보안 강화 및 출시 체크리스트

이 문서는 코드베이스에 적용된 6대 보안 계층과, **Google Play 정식 출시 직전에 Firebase / Google Cloud / Play Console에서 한 번만 클릭하여 활성화해야 하는 콘솔 설정**을 정리한 실무 가이드입니다.

---

## 코드베이스에 이미 구현 완료된 보안 계층

1. **서버 권위 인앱 결제 영수증 검증 (`functions/index.js`, `js/online.js`, `js/game.js`)**
   - `verifyPlayPurchase`: Firebase ID 토큰 검증 -> Google Play Developer API(`androidpublisher v3`) 영수증 검증 -> SHA-256 `purchaseToken` 해시 기반 원자적 재사용 차단(`/verified_purchases/{hash}`) -> Admin SDK 트랜잭션으로 보석 또는 시즌 1 골드 패스 지급 -> 자동 `consume` / `acknowledge`.
   - 프로덕션 빌드(`window.KWS_PRODUCTION_BUILD = true` 또는 Capacitor 네이티브 환경)에서는 **웹 테스트 무료 결제 폴백이 완전히 차단**됩니다.
2. **안티치트 런 세션 및 물리 상한 검증 (`functions/index.js`, `js/online.js`, `js/game.js`)**
   - 랭킹 런 시작 시 `startRunSession`으로 서버 시작 시각을 기록(`/run_sessions/{uid}/{sessionId}`)하고, 종료 시 `submitVerifiedRunScore`가 실제 경과 시간 대비 거리·점수·연차 물리 상한을 검증한 뒤 랭킹을 기록합니다.
3. **2단계 Firebase RTDB 보안 규칙 (`database.rules.json`, `database.rules.strict.json`)**
   - `database.rules.json`: 현재 웹 미리보기 호환 + 강화 규칙(`verified_purchases` 및 `run_sessions` 완전 잠금, `auth/email`·`photoURL` 차단, 재화 증가량 상한 축소, 본인 계정 삭제 `DELETE` 허용).
   - `database.rules.strict.json`: Cloud Functions 배포 직후 활성화하는 **Play 스토어 최고 보안 규칙**(`seasonPass/goldUnlocked` 클라이언트 변경 완전 차단, 주간·오늘의 날씨 랭킹 쓰기를 Cloud Functions 전용으로 잠금, 재화 증가량 엄격 제한).
4. **Firebase App Check 연동 훅 (`js/online.js`, `functions/index.js`)**
   - 클라이언트에서 네이티브 Play Integrity 브리지(`window.KWeatherAppCheck`) 또는 웹 App Check 토큰을 `X-Firebase-AppCheck` 헤더로 자동 첨부합니다.
5. **Android / Capacitor 및 JS 난독화 (`capacitor.config.json`, `scripts/prepare-web.mjs`, `scripts/harden-android.mjs`, `scripts/github-actions-build-mobile.yml`)**
   - WebView 원격 디버깅 차단 (`webContentsDebuggingEnabled: false`).
   - `npm run prepare:web:prod`: `window.KWS_PRODUCTION_BUILD=true` 주입 + `javascript-obfuscator` 난독화 + `.map` 소스맵 제거.
   - `scripts/harden-android.mjs`: `android:allowBackup="false"`, `android:usesCleartextTraffic="false"`, 시스템 CA 전용 `network_security_config.xml`(프록시 MITM 차단), R8 `minifyEnabled true` + `shrinkResources true`, GitHub Secrets 기반 릴리즈 키스토어 서명 지원.
6. **Google Play 필수 개인정보처리방침 및 계정 삭제 준수 (`index.html`, `js/game.js`, `delete-account.html`, `privacy-policy.html`)**
   - 인앱 설정 -> `계정 삭제` 버튼 + 2단계 영구 삭제 확인 모달.
   - 독립 웹 삭제 포털 `delete-account.html` (Google 로그인 후 즉시 서버/RTDB/Auth 계정 삭제).
   - 실제 수집 항목과 100% 일치하는 `privacy-policy.html`.

---

## 출시 전 콘솔 활성화 체크리스트 (필수 5단계)

### 1단계: Firebase Cloud Functions 배포 및 엄격 DB 규칙 전환
Node.js 20 및 Firebase CLI가 설치된 PC에서 실행하세요. (Cloud Functions v2 배포에는 Firebase Blaze 종량제 플랜이 필요하며, 월 무료 할당량 내에서는 요금이 발생하지 않습니다.)

```bash
npm install -g firebase-tools
firebase login
cd functions && npm install && cd ..

# 1) 보안 백엔드 Cloud Functions 배포
firebase deploy --only functions

# 2) Play 스토어용 엄격 RTDB 규칙 적용 (골드패스/랭킹 클라이언트 위조 차단)
cp database.rules.strict.json database.rules.json
firebase deploy --only database
```

> **Google Play Developer API 서비스 계정 연결:**
> 1. Google Cloud Console -> **IAM 및 관리자 -> 서비스 계정**에서 Cloud Functions 기본 서비스 계정의 이메일을 확인합니다.
> 2. Google Cloud Console -> **API 및 서비스 -> 라이브러리**에서 **Google Play Android Developer API**를 사용 설정합니다.
> 3. Google Play Console -> **사용자 및 권한 -> 새 사용자 초대**에 위 서비스 계정 이메일을 추가하고, 앱 권한에서 **재무 데이터 보기, 주문 관리 및 설문조사 응답**을 부여합니다.

### 2단계: Firebase App Check (Play Integrity) 활성화
1. Firebase Console -> **App Check -> 앱**에서 Android 앱(`com.gunhe7.kweathersurvival`)에 **Play Integrity** 공급자를 등록합니다.
2. Google Play Console -> **릴리스 -> 설정 -> 앱 무결성**에서 Google Cloud 프로젝트를 연결하고 Play Integrity API를 활성화합니다.
3. Realtime Database에 대해 App Check 적용(Enforce)을 활성화합니다.
4. Cloud Functions 환경 변수에 `ENFORCE_APP_CHECK=true`를 설정하고 재배포합니다:
   ```bash
   firebase functions:secrets:set ENFORCE_APP_CHECK # 또는 functions/.env 에 ENFORCE_APP_CHECK=true 작성 후 deploy
   firebase deploy --only functions
   ```

### 3단계: Google Cloud API 키 제한 (Firebase API Key 보호)
1. Google Cloud Console -> **API 및 서비스 -> 사용자 인증 정보**에서 Firebase 웹 API 키(`AIzaSy...`)를 클릭합니다.
2. **웹사이트 제한사항**을 추가합니다:
   - `https://gunhe7.github.io/*`
   - `https://korean-weather-survival.firebaseapp.com/*`
   - `https://localhost/*`
   - `capacitor://localhost/*`
3. **API 제한사항**에서 실제 사용하는 API만 허용합니다:
   - Identity Toolkit API (Firebase Auth)
   - Token Service API
   - Firebase Realtime Database API
   - Firebase App Check API
4. Android 앱 전용 키는 별도로 만들어 패키지명 `com.gunhe7.kweathersurvival` + Play App Signing SHA-1 지문으로 제한합니다.

### 4단계: Android 업로드 키스토어 및 Play 앱 서명
1. 로컬에서 업로드 키스토어를 1회 생성합니다 (절대 Git에 커밋하지 마세요):
   ```bash
   keytool -genkey -v -keystore play-upload-keystore.jks -keyalg RSA -keysize 2048 -validity 10000 -alias kweather-upload
   ```
2. GitHub Actions 자동 서명 빌드를 사용하려면 저장소 **Settings -> Secrets and variables -> Actions**에 아래 4개 Secret을 등록합니다:
   - `PLAY_KEYSTORE_BASE64`: `base64 -w 0 play-upload-keystore.jks` 출력값
   - `PLAY_KEYSTORE_PASSWORD`: 키스토어 비밀번호
   - `PLAY_KEY_ALIAS`: `kweather-upload`
   - `PLAY_KEY_PASSWORD`: 키 비밀번호
3. Google Play Console에 최초 AAB 업로드 시 **Play 앱 서명(Play App Signing)**을 활성화합니다.

### 5단계: Google Play Console 데이터 보안(Data Safety) 입력값
- **개인정보처리방침 URL:** `https://gunhe7.github.io/korean-weather-survival/privacy-policy.html`
- **계정 삭제 URL:** `https://gunhe7.github.io/korean-weather-survival/delete-account.html`
- **데이터 수집 여부:** 예 (전송 중 암호화됨, 제3자 공유 없음, 이용자가 삭제 요청 가능)
- **수집 유형 체크 항목:**
  - **개인정보 -> 사용자 ID** (앱 기능, 계정 관리, 부정행위 방지 및 보안)
  - **금융정보 -> 구매 내역** (앱 기능, 부정행위 방지 및 보안 — 인앱 결제 사용 시)
  - **앱 활동 -> 앱 상호작용 / 기타 사용자 생성 콘텐츠(닉네임·랭킹)** (앱 기능)
  - **기기 또는 기타 ID** (부정행위 방지 및 보안 — Play Integrity / App Check)
