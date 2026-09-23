import XCTest

final class SpeelyUITests: XCTestCase {
    func testDesignConflict() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        let login = web.buttons["이미 계정이 있나요? 로그인"]
        XCTAssertTrue(login.waitForExistence(timeout: 30)); login.tap()
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText("ios-design-conflict@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["로그인"].tap()
        let edit = web.buttons["다이어리 꾸미기"]
        XCTAssertTrue(edit.waitForExistence(timeout: 30)); edit.tap()
        selectChoice(app, web, "테마", "초록의 여유")
        selectChoice(app, web, "글꼴", "손글씨 느낌")
        web.buttons["변경 저장"].tap()
        let heading = web.otherElements.matching(NSPredicate(format: "label == %@", "다른 기기에서 디자인을 변경했어요")).firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: 20)); XCTAssertTrue(heading.isHittable)
        let preview = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "서버 최신 디자인 미리보기")).firstMatch
        XCTAssertTrue(preview.waitForExistence(timeout: 15)); preview.tap()
        XCTAssertTrue(web.staticTexts["복숭아 다이어리"].waitForExistence(timeout: 15))
        let retry = web.buttons["현재 편집으로 다시 저장"]
        for _ in 0..<8 { if retry.isHittable { break }; web.swipeUp() }
        XCTAssertTrue(retry.isHittable); retry.tap()
        // Loading the new conflict snapshot remounts the closed disclosure.
        XCTAssertTrue(preview.waitForExistence(timeout: 20))
        for _ in 0..<8 { if preview.isHittable { break }; web.swipeDown() }
        XCTAssertTrue(preview.isHittable); preview.tap()
        XCTAssertTrue(web.staticTexts["조용한 밤"].waitForExistence(timeout: 20))
        for _ in 0..<8 { if retry.isHittable { break }; web.swipeUp() }
        XCTAssertTrue(retry.isHittable)
        XCTAssertTrue(retry.isEnabled); retry.tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: retry)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 20), .completed)
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30)); web.buttons["다이어리 꾸미기"].tap()
        let theme = web.otherElements.matching(NSPredicate(format: "label == %@", "테마")).firstMatch
        let font = web.otherElements.matching(NSPredicate(format: "label == %@", "글꼴")).firstMatch
        XCTAssertEqual(theme.value as? String, "초록의 여유"); XCTAssertEqual(font.value as? String, "손글씨 느낌")
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "Restored design after two native conflicts"; shot.lifetime = .keepAlways; add(shot)
    }

    func testDesignConflictLatest() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        let login = web.buttons["이미 계정이 있나요? 로그인"]
        XCTAssertTrue(login.waitForExistence(timeout: 30)); login.tap()
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText("ios-design-conflict@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["로그인"].tap()
        let edit = web.buttons["다이어리 꾸미기"]
        XCTAssertTrue(edit.waitForExistence(timeout: 30)); edit.tap()
        selectChoice(app, web, "테마", "초록의 여유")
        selectChoice(app, web, "글꼴", "손글씨 느낌")
        web.buttons["변경 저장"].tap()
        let heading = web.otherElements.matching(NSPredicate(format: "label == %@", "다른 기기에서 디자인을 변경했어요")).firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: 20)); XCTAssertTrue(heading.isHittable)
        let preview = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "서버 최신 디자인 미리보기")).firstMatch
        XCTAssertTrue(preview.waitForExistence(timeout: 15)); preview.tap()
        XCTAssertTrue(web.staticTexts["복숭아 다이어리"].waitForExistence(timeout: 15))
        let latest = web.buttons["최신 디자인 사용"]
        for _ in 0..<8 { if latest.isHittable { break }; web.swipeUp() }
        XCTAssertTrue(latest.isHittable); latest.tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: latest)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 20), .completed)
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30)); web.buttons["다이어리 꾸미기"].tap()
        let theme = web.otherElements.matching(NSPredicate(format: "label == %@", "테마")).firstMatch
        let font = web.otherElements.matching(NSPredicate(format: "label == %@", "글꼴")).firstMatch
        XCTAssertEqual(theme.value as? String, "복숭아 다이어리"); XCTAssertEqual(font.value as? String, "단정하게")
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "Restored latest server design after native conflict"; shot.lifetime = .keepAlways; add(shot)
    }

    func testSessionRepeatedRestart() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        let create = web.buttons["내 가계부 만들기"]
        XCTAssertTrue(create.waitForExistence(timeout: 30))
        web.textFields["가계부에서 사용할 이름"].tap(); web.textFields["가계부에서 사용할 이름"].typeText("iOS Session Tester")
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText("ios-session-\(UUID().uuidString)@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        create.tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15)); web.buttons["직접 기록"].tap()
        web.textFields["가맹점 이름"].tap(); web.textFields["가맹점 이름"].typeText("IOS SESSION CAFE")
        web.textFields["삼성 / 현금"].tap(); web.textFields["삼성 / 현금"].typeText("Samsung")
        web.textFields["0"].tap(); web.textFields["0"].typeText("7300")
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))
        for round in 1...8 {
            XCTContext.runActivity(named: "Authenticated restart \(round) of 8") { _ in
                app.terminate(); app.launch(); web = app.webViews.firstMatch
                // Nonzero server amount only appears after all four parallel reads succeed.
                XCTAssertTrue(web.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))
                XCTAssertFalse(web.staticTexts["로그인이 필요합니다."].exists)
                XCTAssertFalse(web.staticTexts["로그인이 만료되었습니다."].exists)
            }
        }
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "Eight authenticated restarts retain 7300"; shot.lifetime = .keepAlways; add(shot)
    }

    func testTransactionConflict() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        let login = web.buttons["이미 계정이 있나요? 로그인"]
        XCTAssertTrue(login.waitForExistence(timeout: 30)); login.tap()
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText("ios-conflict@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["로그인"].tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        let review = web.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "분류 확인")).firstMatch
        review.tap()
        selectChoice(app, web, "IOS OTHER CAFE 분류", "교통")
        selectChoice(app, web, "IOS CONFLICT CAFE 분류", "쇼핑")
        web.buttons["IOS CONFLICT CAFE 확인"].tap()
        let heading = web.otherElements.matching(NSPredicate(format: "label == %@", "IOS CONFLICT CAFE 내역이 다른 기기에서 바뀌었어요")).firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: 20)); XCTAssertTrue(heading.isHittable)
        let retry = web.buttons["요청 값으로 다시 저장"]
        XCTAssertTrue(retry.waitForExistence(timeout: 20)); XCTAssertTrue(retry.isHittable)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "Native transaction conflict visible"; shot.lifetime = .keepAlways; add(shot)
        retry.tap()
        // Wait for the second real conflict's latest payer and consumer snapshot.
        let panel = web.otherElements.matching(NSPredicate(format: "label BEGINSWITH %@", "소비 내역 수정 충돌")).firstMatch
        let latest = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in panel.staticTexts.matching(identifier: "iOS Conflict Tester").count == 2 }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [latest], timeout: 20), .completed)
        XCTAssertTrue(retry.isEnabled); retry.tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: retry)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 20), .completed)
        let other = web.otherElements.matching(NSPredicate(format: "label == %@", "IOS OTHER CAFE 분류")).firstMatch
        XCTAssertEqual(other.value as? String, "교통")
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.staticTexts["11,000"].firstMatch.waitForExistence(timeout: 30))
    }

    func testPeopleConflict() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        let login = web.buttons["이미 계정이 있나요? 로그인"]
        XCTAssertTrue(login.waitForExistence(timeout: 30)); login.tap()
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText("ios-conflict@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["로그인"].tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        let review = web.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "분류 확인")).firstMatch
        review.tap()
        selectChoice(app, web, "IOS OTHER CAFE 분류", "교통")
        web.buttons["소비 내역"].tap()
        let edit = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "IOS CONFLICT CAFE 사람 정보 수정")).firstMatch
        XCTAssertTrue(edit.waitForExistence(timeout: 15)); edit.tap()
        selectChoice(app, web, "IOS CONFLICT CAFE 카드 소유자", "iOS Conflict Tester")
        let save = web.buttons["사람 정보 저장"]
        for _ in 0..<3 { if save.isHittable { break }; web.swipeUp() }
        XCTAssertTrue(save.isHittable); save.tap()
        let heading = web.otherElements.matching(NSPredicate(format: "label == %@", "IOS CONFLICT CAFE 내역이 다른 기기에서 바뀌었어요")).firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: 20)); XCTAssertTrue(heading.isHittable)
        let retry = web.buttons["요청 값으로 다시 저장"]
        XCTAssertTrue(retry.waitForExistence(timeout: 20)); XCTAssertTrue(retry.isHittable)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "Native transaction conflict visible"; shot.lifetime = .keepAlways; add(shot)
        retry.tap()
        // Wait for the second real conflict's latest payer and consumer snapshot.
        let panel = web.otherElements.matching(NSPredicate(format: "label BEGINSWITH %@", "소비 내역 수정 충돌")).firstMatch
        let latest = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in panel.staticTexts.matching(identifier: "iOS Conflict Tester").count == 3 }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [latest], timeout: 20), .completed)
        XCTAssertTrue(retry.isEnabled); retry.tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: retry)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 20), .completed)
        review.tap()
        let other = web.otherElements.matching(NSPredicate(format: "label == %@", "IOS OTHER CAFE 분류")).firstMatch
        XCTAssertEqual(other.value as? String, "교통")
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.staticTexts["11,000"].firstMatch.waitForExistence(timeout: 30))
    }

    func testPeopleConflictLatest() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        let login = web.buttons["이미 계정이 있나요? 로그인"]
        XCTAssertTrue(login.waitForExistence(timeout: 30)); login.tap()
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText("ios-conflict@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["로그인"].tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        let review = web.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "분류 확인")).firstMatch
        review.tap()
        selectChoice(app, web, "IOS OTHER CAFE 분류", "교통")
        web.buttons["소비 내역"].tap()
        let edit = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "IOS CONFLICT CAFE 사람 정보 수정")).firstMatch
        XCTAssertTrue(edit.waitForExistence(timeout: 15)); edit.tap()
        selectChoice(app, web, "IOS CONFLICT CAFE 카드 소유자", "iOS Conflict Tester")
        let save = web.buttons["사람 정보 저장"]
        for _ in 0..<3 { if save.isHittable { break }; web.swipeUp() }
        XCTAssertTrue(save.isHittable); save.tap()
        let heading = web.otherElements.matching(NSPredicate(format: "label == %@", "IOS CONFLICT CAFE 내역이 다른 기기에서 바뀌었어요")).firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: 20)); XCTAssertTrue(heading.isHittable)
        let retry = web.buttons["요청 값으로 다시 저장"]
        XCTAssertTrue(retry.waitForExistence(timeout: 20)); XCTAssertTrue(retry.isHittable)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "Native transaction conflict visible"; shot.lifetime = .keepAlways; add(shot)
        web.buttons["최신 내역 사용"].tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: retry)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 20), .completed)
        review.tap()
        let other = web.otherElements.matching(NSPredicate(format: "label == %@", "IOS OTHER CAFE 분류")).firstMatch
        XCTAssertEqual(other.value as? String, "교통")
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.staticTexts["11,000"].firstMatch.waitForExistence(timeout: 30))
    }

    func testTransactionConflictLatest() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        let login = web.buttons["이미 계정이 있나요? 로그인"]
        XCTAssertTrue(login.waitForExistence(timeout: 30)); login.tap()
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText("ios-conflict@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["로그인"].tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        let review = web.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "분류 확인")).firstMatch
        review.tap()
        selectChoice(app, web, "IOS OTHER CAFE 분류", "교통")
        selectChoice(app, web, "IOS CONFLICT CAFE 분류", "쇼핑")
        web.buttons["IOS CONFLICT CAFE 확인"].tap()
        let heading = web.otherElements.matching(NSPredicate(format: "label == %@", "IOS CONFLICT CAFE 내역이 다른 기기에서 바뀌었어요")).firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: 20)); XCTAssertTrue(heading.isHittable)
        let retry = web.buttons["요청 값으로 다시 저장"]
        XCTAssertTrue(retry.waitForExistence(timeout: 20)); XCTAssertTrue(retry.isHittable)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "Native transaction conflict visible"; shot.lifetime = .keepAlways; add(shot)
        web.buttons["최신 내역 사용"].tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: retry)
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 20), .completed)
        let other = web.otherElements.matching(NSPredicate(format: "label == %@", "IOS OTHER CAFE 분류")).firstMatch
        XCTAssertEqual(other.value as? String, "교통")
        let restored = web.otherElements.matching(NSPredicate(format: "label == %@", "IOS CONFLICT CAFE 분류")).firstMatch
        XCTAssertEqual(restored.value as? String, "카페")
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.staticTexts["11,000"].firstMatch.waitForExistence(timeout: 30))
    }

    func testDesignSaveRestart() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["내 가계부 만들기"].waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap(); web.textFields.element(boundBy: 0).typeText("iOS Design Save Tester")
        web.textFields.element(boundBy: 1).tap(); web.textFields.element(boundBy: 1).typeText("ios-design-save-\(UUID().uuidString.lowercased())@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["내 가계부 만들기"].tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30)); web.buttons["다이어리 꾸미기"].tap()
        selectChoice(app, web, "테마", "복숭아 다이어리")
        selectChoice(app, web, "글꼴", "손글씨 느낌")
        web.buttons["변경 저장"].tap()
        let waiting = web.buttons["저장 요청 이어서 확인"]
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND enabled == true"), object: waiting)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 60), .completed)
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        let resume = web.buttons["저장 요청 이어서 확인"]
        XCTAssertTrue(resume.waitForExistence(timeout: 30))
        for _ in 0..<6 { if resume.isHittable { break }; web.swipeUp() }
        XCTAssertTrue(resume.isHittable); resume.tap()
        let confirm = web.buttons["보관한 저장 요청 확인"]
        for _ in 0..<6 { if confirm.isHittable { break }; web.swipeUp() }
        XCTAssertTrue(confirm.isHittable)
        let recoveryShot = XCTAttachment(screenshot: app.screenshot()); recoveryShot.name = "Restored encrypted design save request"; recoveryShot.lifetime = .keepAlways; add(recoveryShot)
        confirm.tap()
        XCTAssertTrue(web.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 30))
        let cleared = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: resume)
        XCTAssertEqual(XCTWaiter.wait(for: [cleared], timeout: 20), .completed)
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30)); web.buttons["다이어리 꾸미기"].tap()
        let keep = web.buttons["디자인 기기에 보관"]
        let loaded = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND enabled == true"), object: keep)
        XCTAssertEqual(XCTWaiter.wait(for: [loaded], timeout: 20), .completed)
        XCTAssertFalse(web.buttons["저장 요청 이어서 확인"].exists)
        XCTAssertEqual(web.otherElements.matching(NSPredicate(format: "label == %@", "테마")).firstMatch.value as? String, "복숭아 다이어리")
        XCTAssertEqual(web.otherElements.matching(NSPredicate(format: "label == %@", "글꼴")).firstMatch.value as? String, "손글씨 느낌")
        web.buttons["편집 닫기"].tap()
        let screenshot = XCTAttachment(screenshot: app.screenshot()); screenshot.name = "Persisted design after lost response and two restarts"; screenshot.lifetime = .keepAlways; add(screenshot)
    }
    func testDesignDraftRestart() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["내 가계부 만들기"].waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap(); web.textFields.element(boundBy: 0).typeText("iOS Design Draft Tester")
        web.textFields.element(boundBy: 1).tap(); web.textFields.element(boundBy: 1).typeText("ios-design-draft-\(UUID().uuidString.lowercased())@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["내 가계부 만들기"].tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30)); web.buttons["다이어리 꾸미기"].tap()
        selectChoice(app, web, "테마", "복숭아 다이어리")
        selectChoice(app, web, "글꼴", "손글씨 느낌")
        web.buttons["디자인 기기에 보관"].tap()
        XCTAssertTrue(web.staticTexts["디자인을 이 기기에 암호화해 보관했어요."].waitForExistence(timeout: 20))
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["디자인 초안 이어 쓰기"].waitForExistence(timeout: 30)); web.buttons["디자인 초안 이어 쓰기"].tap()
        web.buttons["보관한 디자인으로 바꾸기"].tap()
        let theme = web.otherElements.matching(NSPredicate(format: "label == %@", "테마")).firstMatch
        XCTAssertTrue(theme.waitForExistence(timeout: 15)); XCTAssertEqual(theme.value as? String, "복숭아 다이어리")
        XCTAssertEqual(web.otherElements.matching(NSPredicate(format: "label == %@", "글꼴")).firstMatch.value as? String, "손글씨 느낌")
        web.buttons["변경 저장"].tap()
        XCTAssertTrue(web.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))
        XCTAssertTrue(web.staticTexts["서버에 저장된 디자인의 기기 초안을 정리했어요."].waitForExistence(timeout: 20))
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30)); web.buttons["다이어리 꾸미기"].tap()
        let keep = web.buttons["디자인 기기에 보관"]
        let loaded = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND enabled == true"), object: keep)
        XCTAssertEqual(XCTWaiter.wait(for: [loaded], timeout: 20), .completed)
        XCTAssertFalse(web.buttons["디자인 초안 이어 쓰기"].exists)
        XCTAssertEqual(web.otherElements.matching(NSPredicate(format: "label == %@", "테마")).firstMatch.value as? String, "복숭아 다이어리")
        XCTAssertEqual(web.otherElements.matching(NSPredicate(format: "label == %@", "글꼴")).firstMatch.value as? String, "손글씨 느낌")
        web.buttons["편집 닫기"].tap()
        let screenshot = XCTAttachment(screenshot: app.screenshot()); screenshot.name = "Persisted design after draft restart and server save"; screenshot.lifetime = .keepAlways; add(screenshot)
    }
    func testNativeMissingYear() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        let web = app.webViews.firstMatch
        let create = web.buttons["내 가계부 만들기"]
        XCTAssertTrue(create.waitForExistence(timeout: 30))
        web.textFields["가계부에서 사용할 이름"].tap(); web.textFields["가계부에서 사용할 이름"].typeText("iOS Missing Year Tester")
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText("ios-missing-year-\(UUID().uuidString)@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        create.tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        let source = web.textViews["카드 사용 원문"]
        XCTAssertTrue(source.waitForExistence(timeout: 15)); source.tap()
        source.typeText("신한카드 승인 5,000원 KRW 카페테스트 09/08 12:00 일시불")
        web.buttons["이 기기에서 내역 읽기"].tap()
        let submit = web.buttons["확인한 내역 1건 등록"]
        XCTAssertTrue(submit.waitForExistence(timeout: 240))
        XCTAssertEqual(web.textFields["가맹점"].value as? String, "카페테스트")
        XCTAssertEqual(web.textFields["금액"].value as? String, "5000")
        let tree = XCTAttachment(string: app.debugDescription); tree.name = "Missing year review accessibility"; tree.lifetime = .keepAlways; add(tree)
        let date = web.otherElements.matching(NSPredicate(format: "label == %@", "날짜")).firstMatch
        XCTAssertTrue(date.exists)
        XCTAssertTrue((date.value as? String ?? "").isEmpty)
        for _ in 0..<8 { if date.isHittable { break }; web.swipeUp() }
        let screenshot = XCTAttachment(screenshot: app.screenshot()); screenshot.name = "Missing year requires user confirmation"; screenshot.lifetime = .keepAlways; add(screenshot)
        for _ in 0..<8 { if submit.isHittable { break }; web.swipeUp() }
        XCTAssertTrue(submit.isHittable); submit.tap()
        XCTAssertTrue(web.buttons["확인한 내역 1건 등록"].exists)
    }

    func testAccountManualAndLocalModel() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 30))
        let attachment = XCTAttachment(string: app.debugDescription)
        attachment.name = "Synthetic simulator initial accessibility tree"
        attachment.lifetime = .keepAlways
        add(attachment)
        let create = web.buttons["내 가계부 만들기"]
        XCTAssertTrue(create.waitForExistence(timeout: 30))
        let fields = web.textFields
        XCTAssertEqual(fields.count, 2)
        fields.element(boundBy: 0).tap()
        fields.element(boundBy: 0).typeText("iOS Tester")
        fields.element(boundBy: 1).tap()
        fields.element(boundBy: 1).typeText("ios-\(UUID().uuidString.lowercased())@example.test")
        let password = web.secureTextFields.firstMatch
        password.tap()
        password.typeText("test-password-123!")
        create.tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        let direct = web.buttons["직접 기록"]
        XCTAssertTrue(direct.waitForExistence(timeout: 15))
        direct.tap()
        let merchant = web.textFields["가맹점 이름"]
        XCTAssertTrue(merchant.waitForExistence(timeout: 10))
        merchant.tap(); merchant.typeText("IOS TEST CAFE")
        let issuer = web.textFields["삼성 / 현금"]
        issuer.tap(); issuer.typeText("Samsung")
        let amount = web.textFields["0"]
        amount.tap(); amount.typeText("6500")
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.staticTexts["6,500"].waitForExistence(timeout: 20))
        app.terminate(); app.launch()
        XCTAssertTrue(app.webViews.firstMatch.staticTexts["6,500"].waitForExistence(timeout: 30))
        let restarted = app.webViews.firstMatch
        restarted.buttons["소비 가져오기"].firstMatch.tap()
        let source = restarted.textViews["카드 사용 원문"]
        XCTAssertTrue(source.waitForExistence(timeout: 15))
        source.tap()
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.timeZone = TimeZone(identifier: "Asia/Seoul")
        source.typeText("삼성카드 승인 9,000원 KRW IOSMODELCAFE \(formatter.string(from: Date())) 12:30 일시불")
        restarted.buttons["이 기기에서 내역 읽기"].tap()
        let importButton = restarted.buttons["확인한 내역 1건 등록"]
        XCTAssertTrue(importButton.waitForExistence(timeout: 240))
        XCTAssertEqual(restarted.textFields["가맹점"].value as? String, "IOSMODELCAFE")
        XCTAssertEqual(restarted.textFields["금액"].value as? String, "9000")
        importButton.tap()
        XCTAssertTrue(restarted.staticTexts["15,500"].waitForExistence(timeout: 30))

    }
    func testNativeServerModel() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 30))
        let create = web.buttons["내 가계부 만들기"]
        XCTAssertTrue(create.waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap()
        web.textFields.element(boundBy: 0).typeText("iOS Server Tester")
        web.textFields.element(boundBy: 1).tap()
        web.textFields.element(boundBy: 1).typeText("ios-server-\(UUID().uuidString.lowercased())@example.test")
        web.secureTextFields.firstMatch.tap()
        web.secureTextFields.firstMatch.typeText("test-password-123!")
        create.tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15))
        web.buttons["직접 기록"].tap()
        web.textFields["가맹점 이름"].tap(); web.textFields["가맹점 이름"].typeText("IOS SERVER CAFE")
        web.textFields["삼성 / 현금"].tap(); web.textFields["삼성 / 현금"].typeText("Samsung")
        web.textFields["0"].tap(); web.textFields["0"].typeText("6500")
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.staticTexts["6,500"].waitForExistence(timeout: 20))
        let prompt = web.textFields["원하는 다이어리 디자인"]
        prompt.tap(); prompt.typeText("복숭아 테마로 바꿔 줘. 기존 요소는 유지해.")
        web.buttons["디자인 생성"].tap()
        XCTAssertTrue(web.staticTexts["디자인을 만들었어요. 확인하고 저장하세요."].waitForExistence(timeout: 120))
        web.buttons["다이어리 꾸미기"].tap()
        web.buttons["변경 저장"].tap()
        web.buttons["소비 이야기"].tap()
        let question = web.textFields["소비 질문"]
        XCTAssertTrue(question.waitForExistence(timeout: 15))
        question.tap(); question.typeText("이번 달 내가 쓴 돈은 얼마야?")
        web.buttons["질문 보내기"].tap()
        let addResult = web.buttons["다이어리에 담기"]
        XCTAssertTrue(addResult.waitForExistence(timeout: 120))
        XCTAssertTrue(web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "6,500원이에요")).firstMatch.exists)
        addResult.tap()
        let saveDesign = web.buttons["꾸민 다이어리 저장"]
        XCTAssertTrue(saveDesign.waitForExistence(timeout: 15))
        saveDesign.tap()
        XCTAssertTrue(web.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))
        app.terminate(); app.launch()
        let restored = app.webViews.firstMatch
        XCTAssertTrue(restored.staticTexts["6,500"].firstMatch.waitForExistence(timeout: 30))
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Actual server model diary after process restart"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        restored.buttons["설정 열기"].tap()
        let logout = restored.buttons["이 계정에서 로그아웃"]
        XCTAssertTrue(logout.waitForExistence(timeout: 15)); logout.tap()
        XCTAssertTrue(restored.buttons["내 가계부 만들기"].waitForExistence(timeout: 30))
    }

    func testAccountDeletion() throws { try accountDeletion(remote: false) }
    func testRemoteAccountDeletion() throws { try accountDeletion(remote: true) }

    private func accountDeletion(remote: Bool) throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        let email = "ios-delete-\(UUID().uuidString.lowercased())@example.test"
        XCTAssertTrue(web.buttons["내 가계부 만들기"].waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap(); web.textFields.element(boundBy: 0).typeText("iOS Deletion Tester")
        web.textFields.element(boundBy: 1).tap(); web.textFields.element(boundBy: 1).typeText(email)
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["내 가계부 만들기"].tap()
        XCTAssertTrue(web.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15)); web.buttons["직접 기록"].tap()
        web.textFields["가맹점 이름"].tap(); web.textFields["가맹점 이름"].typeText("IOS DELETE PURCHASE")
        web.textFields["삼성 / 현금"].tap(); web.textFields["삼성 / 현금"].typeText("Samsung")
        web.textFields["0"].tap(); web.textFields["0"].typeText("6500")
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.staticTexts["6,500"].firstMatch.waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15)); web.buttons["직접 기록"].tap()
        web.textFields["가맹점 이름"].tap(); web.textFields["가맹점 이름"].typeText("IOS DELETE DRAFT")
        tapVisibleControl(app, web, web.buttons["작성 중인 기록 보관"])
        XCTAssertTrue(web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "이 기기에 초안을 보관했어요")).firstMatch.waitForExistence(timeout: 15))
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30)); web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15)); web.buttons["직접 기록"].tap()
        let restore = web.buttons["보관한 초안 이어 쓰기"]
        XCTAssertTrue(restore.waitForExistence(timeout: 15)); restore.tap()
        XCTAssertEqual(web.textFields["가맹점 이름"].value as? String, "IOS DELETE DRAFT")
        web.buttons["가져오기 닫기"].tap()
        XCTAssertTrue(web.buttons["설정 열기"].waitForExistence(timeout: 15)); web.buttons["설정 열기"].tap()
        let preview = web.buttons["탈퇴 전 삭제 내용 확인"]
        XCTAssertTrue(preview.waitForExistence(timeout: 15)); tapVisibleControl(app, web, preview)
        if !remote {
        let password = web.secureTextFields["탈퇴 확인 비밀번호"]
        XCTAssertTrue(password.waitForExistence(timeout: 15)); tapVisibleControl(app, web, password); password.typeText("test-password-123!")
        let consent = web.switches["내 거래 삭제와 공유 합계 변경을 확인했습니다."]
        XCTAssertTrue(consent.waitForExistence(timeout: 15)); tapVisibleControl(app, web, consent)
        let delete = web.buttons["계정과 데이터 삭제"]
        tapVisibleControl(app, web, delete)
        }
        XCTAssertTrue(web.buttons["내 가계부 만들기"].waitForExistence(timeout: remote ? 75 : 30))
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["이미 계정이 있나요? 로그인"].waitForExistence(timeout: 30)); web.buttons["이미 계정이 있나요? 로그인"].tap()
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText(email)
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!"); web.buttons["로그인"].tap()
        XCTAssertTrue(web.staticTexts["이메일 또는 비밀번호를 확인하세요."].waitForExistence(timeout: 20))
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "Deleted native account rejected after restart"; shot.lifetime = .keepAlways; add(shot)
    }

    func testManualDraftRestart() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["내 가계부 만들기"].waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap(); web.textFields.element(boundBy: 0).typeText("iOS Draft Tester")
        web.textFields.element(boundBy: 1).tap(); web.textFields.element(boundBy: 1).typeText("ios-draft-\(UUID().uuidString.lowercased())@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["내 가계부 만들기"].tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15)); web.buttons["직접 기록"].tap()
        web.textFields["가맹점 이름"].tap(); web.textFields["가맹점 이름"].typeText("IOS DRAFT CAFE")
        let keep = web.buttons["작성 중인 기록 보관"]
        for _ in 0..<4 { if keep.isHittable { break }; web.swipeUp() }
        XCTAssertTrue(keep.isHittable); keep.tap()
        XCTAssertTrue(web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "이 기기에 초안을 보관했어요")).firstMatch.waitForExistence(timeout: 15))
        app.terminate(); app.launch()
        XCTAssertTrue(web.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30)); web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15)); web.buttons["직접 기록"].tap()
        let restore = web.buttons["보관한 초안 이어 쓰기"]
        XCTAssertTrue(restore.waitForExistence(timeout: 15)); restore.tap()
        XCTAssertEqual(web.textFields["가맹점 이름"].value as? String, "IOS DRAFT CAFE")
        web.textFields["삼성 / 현금"].tap(); web.textFields["삼성 / 현금"].typeText("Samsung")
        web.textFields["0"].tap(); web.textFields["0"].typeText("9100")
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.staticTexts["9,100"].firstMatch.waitForExistence(timeout: 30))
        app.terminate(); app.launch()
        XCTAssertTrue(web.staticTexts["9,100"].firstMatch.waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15)); web.buttons["직접 기록"].tap()
        XCTAssertFalse(web.buttons["보관한 초안 이어 쓰기"].exists)
        XCTAssertNotEqual(web.textFields["가맹점 이름"].value as? String, "IOS DRAFT CAFE")
        web.buttons["가져오기 닫기"].tap()
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Manual draft restored and committed"; screenshot.lifetime = .keepAlways; add(screenshot)
    }

    func testImportRefreshRecovery() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        let web = app.webViews.firstMatch
        let create = web.buttons["내 가계부 만들기"]
        XCTAssertTrue(create.waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap()
        web.textFields.element(boundBy: 0).typeText("iOS Refresh Tester")
        web.textFields.element(boundBy: 1).tap()
        web.textFields.element(boundBy: 1).typeText("ios-refresh-\(UUID().uuidString.lowercased())@example.test")
        web.secureTextFields.firstMatch.tap()
        web.secureTextFields.firstMatch.typeText("test-password-123!")
        create.tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15))
        web.buttons["직접 기록"].tap()
        web.textFields["가맹점 이름"].tap(); web.textFields["가맹점 이름"].typeText("IOS REFRESH CAFE")
        web.textFields["삼성 / 현금"].tap(); web.textFields["삼성 / 현금"].typeText("Samsung")
        web.textFields["0"].tap(); web.textFields["0"].typeText("7300")
        web.buttons["붙여넣기 · 파일"].tap()
        web.buttons["직접 기록"].tap()
        XCTAssertEqual(web.textFields["가맹점 이름"].value as? String, "IOS REFRESH CAFE")
        web.buttons["가져오기 닫기"].tap()
        XCTAssertFalse(web.buttons["기록 저장"].isHittable)
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["기록 저장"].waitForExistence(timeout: 15))
        XCTAssertEqual(web.textFields["가맹점 이름"].value as? String, "IOS REFRESH CAFE")
        XCTAssertEqual(web.textFields["삼성 / 현금"].value as? String, "Samsung")
        XCTAssertEqual(web.textFields["0"].value as? String, "7300")
        web.buttons["기록 저장"].tap()
        let retry = web.buttons["소비 내역 다시 불러오기"]
        XCTAssertTrue(retry.waitForExistence(timeout: 30))
        XCTAssertTrue(web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "합계가 이전 값일 수 있습니다")).firstMatch.exists)
        retry.tap()
        XCTAssertTrue(web.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))
        XCTAssertFalse(retry.exists)
        web.buttons["다이어리 꾸미기"].tap()
        selectChoice(app, web, "테마", "초록의 여유")
        selectChoice(app, web, "글꼴", "손글씨 느낌")
        web.buttons["변경 저장"].tap()
        XCTAssertTrue(web.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))
        app.terminate(); app.launch()
        let restarted = app.webViews.firstMatch
        let startupRetry = restarted.buttons["소비 내역 다시 불러오기"]
        XCTAssertTrue(startupRetry.waitForExistence(timeout: 30))
        XCTAssertTrue(restarted.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "아직 소비 내역과 합계를 확인할 수 없습니다")).firstMatch.exists)
        XCTAssertFalse(restarted.staticTexts["7,300"].exists)
        XCTAssertFalse(restarted.buttons["다이어리 꾸미기"].exists)
        let unavailable = XCTAttachment(screenshot: app.screenshot())
        unavailable.name = "Initial ledger unavailable without invented zero"; unavailable.lifetime = .keepAlways; add(unavailable)
        startupRetry.tap()
        XCTAssertTrue(app.webViews.firstMatch.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))
        restarted.buttons["다이어리 꾸미기"].tap()
        XCTAssertEqual(restarted.otherElements.matching(NSPredicate(format: "label == %@", "테마")).firstMatch.value as? String, "초록의 여유")
        XCTAssertEqual(restarted.otherElements.matching(NSPredicate(format: "label == %@", "글꼴")).firstMatch.value as? String, "손글씨 느낌")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Read-only recovery after committed import"; screenshot.lifetime = .keepAlways; add(screenshot)
    }

    func testImportOutboxRestart() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        let web = app.webViews.firstMatch
        let create = web.buttons["내 가계부 만들기"]
        XCTAssertTrue(create.waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap()
        web.textFields.element(boundBy: 0).typeText("iOS Outbox Tester")
        web.textFields.element(boundBy: 1).tap()
        web.textFields.element(boundBy: 1).typeText("ios-outbox-\(UUID().uuidString.lowercased())@example.test")
        web.secureTextFields.firstMatch.tap()
        web.secureTextFields.firstMatch.typeText("test-password-123!")
        create.tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15))
        web.buttons["직접 기록"].tap()
        web.textFields["가맹점 이름"].tap(); web.textFields["가맹점 이름"].typeText("IOS OUTBOX CAFE")
        web.textFields["삼성 / 현금"].tap(); web.textFields["삼성 / 현금"].typeText("Samsung")
        web.textFields["0"].tap(); web.textFields["0"].typeText("7300")
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.buttons["보관한 요청 다시 보내기"].waitForExistence(timeout: 45))
        app.terminate(); app.launch()
        let restored = app.webViews.firstMatch
        XCTAssertTrue(restored.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30))
        restored.buttons["소비 가져오기"].firstMatch.tap()
        let retry = restored.buttons["보관한 요청 다시 보내기"]
        XCTAssertTrue(retry.waitForExistence(timeout: 15))
        XCTAssertTrue(restored.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "IOS OUTBOX CAFE")).firstMatch.exists)
        retry.tap()
        XCTAssertTrue(restored.staticTexts["7,300"].firstMatch.waitForExistence(timeout: 30))
        restored.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(restored.buttons["직접 기록"].waitForExistence(timeout: 15))
        XCTAssertFalse(restored.buttons["보관한 요청 다시 보내기"].exists)
    }

    private func selectCategory(_ app: XCUIApplication, _ web: XCUIElement, _ value: String) {
        selectChoice(app, web, "카테고리", value)
    }
    private func tapVisibleControl(_ app: XCUIApplication, _ web: XCUIElement, _ control: XCUIElement) {
        let visible = app.frame.insetBy(dx: 20, dy: 50)
        for _ in 0..<12 {
            let frame = control.frame
            if control.isHittable && visible.contains(frame) { break }
            // Drag the dialog gutter, outside the separately scrolling table rows.
            let down = frame.minY < visible.minY
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: down ? 0.3 : 0.75))
            let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: down ? 0.75 : 0.3))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTAssertTrue(control.isHittable)
        XCTAssertTrue(visible.contains(control.frame), "Control must be fully inside the visible screen")
        let frame = control.frame
        let point = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: frame.midX, dy: frame.midY))
        point.tap()
    }
    private func selectChoice(_ app: XCUIApplication, _ web: XCUIElement, _ label: String, _ value: String, expectedValue: String? = nil) {
        let control = web.otherElements.matching(NSPredicate(format: "label == %@", label)).firstMatch
        XCTAssertTrue(control.waitForExistence(timeout: 15))
        tapVisibleControl(app, web, control)
        let tree = XCTAttachment(string: app.debugDescription)
        tree.name = "Native selection accessibility: \(label)"
        tree.lifetime = .keepAlways; add(tree)
        let wheel = app.pickerWheels.firstMatch
        if wheel.waitForExistence(timeout: 3) {
            wheel.adjust(toPickerWheelValue: value)
            let done = app.buttons["Done"].firstMatch
            if done.exists { done.tap() } else { app.buttons["완료"].firstMatch.tap() }
        } else {
            let option = app.buttons[value].firstMatch
            if option.exists { option.tap() } else {
                let text = app.staticTexts[value].firstMatch
                XCTAssertTrue(text.waitForExistence(timeout: 10)); text.tap()
            }
        }
        let selected = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", expectedValue ?? value), object: control)
        XCTAssertEqual(XCTWaiter.wait(for: [selected], timeout: 15), .completed)
    }
    func testSharedCategories() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        let web = app.webViews.firstMatch
        let create = web.buttons["내 가계부 만들기"]
        XCTAssertTrue(create.waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap(); web.textFields.element(boundBy: 0).typeText("iOS Category Tester")
        web.textFields.element(boundBy: 1).tap(); web.textFields.element(boundBy: 1).typeText("ios-category-\(UUID().uuidString.lowercased())@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        create.tap()
        XCTAssertTrue(web.buttons["설정 열기"].waitForExistence(timeout: 30)); web.buttons["설정 열기"].tap()
        let name = web.textFields["예: 아이 간식"]
        XCTAssertTrue(name.waitForExistence(timeout: 15)); name.tap(); name.typeText("IOS SNACK")
        web.buttons["공통 카테고리 추가"].tap()
        let rename = web.textFields["IOS SNACK 이름"]
        XCTAssertTrue(rename.waitForExistence(timeout: 15))
        rename.tap(); rename.press(forDuration: 1.2)
        let selectAll = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["Select All", "전체 선택"])).firstMatch
        XCTAssertTrue(selectAll.waitForExistence(timeout: 10)); selectAll.tap()
        rename.typeText("IOS SCHOOL")
        web.buttons["이름 저장"].tap()
        XCTAssertTrue(web.textFields["IOS SCHOOL 이름"].waitForExistence(timeout: 15))
        web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15)); web.buttons["직접 기록"].tap()
        web.textFields["가맹점 이름"].tap(); web.textFields["가맹점 이름"].typeText("IOS CATEGORY SHOP")
        web.textFields["삼성 / 현금"].tap(); web.textFields["삼성 / 현금"].typeText("Samsung")
        web.textFields["0"].tap(); web.textFields["0"].typeText("6500")
        selectCategory(app, web, "IOS SCHOOL")
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.buttons["보관"].waitForExistence(timeout: 20))
        web.swipeUp()
        XCTAssertTrue(web.buttons["보관"].isHittable); web.buttons["보관"].tap()
        XCTAssertTrue(web.buttons["다시 사용"].waitForExistence(timeout: 15))
        web.buttons["나의 다이어리"].tap()
        XCTAssertTrue(web.staticTexts["6,500"].firstMatch.waitForExistence(timeout: 20))
        web.buttons["다이어리 꾸미기"].tap()
        web.buttons["이번 달, 우리의 소비 편집"].tap()
        selectCategory(app, web, "IOS SCHOOL (보관됨)")
        web.buttons["꾸민 다이어리 저장"].tap()
        XCTAssertTrue(web.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))
        app.terminate(); app.launch()
        let restored = app.webViews.firstMatch
        XCTAssertTrue(restored.staticTexts["6,500"].firstMatch.waitForExistence(timeout: 30))
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Shared category diary after restart"; screenshot.lifetime = .keepAlways; add(screenshot)
        restored.buttons["설정 열기"].tap()
        XCTAssertTrue(restored.textFields["IOS SCHOOL 이름"].waitForExistence(timeout: 15))
        XCTAssertTrue(restored.buttons["다시 사용"].exists)
    }

    func testPasswordChange() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        let web = app.webViews.firstMatch
        let email = "ios-password-\(UUID().uuidString.lowercased())@example.test"
        XCTAssertTrue(web.buttons["내 가계부 만들기"].waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap(); web.textFields.element(boundBy: 0).typeText("iOS Password Tester")
        web.textFields.element(boundBy: 1).tap(); web.textFields.element(boundBy: 1).typeText(email)
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["내 가계부 만들기"].tap()
        XCTAssertTrue(web.buttons["설정 열기"].waitForExistence(timeout: 30)); web.buttons["설정 열기"].tap()
        let current = web.secureTextFields["현재 비밀번호"]
        XCTAssertTrue(current.waitForExistence(timeout: 15)); current.tap(); current.typeText("test-password-123!")
        web.secureTextFields["새 비밀번호"].tap(); web.secureTextFields["새 비밀번호"].typeText("native-password-456!")
        web.secureTextFields["새 비밀번호 확인"].tap(); web.secureTextFields["새 비밀번호 확인"].typeText("native-password-456!")
        web.buttons["비밀번호 변경하기"].tap()
        XCTAssertTrue(web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "비밀번호를 변경했어요")).firstMatch.waitForExistence(timeout: 20))
        web.swipeUp()
        let category = web.textFields["예: 아이 간식"]
        XCTAssertTrue(category.waitForExistence(timeout: 15)); category.tap(); category.typeText("PASSWORD SESSION")
        web.buttons["공통 카테고리 추가"].tap()
        XCTAssertTrue(web.textFields["PASSWORD SESSION 이름"].waitForExistence(timeout: 15))
        app.terminate(); app.launch()
        var restored = app.webViews.firstMatch
        XCTAssertTrue(restored.buttons["설정 열기"].waitForExistence(timeout: 30)); restored.buttons["설정 열기"].tap()
        XCTAssertTrue(restored.buttons["이 계정에서 로그아웃"].waitForExistence(timeout: 15)); restored.buttons["이 계정에서 로그아웃"].tap()
        XCTAssertTrue(restored.buttons["이미 계정이 있나요? 로그인"].waitForExistence(timeout: 20)); restored.buttons["이미 계정이 있나요? 로그인"].tap()
        restored.textFields["hello@example.com"].tap(); restored.textFields["hello@example.com"].typeText(email)
        restored.secureTextFields.firstMatch.tap(); restored.secureTextFields.firstMatch.typeText("test-password-123!")
        restored.buttons["로그인"].tap()
        XCTAssertTrue(restored.staticTexts["이메일 또는 비밀번호를 확인하세요."].waitForExistence(timeout: 20))
        app.terminate(); app.launch()
        restored = app.webViews.firstMatch
        XCTAssertTrue(restored.buttons["이미 계정이 있나요? 로그인"].waitForExistence(timeout: 30)); restored.buttons["이미 계정이 있나요? 로그인"].tap()
        restored.textFields["hello@example.com"].tap(); restored.textFields["hello@example.com"].typeText(email)
        restored.secureTextFields.firstMatch.tap(); restored.secureTextFields.firstMatch.typeText("native-password-456!")
        restored.buttons["로그인"].tap()
        XCTAssertTrue(restored.buttons["설정 열기"].waitForExistence(timeout: 30)); restored.buttons["설정 열기"].tap()
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Password change and fresh native login"; screenshot.lifetime = .keepAlways; add(screenshot)
    }


    func testTransactionPeople() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        let login = web.buttons["이미 계정이 있나요? 로그인"]
        XCTAssertTrue(login.waitForExistence(timeout: 30)); login.tap()
        web.textFields["hello@example.com"].tap(); web.textFields["hello@example.com"].typeText("ios-people@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["로그인"].tap()
        XCTAssertTrue(web.buttons["다이어리 꾸미기"].waitForExistence(timeout: 30))
        func enter(_ merchant: String, _ amount: String) {
            web.buttons["소비 가져오기"].firstMatch.tap()
            XCTAssertTrue(web.buttons["직접 기록"].waitForExistence(timeout: 15)); web.buttons["직접 기록"].tap()
            web.textFields["가맹점 이름"].tap(); web.textFields["가맹점 이름"].typeText(merchant)
            web.textFields["삼성 / 현금"].tap(); web.textFields["삼성 / 현금"].typeText("Samsung")
            web.textFields["0"].tap(); web.textFields["0"].typeText(amount)
        }
        enter("IOS PEOPLE CAFE", "9000")
        selectChoice(app, web, "카드 소유자", "iOS People Tester")
        selectChoice(app, web, "실제 소비자", "iOS Partner")
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.staticTexts["9,000"].firstMatch.waitForExistence(timeout: 20))
        enter("IOS OTHER CARD", "6000")
        selectChoice(app, web, "카드 소유자", "iOS Partner")
        selectChoice(app, web, "실제 소비자", "iOS People Tester")
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.staticTexts["15,000"].firstMatch.waitForExistence(timeout: 20))
        enter("IOS PEOPLE REFUND", "1000")
        selectChoice(app, web, "거래 종류", "취소·환불")
        let formatter = DateFormatter(); formatter.dateFormat = "yyyy-MM-dd"; formatter.timeZone = TimeZone(identifier: "Asia/Seoul")
        selectChoice(app, web, "원 결제 연결", "\(formatter.string(from: Date())) · IOS PEOPLE CAFE · Samsung · 남은 9,000원")
        let consumer = web.otherElements.matching(NSPredicate(format: "label == %@", "실제 소비자")).firstMatch
        XCTAssertEqual(consumer.value as? String, "iOS Partner")
        XCTAssertFalse(consumer.isEnabled)
        web.buttons["기록 저장"].tap()
        XCTAssertTrue(web.staticTexts["14,000"].firstMatch.waitForExistence(timeout: 20))
        web.buttons["다이어리 꾸미기"].tap()
        web.buttons["이번 달, 우리의 소비 편집"].tap()
        selectChoice(app, web, "조회할 실제 소비자", "iOS Partner")
        web.buttons["꾸민 다이어리 저장"].tap()
        XCTAssertTrue(web.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.staticTexts["8,000"].firstMatch.waitForExistence(timeout: 30))
        web.buttons["소비 내역"].tap()
        let editPeople = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "IOS PEOPLE CAFE 사람 정보 수정")).firstMatch
        XCTAssertTrue(editPeople.waitForExistence(timeout: 15)); editPeople.tap()
        selectChoice(app, web, "IOS PEOPLE CAFE 실제 소비자", "iOS People Tester")
        let savePeople = web.buttons["사람 정보 저장"]
        for _ in 0..<3 {
            if savePeople.isHittable { break }
            web.swipeUp()
        }
        XCTAssertTrue(savePeople.isHittable); savePeople.tap()
        XCTAssertTrue(web.staticTexts["사람 정보를 저장했어요."].waitForExistence(timeout: 20))
        web.buttons["나의 다이어리"].tap()
        XCTAssertTrue(web.staticTexts["0"].firstMatch.waitForExistence(timeout: 20))
        web.buttons["다이어리 꾸미기"].tap()
        web.buttons["이번 달, 우리의 소비 편집"].tap()
        selectChoice(app, web, "조회할 실제 소비자", "iOS People Tester")
        web.buttons["꾸민 다이어리 저장"].tap()
        XCTAssertTrue(web.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.staticTexts["14,000"].firstMatch.waitForExistence(timeout: 30))
        web.buttons["다이어리 꾸미기"].tap(); web.buttons["이번 달, 우리의 소비 편집"].tap()
        selectChoice(app, web, "조회할 실제 소비자", "전체")
        selectChoice(app, web, "조회할 카드 소유자", "iOS People Tester")
        web.buttons["꾸민 다이어리 저장"].tap()
        XCTAssertTrue(web.staticTexts["다이어리를 저장했어요."].waitForExistence(timeout: 20))
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.staticTexts["8,000"].firstMatch.waitForExistence(timeout: 30))
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Card owner filtered net total after people correction and restart"
        screenshot.lifetime = .keepAlways; add(screenshot)
    }


    func testNativeFileImport() throws { try runNativeFileImport() }
    func testNativeCSVImport() throws { try runNativeFileImport() }
    func testNativeModelSetupCSV() throws { try runNativeFileImport(prepareModel: true) }
    func testNativeTableCategoryCancel() throws { try runNativeFileImport(tableReview: true, cancelCategory: true, jevOnly: true) }
    func testNativeTableDraftRestart() throws { try runNativeFileImport(resumeDraft: true, tableReview: true) }
    func testNativeTableBatch() throws { try runNativeFileImport(tableReview: true, tableBatch: true) }
    func testNativeJevTableImport() throws { try runNativeFileImport(tableReview: true, jevOnly: true) }
    func testNativeTableImport() throws { try runNativeFileImport(tableReview: true, bulkIssuer: true) }
    func testNativeExtractionFailure() throws { try runNativeFileImport(expectFailure: true) }

    func testImportDraftRestart() throws { try runNativeFileImport(resumeDraft: true) }

    private func runNativeFileImport(resumeDraft: Bool = false, expectFailure: Bool = false, tableReview: Bool = false, cancelCategory: Bool = false, prepareModel: Bool = false, tableBatch: Bool = false, bulkIssuer: Bool = false, jevOnly: Bool = false) throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "app.speely.diary")
        app.launch()
        var web = app.webViews.firstMatch
        XCTAssertTrue(web.buttons["내 가계부 만들기"].waitForExistence(timeout: 30))
        web.textFields.element(boundBy: 0).tap(); web.textFields.element(boundBy: 0).typeText("iOS File Tester")
        web.textFields.element(boundBy: 1).tap(); web.textFields.element(boundBy: 1).typeText("ios-file-\(UUID().uuidString.lowercased())@example.test")
        web.secureTextFields.firstMatch.tap(); web.secureTextFields.firstMatch.typeText("test-password-123!")
        web.buttons["내 가계부 만들기"].tap()
        if prepareModel {
            XCTAssertTrue(web.buttons["설정 열기"].waitForExistence(timeout: 30)); web.buttons["설정 열기"].tap()
            XCTAssertTrue(web.staticTexts["기기 모델을 준비해 주세요."].waitForExistence(timeout: 20))
            let download = web.buttons["기기 모델 다운로드"]
            XCTAssertTrue(download.waitForExistence(timeout: 15)); tapVisibleControl(app, web, download)
            let progress = web.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "기기 모델 다운로드 중 · ")).firstMatch
            XCTAssertTrue(progress.waitForExistence(timeout: 15))
            let changing = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label != %@", progress.label), object: progress)
            XCTAssertEqual(XCTWaiter.wait(for: [changing], timeout: 10), .completed)
            let started = XCTAttachment(string: app.debugDescription)
            started.name = "Actual iOS model download progress"; started.lifetime = .keepAlways; add(started)
            XCTAssertTrue(web.staticTexts["기기 모델 준비 완료"].waitForExistence(timeout: 180))
            XCTAssertFalse(web.buttons["기기 모델 다운로드"].exists)
            app.terminate(); app.launch(); web = app.webViews.firstMatch
        }
        XCTAssertTrue(web.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30)); web.buttons["소비 가져오기"].firstMatch.tap()
        XCTAssertTrue(web.staticTexts["내역 파일"].waitForExistence(timeout: 15)); web.staticTexts["내역 파일"].tap()
        let initial = XCTAttachment(string: app.debugDescription); initial.name = "Native document picker initial tree"; initial.lifetime = .keepAlways; add(initial)
        let browse = app.buttons.matching(NSPredicate(format: "label IN %@", ["Browse", "둘러보기", "탐색"])).firstMatch
        if browse.waitForExistence(timeout: 5) { browse.tap() }
        let phone = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["On My iPhone", "나의 iPhone"])).firstMatch
        XCTAssertTrue(phone.waitForExistence(timeout: 15)); phone.tap()
        let folder = app.cells["Speely Synthetic, Folder"]
        XCTAssertTrue(folder.waitForExistence(timeout: 15))
        XCTAssertTrue(folder.images.firstMatch.waitForExistence(timeout: 10)); folder.images.firstMatch.tap()
        let file = app.cells.matching(NSPredicate(format: "label CONTAINS %@", "speely-synthetic-card")).firstMatch
        XCTAssertTrue(file.waitForExistence(timeout: 15))
        let fileTree = XCTAttachment(string: app.debugDescription); fileTree.name = "Native synthetic file cell"; fileTree.lifetime = .keepAlways; add(fileTree)
        if file.images.firstMatch.exists { file.images.firstMatch.tap() } else { file.tap() }
        let source = web.textViews["카드 사용 원문"]
        let loaded = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value CONTAINS %@ AND value CONTAINS %@", "테스트식당", "다정카페"), object: source)
        XCTAssertEqual(XCTWaiter.wait(for: [loaded], timeout: 20), .completed)
        let originalSource = source.value as? String ?? ""
        if tableReview {
            func tapTableButton(_ title: String) {
                let button = web.buttons[title].firstMatch
                XCTAssertTrue(button.waitForExistence(timeout: 15))
                tapVisibleControl(app, web, button)
            }
            XCTAssertTrue(web.buttons["표 확인 닫기"].waitForExistence(timeout: 15))
            if resumeDraft {
                tapTableButton("원문과 확인 내역 보관")
                XCTAssertTrue(web.staticTexts["원문과 확인 내역을 이 기기에 암호화해 보관했어요."].waitForExistence(timeout: 15))
                app.terminate(); app.launch(); web = app.webViews.firstMatch
                XCTAssertTrue(web.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30))
                web.buttons["소비 가져오기"].firstMatch.tap()
                tapTableButton("가져오기 초안 이어 쓰기")
                XCTAssertTrue(web.buttons["표 확인 닫기"].waitForExistence(timeout: 15))
                XCTAssertEqual(web.textViews["카드 사용 원문"].value as? String, originalSource)
                XCTAssertFalse(web.buttons["선택한 행으로 거래 미리보기"].isEnabled)
            }
            if !jevOnly {
            tapTableButton("이 기기에서 열 제안")
            let completed = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@ OR label CONTAINS %@", "열을 제안했어요", "거래 열을 제안하지 못했어요", "열 제안을 확인하지 못했어요")).firstMatch
            XCTAssertTrue(completed.waitForExistence(timeout: 360))
            let proposal = XCTAttachment(string: completed.label); proposal.name = "Native table proposal completed before user correction"; proposal.lifetime = .keepAlways; add(proposal)
            }
            selectChoice(app, web, "가맹점 열", "1열 · 가맹점")
            selectChoice(app, web, "이용금액 열", "4열 · 이용금액")
            selectChoice(app, web, "거래 날짜 열", "3열 · 거래일자")
            let issuer = web.textFields["이 표의 카드사"]
            tapVisibleControl(app, web, issuer)
            issuer.typeText("시험카드")
            XCTAssertEqual(issuer.value as? String, "시험카드")
            selectChoice(app, web, "선택한 행의 거래 종류", "소비")
            tapTableButton(tableBatch ? "날짜·금액을 읽을 수 있는 앞의 100개 행 선택" : "날짜·금액을 읽을 수 있는 행 선택")
            let approvalLabel = "선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다."
            let approval = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", approvalLabel)).firstMatch
            XCTAssertTrue(approval.waitForExistence(timeout: 15))
            for _ in 0..<8 { if approval.isHittable { break }; web.swipeUp() }
            XCTAssertTrue(approval.isHittable); approval.tap()
            if tableBatch {
                XCTAssertEqual(web.switches.matching(NSPredicate(format: "label ENDSWITH %@ AND value == %@", "행 포함", "1")).count, 100)
                XCTAssertEqual(web.switches["2행 포함"].value as? String, "1")
                selectChoice(app, web, "다른 행 묶음 선택", "101~102번째 읽을 수 있는 행", expectedValue: "선택하면 현재 선택한 행을 바꿉니다")
                XCTAssertEqual(web.switches.matching(NSPredicate(format: "label ENDSWITH %@ AND value == %@", "행 포함", "1")).count, 2)
                XCTAssertEqual(web.switches["2행 포함"].value as? String, "0")
                XCTAssertEqual(web.switches["102행 포함"].value as? String, "1")
                XCTAssertEqual(web.switches["103행 포함"].value as? String, "1")
                XCTAssertFalse(web.buttons["선택한 행으로 거래 미리보기"].isEnabled)
                for _ in 0..<8 { if approval.isHittable { break }; web.swipeUp() }
                XCTAssertTrue(approval.isHittable); approval.tap()
            }
            if cancelCategory {
                tapTableButton("선택한 행으로 거래 미리보기")
                let reading = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Jev 분류 제안 중")).firstMatch
                XCTAssertTrue(reading.waitForExistence(timeout: 30))
                tapTableButton("분류 제안 중지")
                let stopped = web.staticTexts["분류 제안을 중지했어요. 선택한 내역은 유지됩니다."]
                XCTAssertTrue(stopped.waitForExistence(timeout: 30))
                XCTAssertEqual(source.value as? String, originalSource)
                XCTAssertFalse(web.textFields.matching(identifier: "가맹점").firstMatch.exists)
                for rowIndex in 2...27 { XCTAssertEqual(web.switches["\(rowIndex)행 포함"].value as? String, "1") }
                XCTAssertTrue(web.buttons["선택한 행으로 거래 미리보기"].isEnabled)
                let cancelled = XCTAttachment(string: app.debugDescription)
                cancelled.name = "Native category cancelled with selection retained before retry"
                cancelled.lifetime = .keepAlways; add(cancelled)
                let shot = XCTAttachment(screenshot: app.screenshot())
                shot.name = "Native category cancellation retains table"; shot.lifetime = .keepAlways; add(shot)
                let clear = web.buttons["행 선택 해제"].firstMatch
                for _ in 0..<12 { if clear.isHittable { break }; web.swipeDown() }
                XCTAssertTrue(clear.isHittable); clear.tap()
                for prefix in ["2행 포함", "3행 포함"] {
                    let row = web.switches.matching(NSPredicate(format: "label == %@", prefix)).firstMatch
                    for _ in 0..<8 { if row.isHittable { break }; web.swipeUp() }
                    XCTAssertTrue(row.isHittable); row.tap()
                }
                for _ in 0..<12 { if approval.isHittable { break }; web.swipeUp() }
                XCTAssertTrue(approval.isHittable); approval.tap()
            }
            tapTableButton("선택한 행으로 거래 미리보기")
        } else { web.buttons["이 기기에서 내역 읽기"].tap() }
        if expectFailure {
            let failure = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "결제 내역을 찾지 못했어요. 원문을 확인해 주세요.")).firstMatch
            XCTAssertTrue(failure.waitForExistence(timeout: 360))
            XCTAssertEqual(source.value as? String, originalSource)
            let position = web.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "읽지 못한 부분 · ")).firstMatch
            XCTAssertTrue(position.waitForExistence(timeout: 15))
            let fraction = position.label.components(separatedBy: " · ").last ?? ""
            let numbers = fraction.components(separatedBy: "/").compactMap { Int($0) }
            XCTAssertEqual(numbers.count, 2)
            XCTAssertEqual(numbers[1], 3); XCTAssertTrue((1...3).contains(numbers[0]))
            let disclosure = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "읽지 못한 원문 보기")).firstMatch
            for _ in 0..<6 { if disclosure.isHittable { break }; web.swipeUp() }
            XCTAssertTrue(disclosure.isHittable); disclosure.tap()
            let lines = originalSource.components(separatedBy: "\n")
            XCTAssertEqual(lines.count, 4)
            let index = numbers[0]
            let excerpt = lines[0] + "\n" + lines[index] + (index < 3 ? "\n" : "")
            XCTAssertTrue(web.staticTexts.matching(NSPredicate(format: "label == %@", excerpt)).firstMatch.waitForExistence(timeout: 15))
            XCTAssertFalse(web.textFields.matching(identifier: "가맹점").firstMatch.exists)
            let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "Actual native model failed section"; shot.lifetime = .keepAlways; add(shot)
            for _ in 0..<6 { if source.isHittable { break }; web.swipeDown() }
            XCTAssertTrue(source.isHittable); source.tap(); source.typeText(" ")
            let cleared = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: position)
            XCTAssertEqual(XCTWaiter.wait(for: [cleared], timeout: 10), .completed)
            return
        }
        let confirm = web.buttons["확인한 내역 2건 등록"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 300))
        XCTAssertEqual(web.textFields.matching(identifier: "가맹점").element(boundBy: 0).value as? String, "테스트식당")
        XCTAssertEqual(web.textFields.matching(identifier: "가맹점").element(boundBy: 1).value as? String, "다정카페")
        if jevOnly {
            let categories = web.otherElements.matching(NSPredicate(format: "label == %@", "카테고리"))
            XCTAssertEqual(categories.count, 2)
            XCTAssertEqual(categories.element(boundBy: 0).value as? String, "식비")
            XCTAssertEqual(categories.element(boundBy: 1).value as? String, "카페")
        }
        if bulkIssuer {
            let input = web.textFields["적용할 카드사"]
            let apply = web.buttons["미리보기 2건의 카드사 변경"]
            XCTAssertTrue(input.waitForExistence(timeout: 15))
            XCTAssertFalse(apply.isEnabled)
            tapVisibleControl(app, web, input); input.typeText("하나카드")
            let issuers = web.textFields.matching(identifier: "카드사")
            XCTAssertEqual(issuers.count, 2)
            XCTAssertEqual(issuers.element(boundBy: 0).value as? String, "시험카드")
            tapVisibleControl(app, web, apply)
            for index in 0..<2 { XCTAssertEqual(issuers.element(boundBy: index).value as? String, "하나카드") }
            let second = issuers.element(boundBy: 1)
            tapVisibleControl(app, web, second)
            // Put the caret beyond the short existing value, then use actual
            // keyboard deletion rather than a transient selection menu.
            second.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
            second.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "하나카드".count))
            XCTAssertEqual(second.value as? String, "")
            second.typeText("우리카드")
            XCTAssertEqual(second.value as? String, "우리카드")
            XCTAssertEqual(issuers.element(boundBy: 0).value as? String, "하나카드")
            XCTAssertEqual(web.textViews["카드 사용 원문"].value as? String, originalSource)
            let edited = XCTAttachment(string: app.debugDescription)
            edited.name = "Native bulk issuer edit and individual override"; edited.lifetime = .keepAlways; add(edited)
        }
        if resumeDraft {
            let amount = web.textFields.matching(identifier: "금액").element(boundBy: 0)
            XCTAssertEqual(amount.value as? String, "9000")
            amount.tap(); amount.press(forDuration: 1.2)
            let selectAmount = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["Select All", "전체 선택"])).firstMatch
            XCTAssertTrue(selectAmount.waitForExistence(timeout: 10)); selectAmount.tap()
            amount.typeText("9100")
            XCTAssertEqual(amount.value as? String, "9100")
            web.buttons["원문과 확인 내역 보관"].tap()
            XCTAssertTrue(web.staticTexts["원문과 확인 내역을 이 기기에 암호화해 보관했어요."].waitForExistence(timeout: 20))
            app.terminate(); app.launch(); web = app.webViews.firstMatch
            XCTAssertTrue(web.buttons["소비 가져오기"].firstMatch.waitForExistence(timeout: 30)); web.buttons["소비 가져오기"].firstMatch.tap()
            XCTAssertTrue(web.buttons["가져오기 초안 이어 쓰기"].waitForExistence(timeout: 20)); web.buttons["가져오기 초안 이어 쓰기"].tap()
            XCTAssertEqual(web.textFields.matching(identifier: "금액").element(boundBy: 0).value as? String, "9100")
            XCTAssertEqual(web.textFields.matching(identifier: "금액").element(boundBy: 1).value as? String, "5000")
            XCTAssertEqual(web.textViews["카드 사용 원문"].value as? String, originalSource)
        }
        web.buttons["확인한 내역 2건 등록"].tap()
        XCTAssertTrue(web.staticTexts[resumeDraft ? "14,100" : "14,000"].firstMatch.waitForExistence(timeout: 30))
        app.terminate(); app.launch(); web = app.webViews.firstMatch
        XCTAssertTrue(web.staticTexts[resumeDraft ? "14,100" : "14,000"].firstMatch.waitForExistence(timeout: 30))
        if resumeDraft {
            web.buttons["소비 가져오기"].firstMatch.tap()
            XCTAssertTrue(web.buttons["원문과 확인 내역 보관"].waitForExistence(timeout: 15))
            XCTAssertFalse(web.buttons["가져오기 초안 이어 쓰기"].exists)
            web.buttons["가져오기 닫기"].tap()
        }
        let screenshot = XCTAttachment(screenshot: app.screenshot()); screenshot.name = "Actual native file import after restart"; screenshot.lifetime = .keepAlways; add(screenshot)
    }

}
