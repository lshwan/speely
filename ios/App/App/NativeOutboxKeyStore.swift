import Foundation
import CryptoKit
import Security

final class NativeOutboxKeyStore {
    private static let lock = NSLock()
    static let service = "app.speely.diary.outbox.v1"
    static let deletedService = "app.speely.diary.outbox.deleted.v1"
    private func query(_ owner: String, _ service: String) throws -> [String: Any] {
        guard UUID(uuidString: owner) != nil else { throw NSError(domain: "Outbox", code: 1) }
        return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: owner]
    }
    func key(_ owner: String, create: Bool) throws -> SymmetricKey {
        Self.lock.lock(); defer { Self.lock.unlock() }
        let deleted = try query(owner, Self.deletedService)
        let status = SecItemCopyMatching(deleted as CFDictionary, nil)
        guard status == errSecItemNotFound else { throw NSError(domain: "OutboxDeleted", code: Int(status)) }
        return try readKey(owner, create: create)
    }
    private func readKey(_ owner: String, create: Bool) throws -> SymmetricKey {
        let query = try query(owner, Self.service)
        var read = query; read[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(read as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data, data.count == 32 { return SymmetricKey(data: data) }
        guard status == errSecItemNotFound && create else { throw NSError(domain: "Outbox", code: Int(status)) }
        let generated = SymmetricKey(size: .bits256)
        var insert = query
        insert[kSecValueData as String] = generated.withUnsafeBytes { Data($0) }
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let inserted = SecItemAdd(insert as CFDictionary, nil)
        if inserted == errSecDuplicateItem { return try readKey(owner, create: false) }
        guard inserted == errSecSuccess else { throw NSError(domain: "Outbox", code: Int(inserted)) }
        return generated
    }
    func erase(_ owner: String) throws {
        Self.lock.lock(); defer { Self.lock.unlock() }
        var tombstone = try query(owner, Self.deletedService)
        tombstone[kSecValueData as String] = Data([1])
        tombstone[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let inserted = SecItemAdd(tombstone as CFDictionary, nil)
        guard inserted == errSecSuccess || inserted == errSecDuplicateItem else { throw NSError(domain: "Outbox", code: Int(inserted)) }
        // Deny future key creation even if this deletion needs to be retried.
        let status = SecItemDelete(try query(owner, Self.service) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw NSError(domain: "Outbox", code: Int(status)) }
    }
}
