import XCTest
import CryptoKit
import Security

final class SpeelyCryptoTests: XCTestCase {
    func testKeyErasurePreservesOtherAccountAndPreventsRecreation() throws {
        let store = NativeOutboxKeyStore(), owner = UUID().uuidString, other = UUID().uuidString
        defer {
            // Only these random synthetic accounts in the dedicated simulator.
            for account in [owner, other] {
                for service in [NativeOutboxKeyStore.service, NativeOutboxKeyStore.deletedService] {
                    SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account] as CFDictionary)
                }
            }
        }
        let text = Data("synthetic private draft".utf8)
        let ownBox = try AES.GCM.seal(text, using: store.key(owner, create: true))
        let otherBox = try AES.GCM.seal(text, using: store.key(other, create: true))
        XCTAssertEqual(try AES.GCM.open(ownBox, using: store.key(owner, create: false)), text)
        try store.erase(owner)
        try store.erase(owner)
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: NativeOutboxKeyStore.service, kSecAttrAccount as String: owner]
        XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, nil), errSecItemNotFound)
        let reopened = NativeOutboxKeyStore()
        XCTAssertThrowsError(try reopened.key(owner, create: false))
        XCTAssertThrowsError(try reopened.key(owner, create: true))
        XCTAssertEqual(try AES.GCM.open(otherBox, using: reopened.key(other, create: false)), text)
        XCTAssertThrowsError(try store.erase("invalid-account"))
        XCTAssertEqual(try AES.GCM.open(otherBox, using: store.key(other, create: false)), text)
    }
}
