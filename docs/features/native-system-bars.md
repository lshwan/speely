---
description: "Android status bar icon contrast on the app's light themes and the window theme setting that fixes it."
---

# Android 시스템 표시줄 대비

Android 35 에뮬레이터 화면(`reports/android-people-screen.png`)에서 밝은 앱 배경 위 흰 상태 표시줄 아이콘의 낮은 대비를 관측했다. 현재 `paper`, `peach`, `sage`, `midnight`의 앱 캔버스와 로그인 화면은 모두 밝은 배경이다.

`android/app/src/main/res/values/styles.xml`의 앱 테마에 `android:windowLightStatusBar`와 `android:windowLightNavigationBar`를 true로 지정해 밝은 배경에 맞는 아이콘을 요청한다. Android 공식 문서는 시스템 표시줄 아이콘을 배경과 대비되도록 조정하도록 안내하며 테마의 `windowLightStatusBar` 설정도 설명한다. [표시줄 대비 안내](https://developer.android.com/develop/ui/views/layout/edge-to-edge), [AndroidX 표시줄 API](https://developer.android.com/reference/androidx/core/view/WindowInsetsControllerCompat).

`JAVA_HOME='/Applications/Android Studio.app/Contents/jbr/Contents/Home' ./gradlew assembleDebug`를 android 디렉터리에서 실행해 빌드 통과(`.cache/android-bars-build.log`). 2026-09-08 공통 카테고리 네이티브 시험 후 실제 Android 35 에뮬레이터 캡처 `reports/android-categories-screen.png`에서 밝은 배경의 어두운 상태 표시줄 아이콘 및 탐색 표시줄을 확인했다. 실기기·다른 OS 버전 검증은 남아 있다. 향후 앱 캔버스가 실제 어두운 배경을 지원하면 아이콘 설정도 함께 바꿔야 한다.
