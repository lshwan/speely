---
description: "iOS session cookie persistence fix in the Capacitor HTTP handler after password change and app restart."
---

# iOS 세션 쿠키 저장

2026-09-09 비밀번호 변경 XCTest에서 변경·후속 쓰기까지 성공했지만 앱 terminate/launch 후 로그인이 풀리는 실패를 관측했다. `reports/ios-password-first-failure.json`에 원본 실패를 보존했다. 웹 API 단위/화면 통과로 이 네이티브 동작을 대신 검증할 수 없다.

설치된 Capacitor iOS 7.6.9의 HttpRequestHandler는 Set-Cookie를 쉼표로 나누고, Domain이 없는 쿠키에 앱의 로컬 URL을 사용하며, WebView 동기화가 끝나기 전에 JS 요청을 완료했다. 실제 API 호스트와 `capacitor://localhost`는 다르다. 또한 Expires 속성 자체에 쉼표가 들어갈 수 있다.

`scripts/build/patch-native.mjs`에 설치 시 적용하는 제한된 패치를 추가했다. 실제 HTTP 응답 URL로 Foundation 쿠키 파서를 호출하고, 응답에서 바뀐 쿠키만 WebKit에 반영하며 완료 콜백 후 API 응답을 전달한다. 만료 쿠키는 삭제한다. HttpOnly 등의 속성을 새 JS 문자열로 재구성하지 않고 Foundation 쿠키 객체를 사용한다. upstream 코드가 예상과 다르면 패치를 조용히 건너뛰지 않고 설치에 실패한다. 두 번 적용해 멱등성을 확인했다.

근거: Apple은 URL을 Domain 없는 쿠키의 기본 도메인으로 사용한다고 설명하며, WKHTTPCookieStore의 완료 콜백은 쿠키 저장 후 실행된다고 설명한다. [Foundation 쿠키 파서](https://developer.apple.com/documentation/foundation/httpcookie/cookies(withresponseheaderfields:for:)), [WebKit 쿠키 저장](https://developer.apple.com/documentation/webkit/wkhttpcookiestore/setcookie(_:completionhandler:)). 이 문서만으로 실제 앱 문제 해결을 선언하지 않고 같은 앱 재실행 시험을 반복한다.

실제 검증 명령:

```sh
SPEELY_IOS_SUITE=password SPEELY_RUBY=/Users/iseunghwan/.rbenv/shims/ruby npx tsx scripts/device/ios/eval-ios.ts
npx tsx scripts/device/ios/verify-ios-password.ts
```

결과는 `reports/ios-password-eval.json`의 해당 XCTest와 `reports/ios-password-persistence.json`을 함께 확인한다. 실제 서버 모델·기기 추출 모델을 사용하지 않는 합성 계정의 실제 네이티브 HTTP/SQLite 시험이다. 운영 HTTPS와 실기기, 로그아웃 직후 앱 종료의 별도 경계 검증은 남아 있다.


추가 진단: 응답 주소/저장 완료 패치만 적용한 두 번째 시험도 앱 재실행에서 실패했다. 해당 시험 컨테이너의 쿠키 파일에서 토큰 후보를 SHA-256으로만 비교한 결과 WebKit `Cookies.binarycookies`에는 서버의 유효 세션에 맞는 쿠키가 있었지만 URLSession `app.speely.diary.binarycookies`에는 없었다. 원문 쿠키를 로그로 출력하지 않았다. 이에 HTTP 작업을 만들기 전에 WebKit 쿠키를 읽어 URLSession의 해당 요청 URL 쿠키를 갱신하도록 보완했다. 이 추가 수정 후 세 번째 실제 시험과 독립 DB 검증이 통과했다(`reports/ios-password-eval.json`, `reports/ios-password-persistence.json`, `.cache/ios-1788881608135.xcresult`). 비밀번호 변경·새 CSRF로 쓰기·앱 재실행·로그아웃·이전 비밀번호 거절·새 비밀번호 재로그인을 실제 네이티브 전송으로 확인했다. 첫 두 실패 보고서는 보존한다.

쿠키 수정 이후 송신 대기함 회귀도 통과했다. 실제 서버가 저장한 응답을 한 번 유실시킨 후 앱 종료·재실행·재전송에서 SQLite에 7,300원 거래가 정확히 한 건 남고 대기 요청이 해소됐다. `reports/ios-outbox-eval.json`, `reports/ios-outbox-persistence.json`, `.cache/ios-1788881872170.xcresult`. 오프라인 상태로 앱을 처음 여는 기능의 증거는 아니다.
