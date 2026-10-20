import CryptoKit
import Foundation
import Security

/// Error codes the outbox reports under the "Outbox" domain; other codes are keychain statuses.
enum OutboxFailure: Int {
  case invalidOwner = 1
  case invalidSealRequest = 2
  case invalidOpenRequest = 3
  case unreadablePlaintext = 4

  var error: NSError { NSError(domain: "Outbox", code: rawValue) }
}

final class NativeOutboxKeyStore {
  private static let lock = NSLock()

  static let service = "app.speely.diary.outbox.v1"

  static let deletedService = "app.speely.diary.outbox.deleted.v1"

  private static let keyByteCount = 32

  func key(_ ownerId: String, create: Bool) throws -> SymmetricKey {
    Self.lock.lock()
    defer { Self.lock.unlock() }

    let tombstone = try keychainQuery(ownerId: ownerId, service: Self.deletedService)
    let tombstoneStatus = SecItemCopyMatching(tombstone as CFDictionary, nil)
    guard tombstoneStatus == errSecItemNotFound else {
      throw NSError(domain: "OutboxDeleted", code: Int(tombstoneStatus))
    }

    return try readKey(ownerId: ownerId, create: create)
  }

  func erase(_ ownerId: String) throws {
    Self.lock.lock()
    defer { Self.lock.unlock() }

    // The tombstone goes in first so a retried deletion still denies future key creation.
    var tombstone = try keychainQuery(ownerId: ownerId, service: Self.deletedService)
    tombstone[kSecValueData as String] = Data([1])
    tombstone[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    let insertStatus = SecItemAdd(tombstone as CFDictionary, nil)
    guard insertStatus == errSecSuccess || insertStatus == errSecDuplicateItem else {
      throw keychainError(insertStatus)
    }

    let keyQuery = try keychainQuery(ownerId: ownerId, service: Self.service)
    let deleteStatus = SecItemDelete(keyQuery as CFDictionary)
    guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
      throw keychainError(deleteStatus)
    }
  }

  private func keychainQuery(ownerId: String, service: String) throws -> [String: Any] {
    guard UUID(uuidString: ownerId) != nil else { throw OutboxFailure.invalidOwner.error }

    return [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: ownerId,
    ]
  }

  private func readKey(ownerId: String, create: Bool) throws -> SymmetricKey {
    let keyQuery = try keychainQuery(ownerId: ownerId, service: Self.service)
    var readQuery = keyQuery
    readQuery[kSecReturnData as String] = true
    var storedItem: CFTypeRef?
    let readStatus = SecItemCopyMatching(readQuery as CFDictionary, &storedItem)
    if readStatus == errSecSuccess, let keyData = storedItem as? Data,
      keyData.count == Self.keyByteCount
    {
      return SymmetricKey(data: keyData)
    }

    guard readStatus == errSecItemNotFound && create else { throw keychainError(readStatus) }

    return try insertNewKey(ownerId: ownerId, keyQuery: keyQuery)
  }

  private func insertNewKey(ownerId: String, keyQuery: [String: Any]) throws -> SymmetricKey {
    let generatedKey = SymmetricKey(size: .bits256)
    var insertQuery = keyQuery
    insertQuery[kSecValueData as String] = generatedKey.withUnsafeBytes { Data($0) }
    insertQuery[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    let insertStatus = SecItemAdd(insertQuery as CFDictionary, nil)
    if insertStatus == errSecDuplicateItem { return try readKey(ownerId: ownerId, create: false) }

    guard insertStatus == errSecSuccess else { throw keychainError(insertStatus) }

    return generatedKey
  }

  private func keychainError(_ status: OSStatus) -> NSError {
    NSError(domain: "Outbox", code: Int(status))
  }
}
