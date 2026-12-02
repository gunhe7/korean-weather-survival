# 한국 날씨에서 살아남기 — 모바일 앱 출시 가이드

이 프로젝트는 **웹(GitHub Pages) + 오프라인 PWA + 안드로이드 네이티브 앱(APK/AAB) + iOS 네이티브 앱(Capacitor)**을 모두 지원하도록 구성되어 있습니다.

> **Google Play 보안 강화 및 서버 검증/App Check/데이터 보안 설정 절차는 [SECURITY_RELEASE_GUIDE.md](./SECURITY_RELEASE_GUIDE.md)를 반드시 함께 확인하세요.**

---

## 1. 네이티브 앱 프로덕션 보안 빌드 (Capacitor 6 — Android & iOS, 권장)
Node.js 20 + Android Studio(또는 Mac Xcode) 환경에서 난독화 및 Android 보안 패치(R8, HTTPS 전용, 백업 차단)가 포함된 프로덕션 빌드를 생성합니다:

```bash
npm install
npm run android:add   # JS 프로덕션 난독화 + Android 생성 + 보안 패치(harden-android.mjs) 자동 적용
npm run android:open  # Android Studio 열기 -> Build > Generate Signed Bundle / APK
```

> **GitHub Actions 클라우드 자동 빌드:** GitHub 저장소 -> **Actions** 탭 -> **New workflow**에 `scripts/github-actions-build-mobile.yml`을 등록하면 매번 난독화 + R8 보안 적용된 `.apk`와 `.aab`가 자동 빌드됩니다.

---

## 2. Google Play 스토어 정식 출시 절차
1. [Google Play Console](https://play.google.com/console)에서 개발자 계정 등록
2. 새 앱 만들기 -> 앱 이름: `한국 날씨에서 살아남기`, 패키지명: `com.gunhe7.kweathersurvival`
3. **개인정보처리방침 URL** 입력:
   `https://gunhe7.github.io/korean-weather-survival/privacy-policy.html`
4. **계정 삭제 URL (데이터 보안 필수 항목)** 입력:
   `https://gunhe7.github.io/korean-weather-survival/delete-account.html`
5. 앱 아이콘 업로드: `assets/icons/icon-512.png`
6. [SECURITY_RELEASE_GUIDE.md](./SECURITY_RELEASE_GUIDE.md)에 따라 Cloud Functions 배포, `database.rules.strict.json` 적용, Play Integrity App Check, API 키 제한을 완료한 뒤 서명된 `.aab` 업로드

---

## 3. 빠른 테스트 패키징 (PWABuilder)
스토어 정식 출시 전 빠른 테스트용 패키지가 필요할 때 사용할 수 있습니다:
1. [PWABuilder](https://www.pwabuilder.com/) 접속 -> `https://gunhe7.github.io/korean-weather-survival/` 입력
2. **Package For Stores**에서 테스트용 Android/iOS 패키지 생성

---

## 4. Apple App Store (iOS) 출시 절차
Mac + Xcode 환경에서:
```bash
npm install
npm run ios:add
npm run ios:open
```
1. Xcode에서 Signing & Capabilities -> Apple Developer 팀 선택 (`Bundle Identifier`: `com.gunhe7.kweathersurvival`)
2. Deployment Info -> Device Orientation에서 **Landscape Left / Landscape Right**만 체크
3. `Product > Archive` -> App Store Connect 업로드

---

## 5. 스토어 심사 없이 바로 폰에 앱처럼 설치하기 (PWA)
- **안드로이드 Chrome:** `https://gunhe7.github.io/korean-weather-survival/` 접속 -> 우측 상단 메뉴 -> **홈 화면에 추가 / 앱 설치**
- **아이폰 Safari:** 사이트 접속 -> 하단 공유 버튼 -> **홈 화면에 추가**
- 서비스 워커(`sw.js`)가 적용되어 **오프라인에서도 실행**됩니다.
