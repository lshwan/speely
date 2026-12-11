import XCTest

private let appBundleIdentifier = "app.speely.diary"

/// The staging acceptance run hands each case its own account through the test runner's environment.
private let runnerEnvironment = ProcessInfo.processInfo.environment

private let testPassword = runnerEnvironment["SPEELY_ACCEPTANCE_PASSWORD"] ?? "test-password-123!"

/// The iOS suite's text-auth-password experiment builds the auth password as a plain text input.
private let authPasswordIsPlainText =
  runnerEnvironment["SPEELY_SUITE_AUTH_FIELDS"] == "bare-text-password"

/// The local iOS suite starts each case whose subject is not the auth flow already signed in.
private let sessionIsSeeded = runnerEnvironment["SPEELY_SUITE_SESSION"] == "seeded"

private let changedPassword =
  runnerEnvironment["SPEELY_ACCEPTANCE_CHANGED_PASSWORD"] ?? "native-password-456!"

/// The acceptance run's mailbox address, or the local suite's own address for the test.
private func accountEmail(orLocal localEmail: @autoclosure () -> String) -> String {
  runnerEnvironment["SPEELY_ACCEPTANCE_EMAIL"] ?? localEmail()
}

private let conflictAccountEmail = "ios-conflict@example.test"

private let designConflictAccountEmail = "ios-design-conflict@example.test"

private let manualEntryIssuer = "Samsung"

private let authenticatedRestartCount = 8

private let seededSessionTimeout: TimeInterval = 30

private let focusAttempts = 3
private let revealDrags = 16
private let revealTimeout: TimeInterval = 20
/// iOS 18 opens a select as a menu of buttons, which a loaded simulator can take seconds to fill.
private let menuOptionTimeout: TimeInterval = 10
private let choiceAttempts = 3
private let menuCloseTimeout: TimeInterval = 5
private let choiceValueTimeout: TimeInterval = 15
private let editMenuPresses = 3
private let editMenuTimeout: TimeInterval = 10
/// Holding still before lifting the finger leaves no momentum scroll, which would swallow the next tap.
private let dragSettleSeconds: TimeInterval = 0.3
/// A tap in the status bar scrolls the page to the top instead of reaching the control under it.
private let statusBarClearance: CGFloat = 60
/// The keyboard's Done bar tops out near 60% of the screen; a field above it needs no reveal scroll.
private let authFormRevealFraction: CGFloat = 0.55
private let importModeTaps = 3
private let importModeSettleTimeout: TimeInterval = 3
private let switchTaps = 3
private let tableApprovalLabel = "선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다."
private let switchSettleTimeout: TimeInterval = 3
private let stepSettleTimeout: TimeInterval = 5
private let syntheticCardFileName = "speely-synthetic-card"
private let filePickAttempts = 3
private let fileTextWaitRounds = 3
private let fileTextRoundTimeout: TimeInterval = 10
/// WebKit labels the open import dialog "<title>, <localized role>"; the title alone is the page's open button.
private let importDialogLabelPrefix = "소비 가져오기, "

private enum ScrollDirection {
  case up
  case down
}

/// How the registration form's name and email fields are found.
private enum RegistrationFieldLookup {
  case position
  case placeholder
}

private enum AccountDeletionPath {
  case inApp
  case remote
}

/// When SpeelyUITests records the keyboard; idle-stall-starts.ts reads these words from the log.
private enum KeyboardMoment: String {
  case focus
  case dismissal
}

private struct NativeImportOptions {
  var resumesDraft = false
  var expectsExtractionFailure = false
  var reviewsTable = false
  /// A CSV file waits for the user to ask for the table check; a workbook opens it by itself.
  var opensTableCheckByHand = false
  var cancelsCategorySuggestion = false
  var selectsRowBatches = false
  var editsIssuersInBulk = false
  var checksJevCategoriesWithoutColumnSuggestion = false
}

final class SpeelyUITests: XCTestCase {
  /// When the latest focusing tap began, so each keyboard record says how long it had to settle.
  private var focusTappedAt: Date?

  func testDesignConflict() throws {
    let app = launchApp()
    var webView = app.webViews.firstMatch
    startSignedIn(webView, email: designConflictAccountEmail, password: testPassword)
    tapAfterAppearing(webView.buttons["다이어리 꾸미기"], timeout: 30)
    chooseOption(webView, "초록의 여유")
    chooseOption(webView, "손글씨 느낌")
    tapRevealed(webView.buttons["변경 저장"], in: webView)

    let latestDesignPreview = openLatestDesignPreview(webView)
    let retrySave = webView.buttons["현재 편집으로 다시 저장"]
    scrollAndTap(retrySave, in: webView, direction: .up, maximumSwipes: 8)

    // Loading the new conflict snapshot remounts the closed disclosure.
    XCTAssertTrue(latestDesignPreview.waitForExistence(timeout: 20))
    scrollAndTap(latestDesignPreview, in: webView, direction: .down, maximumSwipes: 8)
    XCTAssertTrue(webView.staticTexts["조용한 밤"].waitForExistence(timeout: 20))
    scrollUntilHittable(retrySave, in: webView, direction: .up, maximumSwipes: 8)
    XCTAssertTrue(retrySave.isHittable)
    XCTAssertTrue(retrySave.isEnabled)
    retrySave.tap()
    waitForDisappearance(of: retrySave, timeout: 20)

    webView = relaunch(app)
    tapAfterAppearing(webView.buttons["다이어리 꾸미기"], timeout: 30)
    XCTAssertTrue(isChosen(webView, "초록의 여유"))
    XCTAssertTrue(isChosen(webView, "손글씨 느낌"))
    attachScreenshot(of: app, named: "Restored design after two native conflicts")
  }

  func testDesignConflictLatest() throws {
    let app = launchApp()
    var webView = app.webViews.firstMatch
    startSignedIn(webView, email: designConflictAccountEmail, password: testPassword)
    tapAfterAppearing(webView.buttons["다이어리 꾸미기"], timeout: 30)
    chooseOption(webView, "초록의 여유")
    chooseOption(webView, "손글씨 느낌")
    tapRevealed(webView.buttons["변경 저장"], in: webView)

    _ = openLatestDesignPreview(webView)
    let useLatestDesign = webView.buttons["최신 디자인 사용"]
    scrollAndTap(useLatestDesign, in: webView, direction: .up, maximumSwipes: 8)
    waitForDisappearance(of: useLatestDesign, timeout: 20)

    webView = relaunch(app)
    tapAfterAppearing(webView.buttons["다이어리 꾸미기"], timeout: 30)
    XCTAssertTrue(isChosen(webView, "복숭아 다이어리"))
    XCTAssertTrue(isChosen(webView, "단정하게"))
    attachScreenshot(of: app, named: "Restored latest server design after native conflict")
  }

  func testSessionRepeatedRestart() throws {
    let app = launchApp()
    var webView = app.webViews.firstMatch
    registerAccount(
      webView, name: "iOS Session Tester",
      email: accountEmail(orLocal: "ios-session-\(UUID().uuidString)@example.test"),
      fieldLookup: .placeholder)
    XCTAssertTrue(webView.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
    openManualEntry(webView)
    fillManualEntry(webView, merchant: "IOS SESSION CAFE", amount: "7300")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))

