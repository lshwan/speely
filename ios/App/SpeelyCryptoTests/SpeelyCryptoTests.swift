import CryptoKit
import Security
import XCTest

final class SpeelyCryptoTests: XCTestCase {
  func testKeyErasurePreservesOtherAccountAndPreventsRecreation() throws {
    let keyStore = NativeOutboxKeyStore()
    let ownerId = UUID().uuidString
    let otherOwnerId = UUID().uuidString
    defer {
      // Only these random synthetic accounts in the dedicated simulator.
      for account in [ownerId, otherOwnerId] {
        for service in [NativeOutboxKeyStore.service, NativeOutboxKeyStore.deletedService] {
          SecItemDelete(
            [
              kSecClass: kSecClassGenericPassword, kSecAttrService: service,
              kSecAttrAccount: account,
            ] as CFDictionary)
        }
      }
    }

    let plaintext = Data("synthetic private draft".utf8)
    let ownSealedBox = try AES.GCM.seal(plaintext, using: keyStore.key(ownerId, create: true))
    let otherSealedBox = try AES.GCM.seal(
      plaintext, using: keyStore.key(otherOwnerId, create: true))
    XCTAssertEqual(
      try AES.GCM.open(ownSealedBox, using: keyStore.key(ownerId, create: false)), plaintext)

    try keyStore.erase(ownerId)
    try keyStore.erase(ownerId)
    let keyQuery = keychainQuery(service: NativeOutboxKeyStore.service, ownerId: ownerId)
    XCTAssertEqual(SecItemCopyMatching(keyQuery as CFDictionary, nil), errSecItemNotFound)

    let reopenedKeyStore = NativeOutboxKeyStore()
    XCTAssertThrowsError(try reopenedKeyStore.key(ownerId, create: false))
    XCTAssertThrowsError(try reopenedKeyStore.key(ownerId, create: true))
    XCTAssertEqual(
      try AES.GCM.open(otherSealedBox, using: reopenedKeyStore.key(otherOwnerId, create: false)),
      plaintext)
    XCTAssertThrowsError(try keyStore.erase("invalid-account"))
    XCTAssertEqual(
      try AES.GCM.open(otherSealedBox, using: keyStore.key(otherOwnerId, create: false)), plaintext)
  }

  /// App-hosted, read-only proof for the synthetic account the preceding remote UI scenario deleted; it never creates or deletes a key.
  func testPreviouslyDeletedAccountKeyIsAbsent() throws {
    let ownerFixture = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("speely-test-deleted-owner.txt")
    try XCTSkipUnless(
      FileManager.default.fileExists(atPath: ownerFixture.path),
      "Requires preceding remote deletion fixture")

    let ownerId = try String(contentsOf: ownerFixture, encoding: .utf8).trimmingCharacters(
      in: .whitespacesAndNewlines)
    XCTAssertNotNil(UUID(uuidString: ownerId))

    let keyQuery = keychainQuery(service: NativeOutboxKeyStore.service, ownerId: ownerId)
    let tombstoneQuery = keychainQuery(
      service: NativeOutboxKeyStore.deletedService, ownerId: ownerId)
    XCTAssertEqual(SecItemCopyMatching(keyQuery as CFDictionary, nil), errSecItemNotFound)
    XCTAssertEqual(SecItemCopyMatching(tombstoneQuery as CFDictionary, nil), errSecSuccess)
  }

  private func keychainQuery(service: String, ownerId: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: ownerId,
    ]
  }

}