    for round in 1...authenticatedRestartCount {
      XCTContext.runActivity(
        named: "Authenticated restart \(round) of \(authenticatedRestartCount)"
      ) { _ in
        webView = relaunch(app)
        // Nonzero server amount only appears after all four parallel reads succeed.
        XCTAssertTrue(webView.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))
        XCTAssertFalse(webView.staticTexts["로그인이 필요합니다."].exists)
        XCTAssertFalse(webView.staticTexts["로그인이 만료되었습니다."].exists)
      }
    }
    attachScreenshot(of: app, named: "Eight authenticated restarts retain 7300")
  }

  func testTransactionConflict() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    _ = openConflictLedgerReview(app, webView)
    selectChoice(app, webView, "IOS CONFLICT CAFE 분류", "쇼핑")
    tapRevealed(webView.buttons["IOS CONFLICT CAFE 확인"], in: webView)

    let retrySave = assertTransactionConflictShown(app, webView)
    retrySave.tap()
    waitForConflictSnapshot(webView, testerNameCount: 2)
    XCTAssertTrue(retrySave.isEnabled)
    retrySave.tap()
    waitForDisappearance(of: retrySave, timeout: 20)

    XCTAssertEqual(choiceValue(webView, "IOS OTHER CAFE 분류"), "교통")
    relaunchAndWaitForTotal(app, "11,000")
  }

  func testPeopleConflict() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    let categoryReview = openConflictLedgerReview(app, webView)
    tapRevealed(webView.buttons["소비 내역"], in: webView)
    editPeople(
      app, webView, merchant: "IOS CONFLICT CAFE", choiceLabel: "IOS CONFLICT CAFE 카드 소유자",
      choiceValue: "iOS Conflict Tester")

    let retrySave = assertTransactionConflictShown(app, webView)
    retrySave.tap()
    waitForConflictSnapshot(webView, testerNameCount: 3)
    XCTAssertTrue(retrySave.isEnabled)
    retrySave.tap()
    waitForDisappearance(of: retrySave, timeout: 20)

    categoryReview.tap()
    XCTAssertEqual(choiceValue(webView, "IOS OTHER CAFE 분류"), "교통")
    relaunchAndWaitForTotal(app, "11,000")
  }

  func testPeopleConflictLatest() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    let categoryReview = openConflictLedgerReview(app, webView)
    tapRevealed(webView.buttons["소비 내역"], in: webView)
    editPeople(
      app, webView, merchant: "IOS CONFLICT CAFE", choiceLabel: "IOS CONFLICT CAFE 카드 소유자",
      choiceValue: "iOS Conflict Tester")

    let retrySave = assertTransactionConflictShown(app, webView)
    tapRevealed(webView.buttons["최신 내역 사용"], in: webView)
    waitForDisappearance(of: retrySave, timeout: 20)

    categoryReview.tap()
    XCTAssertEqual(choiceValue(webView, "IOS OTHER CAFE 분류"), "교통")
    relaunchAndWaitForTotal(app, "11,000")
  }

  func testTransactionConflictLatest() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    _ = openConflictLedgerReview(app, webView)
    selectChoice(app, webView, "IOS CONFLICT CAFE 분류", "쇼핑")
    tapRevealed(webView.buttons["IOS CONFLICT CAFE 확인"], in: webView)

    let retrySave = assertTransactionConflictShown(app, webView)
    tapRevealed(webView.buttons["최신 내역 사용"], in: webView)
    waitForDisappearance(of: retrySave, timeout: 20)

    XCTAssertEqual(choiceValue(webView, "IOS OTHER CAFE 분류"), "교통")
    XCTAssertEqual(choiceValue(webView, "IOS CONFLICT CAFE 분류"), "카페")
    relaunchAndWaitForTotal(app, "11,000")
  }

  func testDesignSaveRestart() throws {
    let app = launchApp()
    var webView = app.webViews.firstMatch
    startSignedUp(
      webView, name: "iOS Design Save Tester",
      email: accountEmail(orLocal: "ios-design-save-\(UUID().uuidString.lowercased())@example.test")
    )
    tapAfterAppearing(webView.buttons["다이어리 꾸미기"], timeout: 30)
    chooseOption(webView, "복숭아 다이어리")
    chooseOption(webView, "손글씨 느낌")
    tapRevealed(webView.buttons["변경 저장"], in: webView)
    waitUntilEnabled(webView.buttons["저장 요청 이어서 확인"], timeout: 60)

    webView = relaunch(app)
    let resumeSave = webView.buttons["저장 요청 이어서 확인"]
    XCTAssertTrue(resumeSave.waitForExistence(timeout: 30))
    scrollAndTap(resumeSave, in: webView, direction: .up, maximumSwipes: 6)
    let confirmSave = webView.buttons["보관한 저장 요청 확인"]
    scrollUntilHittable(confirmSave, in: webView, direction: .up, maximumSwipes: 6)
    XCTAssertTrue(confirmSave.isHittable)
    attachScreenshot(of: app, named: "Restored encrypted design save request")
    confirmSave.tap()
    XCTAssertTrue(webView.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 30))
    waitForDisappearance(of: resumeSave, timeout: 20)

    webView = relaunch(app)
    tapAfterAppearing(webView.buttons["다이어리 꾸미기"], timeout: 30)
    waitUntilEnabled(webView.buttons["디자인 기기에 보관"], timeout: 20)
    XCTAssertFalse(webView.buttons["저장 요청 이어서 확인"].exists)
    XCTAssertTrue(isChosen(webView, "복숭아 다이어리"))
    XCTAssertTrue(isChosen(webView, "손글씨 느낌"))
    tapRevealed(webView.buttons["편집 닫기"], in: webView)
    attachScreenshot(of: app, named: "Persisted design after lost response and two restarts")
  }

  func testDesignDraftRestart() throws {
    let app = launchApp()
    var webView = app.webViews.firstMatch
    startSignedUp(
      webView, name: "iOS Design Draft Tester",
      email: accountEmail(
        orLocal: "ios-design-draft-\(UUID().uuidString.lowercased())@example.test"))
    tapAfterAppearing(webView.buttons["다이어리 꾸미기"], timeout: 30)
    chooseOption(webView, "복숭아 다이어리")
    chooseOption(webView, "손글씨 느낌")
    tapRevealed(webView.buttons["디자인 기기에 보관"], in: webView)
    XCTAssertTrue(
      webView.staticTexts["디자인을 이 기기에 암호화해 보관했어요."].waitForExistence(timeout: 20))

    webView = relaunch(app)
    tapAfterAppearing(webView.buttons["디자인 초안 이어 쓰기"], timeout: 30)
    tapRevealed(webView.buttons["보관한 디자인으로 바꾸기"], in: webView)
    XCTAssertTrue(isChosen(webView, "복숭아 다이어리"))
    XCTAssertTrue(isChosen(webView, "손글씨 느낌"))
    tapRevealed(webView.buttons["변경 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))
    XCTAssertTrue(
      webView.staticTexts["서버에 저장된 디자인의 기기 초안을 정리했어요."].waitForExistence(timeout: 20))

    webView = relaunch(app)
    tapAfterAppearing(webView.buttons["다이어리 꾸미기"], timeout: 30)
    waitUntilEnabled(webView.buttons["디자인 기기에 보관"], timeout: 20)
    XCTAssertFalse(webView.buttons["디자인 초안 이어 쓰기"].exists)
    XCTAssertTrue(isChosen(webView, "복숭아 다이어리"))
    XCTAssertTrue(isChosen(webView, "손글씨 느낌"))
    tapRevealed(webView.buttons["편집 닫기"], in: webView)
    attachScreenshot(of: app, named: "Persisted design after draft restart and server save")
  }

  func testNativeMissingYear() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    startSignedUp(
      webView, name: "iOS Missing Year Tester",
      email: accountEmail(orLocal: "ios-missing-year-\(UUID().uuidString)@example.test"),
      fieldLookup: .placeholder)
    XCTAssertTrue(webView.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
    tapRevealed(webView.buttons["소비 가져오기"].firstMatch, in: webView)
    let cardText = webView.textViews["카드 사용 원문"]
    XCTAssertTrue(cardText.waitForExistence(timeout: 15))
    tapToFocus(cardText)
    cardText.typeText("신한카드 승인 5,000원 KRW 카페테스트 02/30 12:00 일시불")
    dismissKeyboard()
    tapRevealed(webView.buttons["내역 읽기"], in: webView)

    let submit = webView.buttons["확인한 내역 1건 등록"]
    XCTAssertTrue(submit.waitForExistence(timeout: 240))
    XCTAssertEqual(webView.textFields["가맹점"].value as? String, "카페테스트")
    XCTAssertEqual(webView.textFields["금액"].value as? String, "5,000")
    attachText(app.debugDescription, named: "Missing year review accessibility")

    let dateChoice = firstElement(in: webView.otherElements, labelled: "날짜")
    XCTAssertTrue(dateChoice.exists)
    XCTAssertTrue((dateChoice.value as? String ?? "").isEmpty)
    scrollUntilHittable(dateChoice, in: webView, direction: .up, maximumSwipes: 8)
    attachScreenshot(of: app, named: "Missing year requires user confirmation")
    scrollAndTap(submit, in: webView, direction: .up, maximumSwipes: 8)
    XCTAssertTrue(webView.buttons["확인한 내역 1건 등록"].exists)
  }

  func testAccountManualAndPastedText() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    XCTAssertTrue(webView.waitForExistence(timeout: 30))
    attachText(app.debugDescription, named: "Synthetic simulator initial accessibility tree")
    XCTAssertTrue(authModeTab("가입", in: webView).waitForExistence(timeout: 30))
    XCTAssertEqual(webView.textFields.count, 1)
    registerAccount(
      webView, name: "iOS Tester",
      email: accountEmail(orLocal: "ios-\(UUID().uuidString.lowercased())@example.test"))
    XCTAssertTrue(webView.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
    openManualEntry(webView)
    XCTAssertTrue(webView.textFields["가맹점 이름"].waitForExistence(timeout: 10))
    fillManualEntry(webView, merchant: "IOS TEST CAFE", amount: "6500")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["6,500"].waitForExistence(timeout: 20))

    let restarted = relaunch(app)
    XCTAssertTrue(restarted.staticTexts["6,500"].waitForExistence(timeout: 30))
    tapRevealed(restarted.buttons["소비 가져오기"].firstMatch, in: restarted)
    let cardText = restarted.textViews["카드 사용 원문"]
    XCTAssertTrue(cardText.waitForExistence(timeout: 15))
    tapToFocus(cardText)
    let dateFormatter = DateFormatter()
    dateFormatter.dateFormat = "yyyy-MM-dd"
    dateFormatter.timeZone = TimeZone(identifier: "Asia/Seoul")
    let today = dateFormatter.string(from: Date())
    cardText.typeText("삼성카드 승인 9,000원 KRW IOSMODELCAFE \(today) 12:30 일시불")
    dismissKeyboard()
    tapRevealed(restarted.buttons["내역 읽기"], in: restarted)

    let importButton = restarted.buttons["확인한 내역 1건 등록"]
    XCTAssertTrue(importButton.waitForExistence(timeout: 240))
    openPreviewRow(app, restarted, position: 1, merchant: "IOSMODELCAFE")
    XCTAssertEqual(restarted.textFields["가맹점"].value as? String, "IOSMODELCAFE")
    XCTAssertEqual(restarted.textFields["금액"].value as? String, "9,000")
    importButton.tap()
    XCTAssertTrue(restarted.staticTexts["15,500"].waitForExistence(timeout: 30))
  }

  func testDuplicatePaymentReview() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    startSignedUp(
      webView, name: "iOS Duplicate Tester",
      email: accountEmail(orLocal: "ios-duplicate-\(UUID().uuidString.lowercased())@example.test"))
    XCTAssertTrue(webView.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
    openManualEntry(webView)
    fillManualEntry(webView, merchant: "IOS DUP KIMBAP", amount: "6000")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["6,000"].firstMatch.waitForExistence(timeout: 30))

    saveDuplicate(
      app, webView, merchant: "IOS DUP KIMBAP SHOP",
      resolution: "같은 결제 · IOS DUP KIMBAP (기존 기록)")
    XCTAssertTrue(webView.staticTexts["6,000"].firstMatch.waitForExistence(timeout: 30))

    saveDuplicate(app, webView, merchant: "IOS DUP KIMBAP TWO", resolution: "별도 결제 · 새로 기록")
    XCTAssertTrue(webView.staticTexts["12,000"].firstMatch.waitForExistence(timeout: 30))

    relaunchAndWaitForTotal(app, "12,000")
    attachScreenshot(of: app, named: "Linked duplicate and separate payment after restart")
  }

  /// Records a same-day 6,000원 payment, which the server holds for duplicate review, and resolves it as told.
  private func saveDuplicate(
    _ app: XCUIApplication, _ webView: XCUIElement, merchant: String, resolution: String
  ) {
    openManualEntry(webView)
    fillManualEntry(webView, merchant: merchant, amount: "6000")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["같은 결제인지 확인하세요"].waitForExistence(timeout: 30))
    turnOn(app, radioOption(webView, resolution))
    tapVisibleControl(app, webView.buttons["중복 확인 후 저장"])
    waitForDisappearance(of: webView.staticTexts["같은 결제인지 확인하세요"], timeout: 30)
  }

  func testAccountDeletion() throws { try deleteAccount(through: .inApp) }

  func testRemoteAccountDeletion() throws { try deleteAccount(through: .remote) }

  private func deleteAccount(through deletionPath: AccountDeletionPath) throws {
    let app = launchApp()
    var webView = app.webViews.firstMatch
    let acceptanceEmail = runnerEnvironment["SPEELY_ACCEPTANCE_EMAIL"]
    let email = acceptanceEmail ?? "ios-delete-\(UUID().uuidString.lowercased())@example.test"
    // The acceptance case signs the account up through the API first, so its id reaches the case's records.
    if acceptanceEmail == nil {
      registerAccount(webView, name: "iOS Deletion Tester", email: email)
    } else {
      logIn(webView, email: email, password: testPassword)
    }
    XCTAssertTrue(webView.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30))
    openManualEntry(webView)
    fillManualEntry(webView, merchant: "IOS DELETE PURCHASE", amount: "6500")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["6,500"].firstMatch.waitForExistence(timeout: 30))

    openManualEntry(webView)
    typeText("IOS DELETE DRAFT", into: webView.textFields["가맹점 이름"])
    tapVisibleControl(app, webView.buttons["작성 중인 기록 보관"])
    XCTAssertTrue(
      firstElement(in: webView.staticTexts, labelContaining: "이 기기에 초안을 보관했어요")
        .waitForExistence(timeout: 15))

    webView = relaunch(app)
    XCTAssertTrue(webView.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30))
    openManualEntry(webView)
    tapAfterAppearing(webView.buttons["보관한 초안 이어 쓰기"], timeout: 15)
    XCTAssertEqual(webView.textFields["가맹점 이름"].value as? String, "IOS DELETE DRAFT")
    tapRevealed(webView.buttons["가져오기 닫기"], in: webView)
    tapAfterAppearing(webView.buttons["설정 열기"], timeout: 15)
    tapAfterAppearing(webView.buttons["계정 탈퇴"], timeout: 15)
    let deletionPreview = webView.buttons["탈퇴 전 삭제 내용 확인"]
    XCTAssertTrue(deletionPreview.waitForExistence(timeout: 15))
    tapVisibleControl(app, deletionPreview)

    let signedOutTimeout: TimeInterval
    switch deletionPath {
    case .inApp:
      confirmAccountDeletion(app, webView)
      signedOutTimeout = 30
    case .remote:
      signedOutTimeout = 75
    }
    XCTAssertTrue(authModeTab("가입", in: webView).waitForExistence(timeout: signedOutTimeout))

    webView = relaunch(app)
    logIn(webView, email: email, password: testPassword)
    XCTAssertTrue(webView.staticTexts["이메일 또는 비밀번호를 확인하세요."].waitForExistence(timeout: 20))
    attachScreenshot(of: app, named: "Deleted native account rejected after restart")
  }

  private func confirmAccountDeletion(_ app: XCUIApplication, _ webView: XCUIElement) {
    let password = webView.secureTextFields["탈퇴 확인 비밀번호"]
    XCTAssertTrue(password.waitForExistence(timeout: 15))
    focusVisibleField(app, password)
    password.typeText(testPassword)
    dismissKeyboard()

    let consent = webView.switches["내 거래 삭제와 공유 합계 변경을 확인했습니다."]
    XCTAssertTrue(consent.waitForExistence(timeout: 15))
    tapVisibleControl(app, consent)
    tapVisibleControl(app, webView.buttons["계정과 데이터 삭제"])
  }

  func testManualDraftRestart() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    startSignedUp(
      webView, name: "iOS Draft Tester",
      email: accountEmail(orLocal: "ios-draft-\(UUID().uuidString.lowercased())@example.test"))
    XCTAssertTrue(webView.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
    openManualEntry(webView)
    typeText("IOS DRAFT CAFE", into: webView.textFields["가맹점 이름"])
    scrollAndTap(
      webView.buttons["작성 중인 기록 보관"], in: webView, direction: .up, maximumSwipes: 4)
    XCTAssertTrue(
      firstElement(in: webView.staticTexts, labelContaining: "이 기기에 초안을 보관했어요")
        .waitForExistence(timeout: 15))

    _ = relaunch(app)
    XCTAssertTrue(webView.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30))
    openManualEntry(webView)
    tapAfterAppearing(webView.buttons["보관한 초안 이어 쓰기"], timeout: 15)
    XCTAssertEqual(webView.textFields["가맹점 이름"].value as? String, "IOS DRAFT CAFE")
    typeText(manualEntryIssuer, into: webView.textFields["삼성 / 현금"])
    typeText("9100", into: webView.textFields["0"])
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["9,100"].firstMatch.waitForExistence(timeout: 30))

    _ = relaunch(app)
    XCTAssertTrue(webView.staticTexts["9,100"].firstMatch.waitForExistence(timeout: 30))
    openManualEntry(webView)
    XCTAssertFalse(webView.buttons["보관한 초안 이어 쓰기"].exists)
    XCTAssertNotEqual(webView.textFields["가맹점 이름"].value as? String, "IOS DRAFT CAFE")
    tapRevealed(webView.buttons["가져오기 닫기"], in: webView)
    attachScreenshot(of: app, named: "Manual draft restored and committed")
  }

  func testImportRefreshRecovery() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    startSignedUp(
      webView, name: "iOS Refresh Tester",
      email: accountEmail(orLocal: "ios-refresh-\(UUID().uuidString.lowercased())@example.test"))
    XCTAssertTrue(webView.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
    openManualEntry(webView)
    fillManualEntry(webView, merchant: "IOS REFRESH CAFE", amount: "7300")
    selectImportMode("붙여넣기 · 파일", in: webView)
    selectImportMode("직접 기록", in: webView)
    XCTAssertEqual(webView.textFields["가맹점 이름"].value as? String, "IOS REFRESH CAFE")
    tapRevealed(webView.buttons["가져오기 닫기"], in: webView)
    XCTAssertFalse(webView.buttons["기록 저장"].isHittable)

    tapRevealed(webView.buttons["소비 가져오기"].firstMatch, in: webView)
    XCTAssertTrue(webView.buttons["기록 저장"].waitForExistence(timeout: 15))
    XCTAssertEqual(webView.textFields["가맹점 이름"].value as? String, "IOS REFRESH CAFE")
    XCTAssertEqual(webView.textFields["삼성 / 현금"].value as? String, manualEntryIssuer)
    XCTAssertEqual(webView.textFields["0"].value as? String, "7,300")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    let reloadLedger = webView.buttons["소비 내역 다시 불러오기"]
    XCTAssertTrue(reloadLedger.waitForExistence(timeout: 30))
    XCTAssertTrue(
      firstElement(in: webView.staticTexts, labelContaining: "합계가 이전 값일 수 있습니다").exists)
    reloadLedger.tap()
    XCTAssertTrue(webView.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))
    XCTAssertFalse(reloadLedger.exists)

    tapRevealed(webView.buttons["다이어리 꾸미기"], in: webView)
    chooseOption(webView, "초록의 여유")
    chooseOption(webView, "손글씨 느낌")
    tapRevealed(webView.buttons["변경 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))

    let restarted = relaunch(app)
    let startupReload = restarted.buttons["소비 내역 다시 불러오기"]
    XCTAssertTrue(startupReload.waitForExistence(timeout: 30))
    XCTAssertTrue(
      firstElement(in: restarted.staticTexts, labelContaining: "아직 소비 내역과 합계를 확인할 수 없습니다")
        .exists)
    XCTAssertFalse(restarted.staticTexts["7,300"].exists)
    XCTAssertFalse(restarted.buttons["다이어리 꾸미기"].exists)
    attachScreenshot(of: app, named: "Initial ledger unavailable without invented zero")
    startupReload.tap()
    XCTAssertTrue(restarted.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))
    tapRevealed(restarted.buttons["다이어리 꾸미기"], in: restarted)
    XCTAssertTrue(isChosen(restarted, "초록의 여유"))
    XCTAssertTrue(isChosen(restarted, "손글씨 느낌"))
    attachScreenshot(of: app, named: "Read-only recovery after committed import")
  }

  func testImportOutboxRestart() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    startSignedUp(
      webView, name: "iOS Outbox Tester",
      email: accountEmail(orLocal: "ios-outbox-\(UUID().uuidString.lowercased())@example.test"))
    XCTAssertTrue(webView.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
    openManualEntry(webView)
    fillManualEntry(webView, merchant: "IOS OUTBOX CAFE", amount: "7300")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.buttons["보관한 요청 다시 보내기"].waitForExistence(timeout: 45))

    let restored = relaunch(app)
    XCTAssertTrue(restored.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30))
    tapRevealed(restored.buttons["소비 가져오기"].firstMatch, in: restored)
    let resendRequest = restored.buttons["보관한 요청 다시 보내기"]
    XCTAssertTrue(resendRequest.waitForExistence(timeout: 15))
    XCTAssertTrue(firstElement(in: restored.staticTexts, labelContaining: "IOS OUTBOX CAFE").exists)
    resendRequest.tap()
    XCTAssertTrue(restored.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))
    tapRevealed(restored.buttons["소비 가져오기"].firstMatch, in: restored)
    XCTAssertTrue(importMode("직접 기록", in: restored).waitForExistence(timeout: 15))
    XCTAssertFalse(restored.buttons["보관한 요청 다시 보내기"].exists)
  }

  func testSharedCategories() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    startSignedUp(
      webView, name: "iOS Category Tester",
      email: accountEmail(orLocal: "ios-category-\(UUID().uuidString.lowercased())@example.test"))
    tapAfterAppearing(webView.buttons["설정 열기"], timeout: 30)
    tapAfterAppearing(webView.buttons["함께 쓰는 카테고리"], timeout: 15)
    let newCategoryName = webView.textFields["예: 아이 간식"]
    XCTAssertTrue(newCategoryName.waitForExistence(timeout: 15))
    typeText("IOS SNACK", into: newCategoryName)
    tapRevealed(webView.buttons["공통 카테고리 추가"], in: webView)

    let renameField = webView.textFields["IOS SNACK 이름"]
    XCTAssertTrue(renameField.waitForExistence(timeout: 15))
    tapToFocus(renameField)
    selectAllText(in: renameField, app: app)
    renameField.typeText("IOS SCHOOL")
    dismissKeyboard()
    tapRevealed(webView.buttons["이름 저장"], in: webView)
    XCTAssertTrue(webView.textFields["IOS SCHOOL 이름"].waitForExistence(timeout: 15))

    tapRevealed(webView.buttons["나의 다이어리"], in: webView)
    openManualEntry(webView)
    fillManualEntry(webView, merchant: "IOS CATEGORY SHOP", amount: "6500")
    selectCategory(app, webView, "IOS SCHOOL")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    tapRevealed(webView.buttons["설정 열기"], in: webView)
    tapAfterAppearing(webView.buttons["함께 쓰는 카테고리"], timeout: 15)
    let archiveCategory = webView.buttons["보관"]
    XCTAssertTrue(archiveCategory.waitForExistence(timeout: 15))
    tapVisibleControl(app, archiveCategory)
    XCTAssertTrue(webView.buttons["다시 사용"].waitForExistence(timeout: 15))
    tapRevealed(webView.buttons["나의 다이어리"], in: webView)
    XCTAssertTrue(webView.staticTexts["6,500"].firstMatch.waitForExistence(timeout: 20))

    tapRevealed(webView.buttons["다이어리 꾸미기"], in: webView)
    tapRevealed(webView.buttons["이번 달, 우리의 소비 편집"], in: webView)
    selectCategory(app, webView, "IOS SCHOOL (보관됨)")
    tapRevealed(webView.buttons["꾸민 다이어리 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))

    let restored = relaunchAndWaitForTotal(app, "6,500")
    attachScreenshot(of: app, named: "Shared category diary after restart")
    tapRevealed(restored.buttons["설정 열기"], in: restored)
    tapAfterAppearing(restored.buttons["함께 쓰는 카테고리"], timeout: 15)
    XCTAssertTrue(restored.textFields["IOS SCHOOL 이름"].waitForExistence(timeout: 15))
    XCTAssertTrue(restored.buttons["다시 사용"].exists)
  }

  func testPasswordChange() throws {
    let app = launchApp()
    let webView = app.webViews.firstMatch
    let email = accountEmail(orLocal: "ios-password-\(UUID().uuidString.lowercased())@example.test")
    registerAccount(webView, name: "iOS Password Tester", email: email)
    tapAfterAppearing(webView.buttons["설정 열기"], timeout: 30)
    tapAfterAppearing(webView.buttons["비밀번호 변경"], timeout: 15)
    let currentPassword = webView.secureTextFields["현재 비밀번호"]
    XCTAssertTrue(currentPassword.waitForExistence(timeout: 15))
    typeText(testPassword, into: currentPassword)
    typeText(changedPassword, into: webView.secureTextFields["새 비밀번호"])
    typeText(changedPassword, into: webView.secureTextFields["새 비밀번호 확인"])
    tapRevealed(webView.buttons["비밀번호 변경하기"], in: webView)
    XCTAssertTrue(
      firstElement(in: webView.staticTexts, labelContaining: "비밀번호를 변경했어요")
        .waitForExistence(timeout: 20))

    tapRevealed(webView.buttons["설정 목록으로 돌아가기"], in: webView)
    tapAfterAppearing(webView.buttons["함께 쓰는 카테고리"], timeout: 15)
    let newCategoryName = webView.textFields["예: 아이 간식"]
    XCTAssertTrue(newCategoryName.waitForExistence(timeout: 15))
    typeText("PASSWORD SESSION", into: newCategoryName)
    tapRevealed(webView.buttons["공통 카테고리 추가"], in: webView)
    XCTAssertTrue(webView.textFields["PASSWORD SESSION 이름"].waitForExistence(timeout: 15))

    var restored = relaunch(app)
    tapAfterAppearing(restored.buttons["설정 열기"], timeout: 30)
    tapAfterAppearing(restored.buttons["이 계정에서 로그아웃"], timeout: 15)
    logIn(restored, email: email, password: testPassword, appearanceTimeout: 20)
    XCTAssertTrue(restored.staticTexts["이메일 또는 비밀번호를 확인하세요."].waitForExistence(timeout: 20))

    restored = relaunch(app)
    logIn(restored, email: email, password: changedPassword)
    tapAfterAppearing(restored.buttons["설정 열기"], timeout: 30)
    attachScreenshot(of: app, named: "Password change and fresh native login")
  }

  func testTransactionPeople() throws {
    let app = launchApp()
    var webView = app.webViews.firstMatch
    startSignedIn(
      webView, email: accountEmail(orLocal: "ios-people@example.test"), password: testPassword)
    XCTAssertTrue(webView.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))

    openManualEntry(webView)
    fillManualEntry(webView, merchant: "IOS PEOPLE CAFE", amount: "9000")
    revealMoreManualFields(webView)
    selectChoice(app, webView, "카드 소유자", "iOS People Tester")
    selectChoice(app, webView, "실제 소비자", "iOS Partner")
    let cafeDate = try XCTUnwrap(
      shownManualDate(webView), "the manual form shows no readable 날짜")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["9,000"].firstMatch.waitForExistence(timeout: 20))

    openManualEntry(webView)
    fillManualEntry(webView, merchant: "IOS OTHER CARD", amount: "6000")
    revealMoreManualFields(webView)
    selectChoice(app, webView, "카드 소유자", "iOS Partner")
    selectChoice(app, webView, "실제 소비자", "iOS People Tester")
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["15,000"].firstMatch.waitForExistence(timeout: 20))

    openManualEntry(webView)
    fillManualEntry(webView, merchant: "IOS PEOPLE REFUND", amount: "1000")
    revealMoreManualFields(webView)
    selectChoice(app, webView, "거래 종류", "취소·환불")
    selectChoice(
      app, webView, "원 결제 연결", "\(cafeDate) · IOS PEOPLE CAFE · Samsung · 남은 9,000원")
    let consumerChoice = firstElement(in: webView.otherElements, labelled: "실제 소비자")
    XCTAssertEqual(consumerChoice.value as? String, "iOS Partner")
    XCTAssertFalse(consumerChoice.isEnabled)
    tapRevealed(webView.buttons["기록 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["14,000"].firstMatch.waitForExistence(timeout: 20))
    saveDiaryFilter(app, webView, filterLabel: "조회할 실제 소비자", value: "iOS Partner")

    webView = relaunchAndWaitForTotal(app, "8,000")
    tapRevealed(webView.buttons["소비 내역"], in: webView)
    editPeople(
      app, webView, merchant: "IOS PEOPLE CAFE", choiceLabel: "IOS PEOPLE CAFE 실제 소비자",
      choiceValue: "iOS People Tester")
    XCTAssertTrue(webView.staticTexts["사람 정보를 저장했어요."].waitForExistence(timeout: 20))
    tapRevealed(webView.buttons["나의 다이어리"], in: webView)
    XCTAssertTrue(webView.staticTexts["0"].firstMatch.waitForExistence(timeout: 20))
    saveDiaryFilter(app, webView, filterLabel: "조회할 실제 소비자", value: "iOS People Tester")

    webView = relaunchAndWaitForTotal(app, "14,000")
    tapRevealed(webView.buttons["다이어리 꾸미기"], in: webView)
    tapRevealed(webView.buttons["이번 달, 우리의 소비 편집"], in: webView)
    selectChoice(app, webView, "조회할 실제 소비자", "전체")
    selectChoice(app, webView, "조회할 카드 소유자", "iOS People Tester")
    tapRevealed(webView.buttons["꾸민 다이어리 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))

    relaunchAndWaitForTotal(app, "8,000")
    attachScreenshot(
      of: app, named: "Card owner filtered net total after people correction and restart")
  }

  func testNativeFileImport() throws { try runNativeFileImport() }

  func testNativeCSVImport() throws {
    try runNativeFileImport(NativeImportOptions(reviewsTable: true, opensTableCheckByHand: true))
  }

  func testNativeTableCategoryCancel() throws {
    try runNativeFileImport(
      NativeImportOptions(
        reviewsTable: true, cancelsCategorySuggestion: true,
        checksJevCategoriesWithoutColumnSuggestion: true))
  }

  func testNativeTableDraftRestart() throws {
    try runNativeFileImport(NativeImportOptions(resumesDraft: true, reviewsTable: true))
  }

  func testNativeTableBatch() throws {
    try runNativeFileImport(NativeImportOptions(reviewsTable: true, selectsRowBatches: true))
  }

  func testNativeJevTableImport() throws {
    try runNativeFileImport(
      NativeImportOptions(reviewsTable: true, checksJevCategoriesWithoutColumnSuggestion: true))
  }

  func testNativeTableImport() throws {
    try runNativeFileImport(NativeImportOptions(reviewsTable: true, editsIssuersInBulk: true))
  }

  func testNativeExtractionFailure() throws {
    try runNativeFileImport(NativeImportOptions(expectsExtractionFailure: true))
  }

  func testImportDraftRestart() throws {
    try runNativeFileImport(NativeImportOptions(resumesDraft: true))
  }

  private func runNativeFileImport(_ options: NativeImportOptions = NativeImportOptions()) throws {
    let app = launchApp()
    var webView = app.webViews.firstMatch
    startSignedUp(
      webView, name: "iOS File Tester",
      email: accountEmail(orLocal: "ios-file-\(UUID().uuidString.lowercased())@example.test"))
    tapAfterAppearing(webView.buttons["소비 가져오기"].firstMatch, timeout: 30)
    let originalCardText = importSyntheticCardFile(app, webView)

    if options.reviewsTable {
      reviewTable(app, webView, options: options, originalCardText: originalCardText)
    } else {
      tapRevealed(webView.buttons["내역 읽기"], in: webView)
    }

    if options.expectsExtractionFailure {
      assertFailedSectionShown(app, webView, originalCardText: originalCardText)
      return
    }

    XCTAssertTrue(webView.buttons["확인한 내역 2건 등록"].waitForExistence(timeout: 300))
    openPreviewRow(app, webView, position: 1, merchant: "테스트식당")
    openPreviewRow(app, webView, position: 2, merchant: "다정카페")
    let merchants = webView.textFields.matching(identifier: "가맹점")
    XCTAssertEqual(merchants.element(boundBy: 0).value as? String, "테스트식당")
    XCTAssertEqual(merchants.element(boundBy: 1).value as? String, "다정카페")
    if options.cancelsCategorySuggestion {
      XCTAssertFalse(webView.staticTexts["분류 제안을 중지했어요. 선택한 내역은 유지됩니다."].exists)
    }
    if options.checksJevCategoriesWithoutColumnSuggestion {
      let categories = webView.otherElements.matching(NSPredicate(format: "label == %@", "카테고리"))
      XCTAssertEqual(categories.count, 2)
      XCTAssertEqual(categories.element(boundBy: 0).value as? String, "식비")
      XCTAssertEqual(categories.element(boundBy: 1).value as? String, "카페")
    }
    if options.editsIssuersInBulk {
      editIssuersInBulk(app, webView, originalCardText: originalCardText)
    }
    if options.resumesDraft {
      webView = editAmountAndResumeDraft(app, webView, originalCardText: originalCardText)
    }

    tapRevealed(webView.buttons["확인한 내역 2건 등록"], in: webView)
    let expectedTotal = options.resumesDraft ? "14,100" : "14,000"
    XCTAssertTrue(webView.staticTexts[expectedTotal].firstMatch.waitForExistence(timeout: 30))
    webView = relaunchAndWaitForTotal(app, expectedTotal)
    if options.resumesDraft {
      tapRevealed(webView.buttons["소비 가져오기"].firstMatch, in: webView)
      XCTAssertTrue(webView.buttons["원문과 확인 내역 보관"].waitForExistence(timeout: 15))
      XCTAssertFalse(webView.buttons["가져오기 초안 이어 쓰기"].exists)
      tapRevealed(webView.buttons["가져오기 닫기"], in: webView)
    }
    attachScreenshot(of: app, named: "Actual native file import after restart")
  }

  /// Picks the synthetic card file until the dialog reads it, and returns the card text it holds;
  /// only a pick that never landed is retried.
  private func importSyntheticCardFile(_ app: XCUIApplication, _ webView: XCUIElement) -> String {
    let documentPicker = app.navigationBars["FullDocumentManagerViewControllerNavigationBar"]
    let fileInput = webView.buttons["내역 파일"]
    for attempt in 1...filePickAttempts {
      if !documentPicker.exists { tapAfterAppearing(fileInput, timeout: 15) }
      pickSyntheticCardFile(app)
      if waitForSyntheticCardRead(webView) { return syntheticCardText(app, webView) }

      let chosenFile = fileInput.exists ? fileInput.value as? String ?? "" : ""
      if chosenFile.contains(syntheticCardFileName) {
        XCTFail("File picked (\(chosenFile)) but 카드 사용 원문 never filled with its merchants")
        return ""
      }
      attachText(app.debugDescription, named: "Native file pick \(attempt) did not land")
    }
    XCTFail("Native file pick never landed after \(filePickAttempts) tries")
    return ""
  }

  /// A read right after the picker's remote view dismisses can stall a whole wait, so each round reads
  /// afresh. A workbook opens the table check at once, which unmounts the card text and the file input.
  private func waitForSyntheticCardRead(_ webView: XCUIElement) -> Bool {
    let cardText = webView.textViews["카드 사용 원문"]
    let tableCheck = webView.buttons["표 확인 닫기"]
    let isRead = NSPredicate { _, _ in
      if tableCheck.exists { return true }
      guard cardText.exists, let text = cardText.value as? String else { return false }
      return text.contains("테스트식당") && text.contains("다정카페")
    }
    for _ in 0..<fileTextWaitRounds {
      let read = XCTNSPredicateExpectation(predicate: isRead, object: nil)
      if XCTWaiter.wait(for: [read], timeout: fileTextRoundTimeout) == .completed { return true }
    }
    return false
  }

  /// Reads the card text; from an open table check, steps back to it and returns to the check.
  private func syntheticCardText(_ app: XCUIApplication, _ webView: XCUIElement) -> String {
    let cardText = webView.textViews["카드 사용 원문"]
    let tableCheck = webView.buttons["표 확인 닫기"]
    guard tableCheck.exists else { return cardText.value as? String ?? "" }

    tapStep(app, tableCheck, shows: cardText)
    let text = cardText.value as? String ?? ""
    XCTAssertTrue(
      text.contains("테스트식당") && text.contains("다정카페"),
      "The workbook's card text lacks a merchant")
    tapStep(app, webView.buttons["표 구조 확인"], shows: tableCheck)
    return text
  }

  private func pickSyntheticCardFile(_ app: XCUIApplication) {
    attachText(app.debugDescription, named: "Native document picker initial tree")
    let browse = app.buttons.matching(
      NSPredicate(format: "label IN %@", ["Browse", "둘러보기", "탐색"])
    ).firstMatch
    if browse.waitForExistence(timeout: 5) { browse.tap() }

    let onThisDevice = app.descendants(matching: .any).matching(
      NSPredicate(
        format: "label IN %@", ["On My iPhone", "나의 iPhone", "On My iPad", "나의 iPad"])
    ).firstMatch
    tapAfterAppearing(onThisDevice, timeout: 15)
    let syntheticFolder = app.cells["Speely Synthetic, Folder"]
    XCTAssertTrue(syntheticFolder.waitForExistence(timeout: 15))
    tapAfterAppearing(syntheticFolder.images.firstMatch, timeout: 10)

    let syntheticFile = firstElement(in: app.cells, labelContaining: syntheticCardFileName)
    XCTAssertTrue(syntheticFile.waitForExistence(timeout: 15))
    attachText(app.debugDescription, named: "Native synthetic file cell")
    if syntheticFile.images.firstMatch.exists {
      syntheticFile.images.firstMatch.tap()
    } else {
      syntheticFile.tap()
    }
  }

  private func reviewTable(
    _ app: XCUIApplication, _ webView: XCUIElement, options: NativeImportOptions,
    originalCardText: String
  ) {
    if options.opensTableCheckByHand { tapTableButton(app, webView, "표 구조 확인") }
    XCTAssertTrue(webView.buttons["표 확인 닫기"].waitForExistence(timeout: 15))
    if options.resumesDraft {
      resumeTableDraftAfterRestart(app, webView, originalCardText: originalCardText)
    }
    if !options.checksJevCategoriesWithoutColumnSuggestion { requestColumnSuggestion(app, webView) }

    mapTableColumns(app, webView)
    let rowSelection =
      options.selectsRowBatches ? "날짜·금액을 읽을 수 있는 앞의 100개 행 선택" : "날짜·금액을 읽을 수 있는 행 선택"
    tapStep(app, webView.buttons["다음"].firstMatch, shows: webView.buttons[rowSelection])
    tapTableButton(app, webView, rowSelection)
    if options.selectsRowBatches { selectNextRowBatch(app, webView) }
    tapStep(app, webView.buttons["다음"].firstMatch, shows: webView.textFields["이 표의 카드사"])
    approveTableRows(app, webView)
    if options.cancelsCategorySuggestion { cancelCategorySuggestionAndReselect(app, webView) }
    waitUntilEnabled(webView.buttons["선택한 행으로 거래 미리보기"].firstMatch, timeout: 15)
    tapTableButton(app, webView, "선택한 행으로 거래 미리보기")
  }

  private func resumeTableDraftAfterRestart(
    _ app: XCUIApplication, _ webView: XCUIElement, originalCardText: String
  ) {
    tapStep(app, webView.buttons["원문과 확인 내역 보관"], shows: importDraftKeptNotice(webView))

    let restarted = relaunch(app)
    tapAfterAppearing(restarted.buttons["소비 가져오기"].firstMatch, timeout: 30)
    tapStep(app, restarted.buttons["가져오기 초안 이어 쓰기"], shows: restarted.buttons["표 확인 닫기"])
    tapStep(app, restarted.buttons["표 확인 닫기"], shows: restarted.textViews["카드 사용 원문"])
    XCTAssertEqual(restarted.textViews["카드 사용 원문"].value as? String, originalCardText)
    tapStep(app, restarted.buttons["표 구조 확인"], shows: restarted.buttons["표 확인 닫기"])
  }

  private func requestColumnSuggestion(_ app: XCUIApplication, _ webView: XCUIElement) {
    tapTableButton(app, webView, "열 제안받기")
    let suggestionFinished = webView.staticTexts.matching(
      NSPredicate(
        format: "label CONTAINS %@ OR label CONTAINS %@ OR label CONTAINS %@", "열을 제안했어요",
        "거래 열을 제안하지 못했어요", "열 제안을 확인하지 못했어요")
    ).firstMatch
    XCTAssertTrue(suggestionFinished.waitForExistence(timeout: 360))
    attachText(
      suggestionFinished.label, named: "Native table proposal completed before user correction")
  }

  private func mapTableColumns(_ app: XCUIApplication, _ webView: XCUIElement) {
    selectChoice(app, webView, "가맹점 열", "1열 · 가맹점")
    selectChoice(app, webView, "이용금액 열", "4열 · 이용금액")
    selectChoice(app, webView, "거래 날짜 열", "3열 · 거래일자")
  }

  /// On the table review's last step: names the card issuer and kind, then ticks the approval.
  private func approveTableRows(_ app: XCUIApplication, _ webView: XCUIElement) {
    let tableIssuer = webView.textFields["이 표의 카드사"]
    XCTAssertTrue(tableIssuer.waitForExistence(timeout: 15))
    focusVisibleField(app, tableIssuer)
    tableIssuer.typeText("시험카드")
    dismissKeyboard()
    XCTAssertEqual(tableIssuer.value as? String, "시험카드")
    selectChoice(app, webView, "선택한 행의 거래 종류", "소비")
    let approval = firstElement(
      in: webView.descendants(matching: .any), labelled: tableApprovalLabel)
    XCTAssertTrue(approval.waitForExistence(timeout: 15))
    turnOn(app, approval)
  }

  private func selectNextRowBatch(_ app: XCUIApplication, _ webView: XCUIElement) {
    XCTAssertEqual(includedRowCount(webView), 100)
    XCTAssertEqual(webView.switches["2행 포함"].value as? String, "1")
    selectChoice(
      app, webView, "다른 행 묶음 선택", "101~102번째 읽을 수 있는 행",
      expectedValue: "선택하면 현재 선택한 행을 바꿉니다")
    XCTAssertEqual(includedRowCount(webView), 2)
    XCTAssertEqual(webView.switches["2행 포함"].value as? String, "0")
    XCTAssertEqual(webView.switches["102행 포함"].value as? String, "1")
    XCTAssertEqual(webView.switches["103행 포함"].value as? String, "1")
  }

  private func includedRowCount(_ webView: XCUIElement) -> Int {
    webView.switches.matching(
      NSPredicate(format: "label ENDSWITH %@ AND value == %@", "행 포함", "1")
    ).count
  }

  private func cancelCategorySuggestionAndReselect(_ app: XCUIApplication, _ webView: XCUIElement) {
    tapTableButton(app, webView, "선택한 행으로 거래 미리보기")
    XCTAssertTrue(
      firstElement(in: webView.staticTexts, labelContaining: "분류 제안받는 중")
        .waitForExistence(timeout: 30))
    tapTableButton(app, webView, "분류 제안 중지")
    let stopped = webView.staticTexts["분류 제안을 중지했어요. 선택한 내역은 유지됩니다."]
    XCTAssertTrue(stopped.waitForExistence(timeout: 30))
    XCTAssertTrue(webView.buttons["이전"].waitForExistence(timeout: 15))
    openPreviewRow(app, webView, position: 1, merchant: "테스트식당")
    openPreviewRow(app, webView, position: 2, merchant: "다정카페")
    let categories = webView.otherElements.matching(NSPredicate(format: "label == %@", "카테고리"))
    XCTAssertGreaterThan(categories.count, 0)
    XCTAssertEqual(categories.matching(NSPredicate(format: "value != %@", "기타")).count, 0)
    attachText(app.debugDescription, named: "Native category stop leaves the rows in 기타")
    attachScreenshot(of: app, named: "Native category stop leaves the rows in 기타")

    tapStep(app, webView.buttons["이전"], shows: webView.buttons["표 구조 확인"])
    tapStep(app, webView.buttons["표 구조 확인"], shows: webView.buttons["표 확인 닫기"])
    mapTableColumns(app, webView)
    let rowSelection = webView.buttons["날짜·금액을 읽을 수 있는 행 선택"]
    tapStep(app, webView.buttons["다음"].firstMatch, shows: rowSelection)
    tapTableButton(app, webView, "날짜·금액을 읽을 수 있는 행 선택")
    scrollAndTap(
      webView.buttons["행 선택 해제"].firstMatch, in: webView, direction: .down, maximumSwipes: 12)
    for rowLabel in ["2행 포함", "3행 포함"] {
      let rowSwitch = webView.switches.matching(NSPredicate(format: "label == %@", rowLabel))
        .firstMatch
      scrollAndTap(rowSwitch, in: webView, direction: .up, maximumSwipes: 8)
    }
    tapStep(app, webView.buttons["다음"].firstMatch, shows: webView.textFields["이 표의 카드사"])
    approveTableRows(app, webView)
  }

  private func assertFailedSectionShown(
    _ app: XCUIApplication, _ webView: XCUIElement, originalCardText: String
  ) {
    let failure = firstElement(
      in: webView.descendants(matching: .any), labelContaining: "결제 내역을 찾지 못했어요.")
    XCTAssertTrue(failure.waitForExistence(timeout: 360))
    let cardText = webView.textViews["카드 사용 원문"]
    XCTAssertEqual(cardText.value as? String, originalCardText)

    let failedPosition = webView.descendants(matching: .any).matching(
      NSPredicate(format: "label BEGINSWITH %@", "읽지 못한 부분 · ")
    ).firstMatch
    XCTAssertTrue(failedPosition.waitForExistence(timeout: 15))
    let positionFraction = failedPosition.label.components(separatedBy: " · ").last ?? ""
    let sectionNumbers = positionFraction.components(separatedBy: "/").compactMap { Int($0) }
    // Jev finds no payment in the second row, a customer-service notice.
    XCTAssertEqual(sectionNumbers, [2, 3])

    let failedTextDisclosure = firstElement(
      in: webView.descendants(matching: .any), labelled: "읽지 못한 원문 보기")
    scrollAndTap(failedTextDisclosure, in: webView, direction: .up, maximumSwipes: 6)
    let cardTextLines = originalCardText.components(separatedBy: "\n")
    XCTAssertEqual(cardTextLines.count, 4)
    let failedSection = sectionNumbers[0]
    let excerpt =
      cardTextLines[0] + "\n" + cardTextLines[failedSection] + (failedSection < 3 ? "\n" : "")
    XCTAssertTrue(
      firstElement(in: webView.staticTexts, labelled: excerpt).waitForExistence(timeout: 15))
    XCTAssertFalse(webView.textFields.matching(identifier: "가맹점").firstMatch.exists)
    attachScreenshot(of: app, named: "Failed section Jev could not read")

    scrollUntilHittable(cardText, in: webView, direction: .down, maximumSwipes: 6)
    XCTAssertTrue(cardText.isHittable)
    tapToFocus(cardText)
    cardText.typeText(" ")
    waitForDisappearance(of: failedPosition, timeout: 10)
  }

  private func editIssuersInBulk(
    _ app: XCUIApplication, _ webView: XCUIElement, originalCardText: String
  ) {
    let bulkIssuer = webView.textFields["적용할 카드사"]
    let bulkTools = firstElement(in: webView.descendants(matching: .any), labelled: "한 번에 바꾸기")
    let reviewRows = reviewList(webView)
    tapStep(app, bulkTools, shows: bulkIssuer, within: reviewRows)
    let applyBulkIssuer = webView.buttons["미리보기 2건의 카드사 변경"]
    XCTAssertTrue(bulkIssuer.waitForExistence(timeout: 15))
    XCTAssertFalse(applyBulkIssuer.isEnabled)
    focusVisibleField(app, bulkIssuer, within: reviewRows)
    bulkIssuer.typeText("하나카드")
    dismissKeyboard()
    let issuers = webView.textFields.matching(identifier: "카드사")
    XCTAssertEqual(issuers.count, 2)
    XCTAssertEqual(issuers.element(boundBy: 0).value as? String, "시험카드")
    tapVisibleControl(app, applyBulkIssuer, within: reviewRows)
    for issuerIndex in 0..<2 {
      XCTAssertEqual(issuers.element(boundBy: issuerIndex).value as? String, "하나카드")
    }

    tapVisibleControl(app, bulkTools, within: reviewRows)
    waitForDisappearance(of: bulkIssuer, timeout: 10)
    let secondIssuer = issuers.element(boundBy: 1)
    focusVisibleField(app, secondIssuer, within: reviewRows)
    // Put the caret beyond the short existing value, then use actual
    // keyboard deletion rather than a transient selection menu.
    secondIssuer.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    secondIssuer.typeText(
      String(repeating: XCUIKeyboardKey.delete.rawValue, count: "하나카드".count))
    XCTAssertEqual(secondIssuer.value as? String, "")
    secondIssuer.typeText("우리카드")
    dismissKeyboard()
    XCTAssertEqual(secondIssuer.value as? String, "우리카드")
    XCTAssertEqual(issuers.element(boundBy: 0).value as? String, "하나카드")
    assertCardTextKept(app, webView, originalCardText: originalCardText)
    attachText(app.debugDescription, named: "Native bulk issuer edit and individual override")
  }

  private func editAmountAndResumeDraft(
    _ app: XCUIApplication, _ webView: XCUIElement, originalCardText: String
  ) -> XCUIElement {
    let firstAmount = webView.textFields.matching(identifier: "금액").element(boundBy: 0)
    XCTAssertEqual(firstAmount.value as? String, "9,000")
    tapToFocus(firstAmount)
    selectAllText(in: firstAmount, app: app)
    firstAmount.typeText("9100")
    dismissKeyboard()
    XCTAssertEqual(firstAmount.value as? String, "9,100")
    let keep = webView.buttons["원문과 확인 내역 보관"]
    tapUntilShown(importDraftKeptNotice(webView), by: keep) { tapRevealed(keep, in: webView) }

    let restarted = relaunch(app)
    tapAfterAppearing(restarted.buttons["소비 가져오기"].firstMatch, timeout: 30)
    let resume = restarted.buttons["가져오기 초안 이어 쓰기"]
    XCTAssertTrue(resume.waitForExistence(timeout: 20))
    tapUntilShown(reviewList(restarted), by: resume) { resume.tap() }
    openPreviewRow(app, restarted, position: 1, merchant: "테스트식당")
    openPreviewRow(app, restarted, position: 2, merchant: "다정카페")
    let amounts = restarted.textFields.matching(identifier: "금액")
    XCTAssertEqual(amounts.element(boundBy: 0).value as? String, "9,100")
    XCTAssertEqual(amounts.element(boundBy: 1).value as? String, "5,000")
    assertCardTextKept(app, restarted, originalCardText: originalCardText)
    return restarted
  }

  /// The source text stays behind the review: back to the input step, compare, then forward again.
  private func assertCardTextKept(
    _ app: XCUIApplication, _ webView: XCUIElement, originalCardText: String
  ) {
    let cardText = webView.textViews["카드 사용 원문"]
    tapStep(app, webView.buttons["이전"], shows: cardText)
    XCTAssertEqual(cardText.value as? String, originalCardText)
    tapStep(app, webView.buttons["읽은 내역 2건 보기"], shows: webView.buttons["확인한 내역 2건 등록"])
  }

  /// WebKit can drop a tap that lands while a live refresh commits. A step control is tapped again
  /// only while what it shows has not appeared: a blind retry would skip a step or fold a section.
  private func tapStep(
    _ app: XCUIApplication, _ control: XCUIElement, shows next: XCUIElement,
    within region: XCUIElement? = nil
  ) {
    XCTAssertTrue(control.waitForExistence(timeout: 15))
    tapUntilShown(next, by: control) { tapVisibleControl(app, control, within: region) }
  }

  /// Repeats a tap WebKit may have dropped while what it shows has not appeared. Only for a tap
  /// that is harmless to land twice, such as a step, a keep or a resume.
  private func tapUntilShown(_ next: XCUIElement, by control: XCUIElement, tap: () -> Void) {
    for _ in 0..<switchTaps {
      tap()
      if next.waitForExistence(timeout: stepSettleTimeout) { return }
    }
    XCTFail("\(control.label) never showed \(next.label) after \(switchTaps) taps")
  }

  /// Opens a compact preview row; a collapsed row keeps its fields out of the accessibility tree.
  private func openPreviewRow(
    _ app: XCUIApplication, _ webView: XCUIElement, position: Int, merchant: String
  ) {
    let editor = firstElement(in: webView.otherElements, labelled: "\(position)번 내역 수정")
    if editor.exists { return }
    let summary = firstElement(in: webView.buttons, labelContaining: merchant)
    XCTAssertTrue(summary.waitForExistence(timeout: 15))
    for _ in 0..<switchTaps {
      tapVisibleControl(app, summary, within: reviewList(webView))
      if editor.waitForExistence(timeout: switchSettleTimeout) { return }
    }
    XCTFail("Preview row \(position) never opened after \(switchTaps) taps")
  }

  private func importDraftKeptNotice(_ webView: XCUIElement) -> XCUIElement {
    webView.staticTexts["원문과 확인 내역을 이 기기에 암호화해 보관했어요."]
  }

  /// The review step's tools and rows scroll inside this group, between the pinned header and actions.
  private func reviewList(_ webView: XCUIElement) -> XCUIElement {
    firstElement(in: webView.otherElements, labelled: "가져온 내역")
  }

  private func launchApp() -> XCUIApplication {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: appBundleIdentifier)
    app.launch()
    return app
  }

  @discardableResult
  private func relaunch(_ app: XCUIApplication) -> XCUIElement {
    app.terminate()
    app.launch()
    return app.webViews.firstMatch
  }

  @discardableResult
  private func relaunchAndWaitForTotal(_ app: XCUIApplication, _ total: String) -> XCUIElement {
    let webView = relaunch(app)
    XCTAssertTrue(webView.staticTexts[total].firstMatch.waitForExistence(timeout: 30))
    return webView
  }

  /// Signs up through the form, or, in a suite case started from a seeded session, waits for that session.
  private func startSignedUp(
    _ webView: XCUIElement, name: String, email: String,
    fieldLookup: RegistrationFieldLookup = .position
  ) {
    if sessionIsSeeded {
      awaitSeededSession(webView)
      return
    }
    registerAccount(webView, name: name, email: email, fieldLookup: fieldLookup)
  }

  /// Signs in through the form, or, in a suite case started from a seeded session, waits for that session.
  private func startSignedIn(_ webView: XCUIElement, email: String, password: String) {
    if sessionIsSeeded {
      awaitSeededSession(webView)
      return
    }
    logIn(webView, email: email, password: password)
  }

  /// idle-stall-starts.ts marks the launch as seeded by this activity's name.
  private func awaitSeededSession(_ webView: XCUIElement) {
    XCTContext.runActivity(named: "Seeded session: signed in without the auth form") { _ in
      XCTAssertTrue(
        webView.buttons["설정 열기"].waitForExistence(timeout: seededSessionTimeout),
        "The seeded session never reached the signed-in screen")
    }
  }

  /// The sign-up form's required checkbox (`categoryAgreement` in domain/jev-category.ts).
  private let categoryAgreement =
    "분류 제안을 받고, 가맹점 이름을 익명으로 최대 90일 보관하는 데 동의해요"

  private func registerAccount(
    _ webView: XCUIElement, name: String, email: String,
    fieldLookup: RegistrationFieldLookup = .position
  ) {
    tapAfterAppearing(authModeTab("가입", in: webView), timeout: 30)
    let createLedger = webView.buttons["내 가계부 만들기"]
    XCTAssertTrue(createLedger.waitForExistence(timeout: 30))
    raiseAuthForm(in: webView)
    switch fieldLookup {
    case .position:
      typeText(name, into: webView.textFields.element(boundBy: 0))
      typeText(email, into: webView.textFields.element(boundBy: 1))
    case .placeholder:
      typeText(name, into: webView.textFields["가계부에서 사용할 이름"])
      typeText(email, into: webView.textFields["hello@example.com"])
    }
    typeText(testPassword, into: authPasswordField(in: webView))
    tapRevealed(webView.switches[categoryAgreement], in: webView)
    createLedger.tap()
  }

  /// The signed-out form's 로그인/가입 tab. It precedes the same-named submit button, and the query
  /// leaves WebKit's element type for role="tab" open; logIn taps the last 로그인 button for that reason.
  private func authModeTab(_ label: String, in webView: XCUIElement) -> XCUIElement {
    webView.descendants(matching: .any)[label].firstMatch
  }

  private func logIn(
    _ webView: XCUIElement, email: String, password: String, appearanceTimeout: TimeInterval = 30
  ) {
    tapAfterAppearing(authModeTab("로그인", in: webView), timeout: appearanceTimeout)
    raiseAuthForm(in: webView)
    typeText(email, into: webView.textFields["hello@example.com"])
    typeText(password, into: authPasswordField(in: webView))
    let signInButtons = webView.buttons.matching(identifier: "로그인")
    tapRevealed(signInButtons.element(boundBy: signInButtons.count - 1), in: webView)
  }

  /// The import dialog's mode buttons carry aria-pressed, which WebKit exposes to XCUITest as switches.
  private func importMode(_ label: String, in webView: XCUIElement) -> XCUIElement {
    webView.switches[label]
  }

  private func openManualEntry(_ webView: XCUIElement) {
    tapRevealed(webView.buttons["소비 가져오기"].firstMatch, in: webView)
    XCTAssertTrue(importMode("직접 기록", in: webView).waitForExistence(timeout: 15))
    selectImportMode("직접 기록", in: webView)
  }

  /// WebKit can drop a tap that lands while a live refresh commits; choosing the same mode again is harmless.
  private func selectImportMode(_ label: String, in webView: XCUIElement) {
    let mode = importMode(label, in: webView)
    let selected = NSPredicate(format: "value == %@", "1")
    for _ in 0..<importModeTaps {
      tapRevealed(mode, in: webView)
      let modeTaken = XCTNSPredicateExpectation(predicate: selected, object: mode)
      if XCTWaiter.wait(for: [modeTaken], timeout: importModeSettleTimeout) == .completed { return }
    }
    XCTFail("\(label) mode never took the tap")
  }

  /// Each saved entry closes the sheet, so a new manual form starts with 더 보기 folded.
  private func revealMoreManualFields(_ webView: XCUIElement) {
    let more = firstElement(in: webView.descendants(matching: .any), labelled: "더 보기")
    tapRevealed(more, in: webView)
    XCTAssertTrue(
      firstElement(in: webView.otherElements, labelled: "카드 소유자").waitForExistence(timeout: 15))
  }

  private func fillManualEntry(_ webView: XCUIElement, merchant: String, amount: String) {
    typeText(merchant, into: webView.textFields["가맹점 이름"])
    typeText(manualEntryIssuer, into: webView.textFields["삼성 / 현금"])
    typeText(amount, into: webView.textFields["0"])
  }

  /// Logs in to the shared conflict ledger, opens category review and sets the other café; returns the review button.
  private func openConflictLedgerReview(_ app: XCUIApplication, _ webView: XCUIElement)
    -> XCUIElement
  {
    startSignedIn(webView, email: conflictAccountEmail, password: testPassword)
    XCTAssertTrue(webView.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
    let categoryReview = webView.buttons.matching(
      NSPredicate(format: "label BEGINSWITH %@", "분류 확인")
    ).firstMatch
    categoryReview.tap()
    selectChoice(app, webView, "IOS OTHER CAFE 분류", "교통")
    return categoryReview
  }

  /// Asserts the conflict panel and its retry button are visible; returns the retry button.
  private func assertTransactionConflictShown(_ app: XCUIApplication, _ webView: XCUIElement)
    -> XCUIElement
  {
    let conflictHeading = firstElement(
      in: webView.otherElements, labelled: "IOS CONFLICT CAFE 내역이 다른 기기에서 바뀌었어요")
    XCTAssertTrue(conflictHeading.waitForExistence(timeout: 20))
    XCTAssertTrue(conflictHeading.isHittable)
    let retrySave = webView.buttons["요청 값으로 다시 저장"]
    XCTAssertTrue(retrySave.waitForExistence(timeout: 20))
    XCTAssertTrue(retrySave.isHittable)
    attachScreenshot(of: app, named: "Native transaction conflict visible")
    return retrySave
  }

  /// Waits for the second real conflict's latest payer and consumer snapshot.
  private func waitForConflictSnapshot(_ webView: XCUIElement, testerNameCount: Int) {
    let conflictPanel = webView.otherElements.matching(
      NSPredicate(format: "label BEGINSWITH %@", "소비 내역 수정 충돌")
    ).firstMatch
    let latestSnapshot = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in
        conflictPanel.staticTexts.matching(identifier: "iOS Conflict Tester").count
          == testerNameCount
      }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [latestSnapshot], timeout: 20), .completed)
  }

  private func editPeople(
    _ app: XCUIApplication, _ webView: XCUIElement, merchant: String, choiceLabel: String,
    choiceValue: String
  ) {
    let editButton = firstElement(
      in: webView.descendants(matching: .any), labelled: "\(merchant) 사람 정보 수정")
    tapAfterAppearing(editButton, timeout: 15)
    selectChoice(app, webView, choiceLabel, choiceValue)
    scrollAndTap(webView.buttons["사람 정보 저장"], in: webView, direction: .up, maximumSwipes: 3)
  }

  /// Opens the server's latest design from the design conflict panel; returns its preview disclosure.
  private func openLatestDesignPreview(_ webView: XCUIElement) -> XCUIElement {
    let conflictHeading = firstElement(in: webView.otherElements, labelled: "다른 기기에서 디자인을 변경했어요")
    XCTAssertTrue(conflictHeading.waitForExistence(timeout: 20))
    XCTAssertTrue(conflictHeading.isHittable)
    let latestDesignPreview = firstElement(
      in: webView.descendants(matching: .any), labelled: "서버 최신 디자인 미리보기")
    tapAfterAppearing(latestDesignPreview, timeout: 15)
    XCTAssertTrue(webView.staticTexts["복숭아 다이어리"].waitForExistence(timeout: 15))
    return latestDesignPreview
  }

  private func saveDiaryFilter(
    _ app: XCUIApplication, _ webView: XCUIElement, filterLabel: String, value: String
  ) {
    tapRevealed(webView.buttons["다이어리 꾸미기"], in: webView)
    tapRevealed(webView.buttons["이번 달, 우리의 소비 편집"], in: webView)
    selectChoice(app, webView, filterLabel, value)
    tapRevealed(webView.buttons["꾸민 다이어리 저장"], in: webView)
    XCTAssertTrue(webView.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))
  }

  /// A dropped long press shows no edit menu; pressing again is harmless. Callers check the replaced text.
  private func selectAllText(in field: XCUIElement, app: XCUIApplication) {
    let selectAll = app.descendants(matching: .any).matching(
      NSPredicate(format: "label IN %@", ["Select All", "전체 선택"])
    ).firstMatch
    for _ in 0..<editMenuPresses {
      field.press(forDuration: 1.2)
      if selectAll.waitForExistence(timeout: editMenuTimeout) {
        selectAll.tap()
        return
      }
    }
    XCTFail(
      "\(field.label): the edit menu never showed Select All after \(editMenuPresses) presses")
  }

  private func tapTableButton(_ app: XCUIApplication, _ webView: XCUIElement, _ title: String) {
    let button = webView.buttons[title].firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: 15))
    tapVisibleControl(app, button)
  }

  private func selectCategory(_ app: XCUIApplication, _ webView: XCUIElement, _ category: String) {
    selectChoice(app, webView, "카테고리", category)
  }

  /// WebKit can drop a tap that lands while a live refresh commits; a checkbox is tapped again only while it stays off.
  private func turnOn(_ app: XCUIApplication, _ checkbox: XCUIElement) {
    let isOn = NSPredicate(format: "value == %@", "1")
    for _ in 0..<switchTaps {
      if (checkbox.value as? String) == "1" { return }
      tapVisibleControl(app, checkbox)
      let tapTaken = XCTNSPredicateExpectation(predicate: isOn, object: checkbox)
      if XCTWaiter.wait(for: [tapTaken], timeout: switchSettleTimeout) == .completed { return }
    }
    XCTFail("\(checkbox.label) never turned on after \(switchTaps) taps")
  }

  private func tapVisibleControl(
    _ app: XCUIApplication, _ control: XCUIElement, within region: XCUIElement? = nil
  ) {
    revealVisibleControl(app, control, within: region)
    tapCenter(of: control, in: app)
  }

  /// Focuses a field the dialog may have scrolled away, through its center as tapVisibleControl taps.
  private func focusVisibleField(
    _ app: XCUIApplication, _ field: XCUIElement, within region: XCUIElement? = nil
  ) {
    revealVisibleControl(app, field, within: region)
    let fieldTopBeforeTap = field.frame.minY
    XCTContext.runActivity(named: "Focus field: \(field.label)") { _ in
      focusTappedAt = Date()
      tapCenter(of: field, in: app)
    }
    recordKeyboard(at: .focus, fieldShift: field.frame.minY - fieldTopBeforeTap)
  }

  /// WebKit reports a control clipped by its scroller, or under a pinned footer, as hittable, so
  /// neither isHittable nor the screen edge proves it can take a tap. A control in a labelled
  /// scrolling region is brought inside that region's box; any other, to the screen's middle band.
  private func revealVisibleControl(
    _ app: XCUIApplication, _ control: XCUIElement, within region: XCUIElement?
  ) {
    if let region {
      revealInside(region, control, app)
    } else {
      revealInMiddleBand(app, control)
    }
    XCTAssertTrue(control.isHittable, "\(control.label) is not hittable")
  }

  /// Drags the screen's middle until the control's center reaches the middle band or stops moving.
  private func revealInMiddleBand(_ app: XCUIApplication, _ control: XCUIElement) {
    let visibleArea = app.frame.insetBy(dx: 20, dy: 50)
    let middleBand = (top: app.frame.height * 0.2, bottom: app.frame.height * 0.7)
    let maximumDrags = 12
    let stillMovement: CGFloat = 1
    // The diary editor is wider than a phone screen, so only the control's center must be on screen.
    let isOnScreen = { visibleArea.contains(CGPoint(x: control.frame.midX, y: control.frame.midY)) }
    for _ in 0..<maximumDrags {
      let centerY = control.frame.midY
      let isInMiddleBand = centerY >= middleBand.top && centerY <= middleBand.bottom
      if control.isHittable && isOnScreen() && isInMiddleBand { break }

      let isAboveMiddleBand = centerY < middleBand.top
      let dragStart = app.coordinate(
        withNormalizedOffset: CGVector(dx: 0.5, dy: isAboveMiddleBand ? 0.5 : 0.7))
      let dragEnd = app.coordinate(
        withNormalizedOffset: CGVector(dx: 0.5, dy: isAboveMiddleBand ? 0.8 : 0.4))
      dragStart.press(
        forDuration: 0.05, thenDragTo: dragEnd, withVelocity: .default,
        thenHoldForDuration: dragSettleSeconds)
      if abs(control.frame.midY - centerY) < stillMovement { break }
    }

    XCTAssertTrue(isOnScreen(), "\(control.label): its center must be on the visible screen")
  }

  /// Drags inside the region's visible box, never longer than the control's distance from its
  /// middle: a drag outside the region scrolls nothing, and a longer one overshoots past its edge.
  private func revealInside(_ region: XCUIElement, _ control: XCUIElement, _ app: XCUIApplication) {
    let maximumDrags = 12
    let longestDragShare: CGFloat = 0.4
    let shortestDrag: CGFloat = 24
    let stillMovement: CGFloat = 1
    let origin = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
    let isInside = {
      let visibleBox = region.frame.intersection(app.frame)
      let margin = min(control.frame.height, visibleBox.height) / 2
      return control.frame.midY >= visibleBox.minY + margin
        && control.frame.midY <= visibleBox.maxY - margin
    }
    XCTAssertTrue(region.waitForExistence(timeout: 15), "\(region.label) never appeared")
    for _ in 0..<maximumDrags {
      if isInside() { break }

      let visibleBox = region.frame.intersection(app.frame)
      let centerY = control.frame.midY
      let offset = centerY - visibleBox.midY
      let dragLength = min(max(abs(offset), shortestDrag), visibleBox.height * longestDragShare)
      let contentShift: CGFloat = offset > 0 ? -dragLength : dragLength
      let dragStart = origin.withOffset(
        CGVector(dx: visibleBox.midX, dy: visibleBox.midY - contentShift / 2))
      let dragEnd = origin.withOffset(
        CGVector(dx: visibleBox.midX, dy: visibleBox.midY + contentShift / 2))
      dragStart.press(
        forDuration: 0.05, thenDragTo: dragEnd, withVelocity: .default,
        thenHoldForDuration: dragSettleSeconds)
      if abs(control.frame.midY - centerY) < stillMovement { break }
    }
    XCTAssertTrue(isInside(), "\(control.label) is not inside the visible \(region.label)")
  }

  private func tapCenter(of control: XCUIElement, in app: XCUIApplication) {
    let controlFrame = control.frame
    let controlCenter = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(
      CGVector(dx: controlFrame.midX, dy: controlFrame.midY))
    controlCenter.tap()
  }

  /// WebKit can drop the tap that opens a select's menu, or the option tap, while a live refresh commits.
  private func selectChoice(
    _ app: XCUIApplication, _ webView: XCUIElement, _ label: String, _ value: String,
    expectedValue: String? = nil
  ) {
    let control = firstElement(in: webView.otherElements, labelled: label)
    XCTAssertTrue(control.waitForExistence(timeout: 15))
    let shownValue = expectedValue ?? value
    // Every Button labelled with a choice in the recorded runs is a cell of the open select menu.
    let option = app.buttons[value].firstMatch
    var failedStep = ""
    for _ in 0..<choiceAttempts {
      if !option.exists {
        XCTContext.runActivity(named: "Open select menu: \(label)") { _ in
          tapVisibleControl(app, control)
        }
        attachText(app.debugDescription, named: "Native selection accessibility: \(label)")
        guard option.waitForExistence(timeout: menuOptionTimeout) else {
          failedStep = "the menu never showed \(value)"
          continue
        }
      }
      option.tap()
      guard hasClosed(menuShowing: option) else {
        failedStep = "the menu stayed open after tapping \(value)"
        continue
      }
      // A closed menu means the tap took; a wrong value then is the app's, so it is not retried.
      let shown = XCTNSPredicateExpectation(
        predicate: NSPredicate(format: "value == %@", shownValue), object: control)
      XCTAssertEqual(
        XCTWaiter.wait(for: [shown], timeout: choiceValueTimeout), .completed,
        "\(label): shows \((control.value as? String) ?? "nothing") instead of \(shownValue)")
      return
    }
    XCTFail("\(label): \(failedStep) after \(choiceAttempts) attempts")
  }

  private func hasClosed(menuShowing option: XCUIElement) -> Bool {
    let menuClosed = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "exists == false"), object: option)
    return XCTWaiter.wait(for: [menuClosed], timeout: menuCloseTimeout) == .completed
  }

  /// The manual form's 날짜 as shown now (`yyyy-MM-dd`): an unedited one follows the clock on re-render.
  private func shownManualDate(_ webView: XCUIElement) -> String? {
    guard let shown = choiceValue(webView, "날짜") else { return nil }
    let yearMonthDay = shown.split(whereSeparator: { !$0.isNumber }).compactMap { Int($0) }
    guard yearMonthDay.count == 3 else { return nil }
    return String(format: "%04d-%02d-%02d", yearMonthDay[0], yearMonthDay[1], yearMonthDay[2])
  }

  /// Taps one of the diary toolbar's theme swatches or font specimens, named by its Korean label.
  /// A radio is idempotent, so a tap the live refresh dropped is simply tapped again.
  /// A revert of an unsaved choice looks the same as a dropped tap here; the web live-refresh specs cover reverts.
  private func chooseOption(_ webView: XCUIElement, _ name: String) {
    let option = radioOption(webView, name)
    guard option.waitForExistence(timeout: 15) else {
      attachText(webView.debugDescription, named: "Toolbar accessibility: \(name) missing")
      XCTFail("\(name): no such theme or font option")
      return
    }
    for _ in 0..<choiceAttempts {
      tapRevealed(option, in: webView)
      if isChosen(webView, name) { return }
    }
    attachText(webView.debugDescription, named: "Toolbar accessibility: \(name) not chosen")
    XCTFail("\(name): still not chosen after \(choiceAttempts) taps")
  }

  /// Waits for that swatch or specimen to read as chosen; WebKit reports a checked radio's value as 1.
  private func isChosen(_ webView: XCUIElement, _ name: String) -> Bool {
    let option = radioOption(webView, name)
    let chosen = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "value == %@ OR value == 1", "1"), object: option)
    return XCTWaiter.wait(for: [chosen], timeout: choiceValueTimeout) == .completed
  }

  /// WebKit exposes a native radio as a plain element, not a RadioButton; its value is 0 or 1, which
  /// tells it from the wrapping label of the same name.
  private func radioOption(_ webView: XCUIElement, _ name: String) -> XCUIElement {
    webView.descendants(matching: .any).matching(
      NSPredicate(
        format: "label == %@ AND (value == %@ OR value == %@ OR value == 0 OR value == 1)", name,
        "0", "1")
    ).firstMatch
  }

  private func choiceValue(_ webView: XCUIElement, _ label: String) -> String? {
    firstElement(in: webView.otherElements, labelled: label).value as? String
  }

  private func firstElement(in query: XCUIElementQuery, labelled label: String) -> XCUIElement {
    query.matching(NSPredicate(format: "label == %@", label)).firstMatch
  }

  private func firstElement(in query: XCUIElementQuery, labelContaining text: String)
    -> XCUIElement
  {
    query.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
  }

  private func typeText(_ text: String, into field: XCUIElement) {
    focus(field)
    field.typeText(text)
    dismissKeyboard()
  }

  /// The software keyboard covers the lower half of the screen, so a later tap there would land on a key.
  private func dismissKeyboard() {
    let keyboard = XCUIApplication().keyboards.firstMatch
    defer { focusTappedAt = nil }
    guard keyboard.exists else { return }
    recordKeyboard(at: .dismissal, fieldShift: nil)
    XCUIApplication().buttons["Done"].firstMatch.tap()
    waitForDisappearance(of: keyboard, timeout: 5)
  }

  /// A fresh simulator can hand focus back to the previous field after the first tap on a secure field.
  private func focus(_ field: XCUIElement) {
    let focused = NSPredicate(format: "hasKeyboardFocus == true")
    let fieldTopBeforeTap = field.exists ? field.frame.minY : nil
    for _ in 0..<focusAttempts {
      focusTappedAt = Date()
      field.tap()
      let gainedFocus = XCTNSPredicateExpectation(predicate: focused, object: field)
      if XCTWaiter.wait(for: [gainedFocus], timeout: 3) == .completed {
        recordKeyboard(at: .focus, fieldShift: fieldTopBeforeTap.map { field.frame.minY - $0 })
        return
      }
    }
    XCTFail("\(field.label) never took keyboard focus")
  }

  /// Taps a field whose focus the caller confirms by typing, recording the keyboard as focus() does.
  private func tapToFocus(_ field: XCUIElement) {
    let fieldTopBeforeTap = field.exists ? field.frame.minY : nil
    focusTappedAt = Date()
    field.tap()
    recordKeyboard(at: .focus, fieldShift: fieldTopBeforeTap.map { field.frame.minY - $0 })
  }

  private func authPasswordField(in webView: XCUIElement) -> XCUIElement {
    authPasswordIsPlainText ? webView.textFields["비밀번호"] : webView.secureTextFields.firstMatch
  }

  /// The auth form, where nearly every idle stall began, sits low enough that WebKit scrolls each
  /// field up as its keyboard opens; dragging the form up first leaves WebKit nothing to scroll.
  private func raiseAuthForm(in webView: XCUIElement) {
    let lowestField = authPasswordField(in: webView)
    XCTAssertTrue(lowestField.waitForExistence(timeout: revealTimeout))
    let revealLine = webView.frame.minY + webView.frame.height * authFormRevealFraction
    for _ in 0..<revealDrags {
      let fieldBottom = lowestField.frame.maxY
      if fieldBottom <= revealLine { return }
      let dragStart = webView.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.65))
      let dragEnd = webView.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35))
      dragStart.press(
        forDuration: 0.05, thenDragTo: dragEnd, withVelocity: .default,
        thenHoldForDuration: dragSettleSeconds)
      // The page has reached its end once a drag leaves the field where it was.
      if lowestField.frame.maxY == fieldBottom { return }
    }
  }

  /// Logs where the keyboard and its Done bar sat, for the idle-stall tallies; queries only, no taps.
  private func recordKeyboard(at moment: KeyboardMoment, fieldShift: CGFloat?) {
    let keyboard = XCUIApplication().keyboards.firstMatch
    let done = XCUIApplication().buttons["Done"].firstMatch
    let keyboardTop = keyboard.exists ? keyboard.frame.minY : nil
    let doneTop = done.exists ? done.frame.minY : nil
    let secondsSinceFocus = focusTappedAt.map { CGFloat(Date().timeIntervalSince($0)) }
    let formatMeasurement = { (amount: CGFloat?) in
      amount.map { String(format: "%.1f", $0) } ?? "none"
    }
    XCTContext.runActivity(
      named: "Keyboard at \(moment.rawValue): keyboardTop=\(formatMeasurement(keyboardTop))"
        + " doneTop=\(formatMeasurement(doneTop)) fieldShift=\(formatMeasurement(fieldShift))"
        + " secondsSinceFocus=\(formatMeasurement(secondsSinceFocus))"
    ) { _ in }
  }

  private func tapAfterAppearing(_ element: XCUIElement, timeout: TimeInterval) {
    XCTAssertTrue(element.waitForExistence(timeout: timeout))
    element.tap()
  }

  private func scrollUntilHittable(
    _ element: XCUIElement, in webView: XCUIElement, direction: ScrollDirection,
    maximumSwipes: Int
  ) {
    for _ in 0..<maximumSwipes {
      if element.isHittable { break }

      switch direction {
      case .up: webView.swipeUp()
      case .down: webView.swipeDown()
      }
    }
  }

  /// The open import dialog clips its content; a tap below its frame lands on the backdrop and closes it.
  private func visibleFrame(in webView: XCUIElement) -> CGRect {
    let importDialog = webView.otherElements.matching(
      NSPredicate(format: "label BEGINSWITH %@", importDialogLabelPrefix)
    ).firstMatch
    return importDialog.exists ? importDialog.frame : webView.frame
  }

  /// The app's fixed tab bar covers the bottom of the page, so a control can exist yet sit under it.
  private func tapRevealed(_ element: XCUIElement, in webView: XCUIElement) {
    let isRevealed = {
      element.isHittable && element.frame.midY > webView.frame.minY + statusBarClearance
        && element.frame.maxY <= self.visibleFrame(in: webView).maxY
    }
    XCTAssertTrue(element.waitForExistence(timeout: revealTimeout), "\(element) never appeared")
    for _ in 0..<revealDrags {
      if isRevealed() { break }
      let isAboveCenter = element.frame.midY < webView.frame.midY
      let dragStart = webView.coordinate(
        withNormalizedOffset: CGVector(dx: 0.5, dy: isAboveCenter ? 0.35 : 0.65))
      let dragEnd = webView.coordinate(
        withNormalizedOffset: CGVector(dx: 0.5, dy: isAboveCenter ? 0.65 : 0.35))
      dragStart.press(
        forDuration: 0.05, thenDragTo: dragEnd, withVelocity: .default,
        thenHoldForDuration: dragSettleSeconds)
    }

    XCTAssertTrue(isRevealed(), "\(element.label) is not hittable below the status bar")
    element.tap()
  }

  private func scrollAndTap(
    _ element: XCUIElement, in webView: XCUIElement, direction: ScrollDirection,
    maximumSwipes: Int
  ) {
    scrollUntilHittable(element, in: webView, direction: direction, maximumSwipes: maximumSwipes)
    XCTAssertTrue(element.isHittable)
    element.tap()
  }

  private func waitForDisappearance(of element: XCUIElement, timeout: TimeInterval) {
    let disappeared = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "exists == false"), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [disappeared], timeout: timeout), .completed)
  }

  private func waitUntilEnabled(_ element: XCUIElement, timeout: TimeInterval) {
    let enabled = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "exists == true AND enabled == true"), object: element)
    XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: timeout), .completed)
  }

  private func attachScreenshot(of app: XCUIApplication, named name: String) {
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.name = name
    screenshot.lifetime = .keepAlways
    add(screenshot)
  }

  private func attachText(_ text: String, named name: String) {
    let attachment = XCTAttachment(string: text)
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }

}
