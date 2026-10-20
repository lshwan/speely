import Capacitor
import CryptoKit
import Foundation
import Security

@objc(NativeModelFilesPlugin)
public class NativeModelFilesPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "NativeModelFilesPlugin"
  public let jsName = "NativeModelFiles"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "install", returnType: CAPPluginReturnPromise),
  ]

  private let modelSizeBytes: Int64 = 639_446_688

  private let modelDirectoryName = "SpeelyModels"

  private let modelFileName = "extractor-v1.gguf"

  private let modelDownloadPath = "models/extractor.gguf"

  private let downloadTokenPattern = "^[A-Za-z0-9_-]{43}$"

  private let storageFailureMessage = "모델 저장 공간을 확인해 주세요."

  private var modelDownloader: ModelDownloader?

  @objc func status(_ call: CAPPluginCall) {
    do {
      let modelFile = try modelFileUrl()
      let installedBytes = fileSizeBytes(at: modelFile)
      var status: [String: Any] = [
        "installed": installedBytes == modelSizeBytes, "bytes": modelSizeBytes,
        "downloading": modelDownloader != nil,
        "downloadedBytes": modelDownloader?.downloadedBytes() ?? 0,
      ]
      if installedBytes == modelSizeBytes { status["path"] = modelFile.path }
      call.resolve(status)
    } catch { call.reject(storageFailureMessage) }
  }

  @objc func install(_ call: CAPPluginCall) {
    guard modelDownloader == nil else {
      call.reject("모델 설치가 진행 중입니다.")
      return
    }

    guard let token = call.getString("token"),
      token.range(of: downloadTokenPattern, options: .regularExpression) != nil
    else {
      call.reject("모델 다운로드 권한을 다시 받아 주세요.")
      return
    }

    guard let apiOrigin = configuredApiOrigin() else {
      call.reject("앱 서버 주소를 먼저 설정해야 합니다.")
      return
    }

    guard isAllowedScheme(apiOrigin) else {
      call.reject("안전한 서버 주소가 필요합니다.")
      return
    }

    do {
      let destination = try modelFileUrl()
      let downloader = ModelDownloader(destination: destination, expectedSizeBytes: modelSizeBytes)
      { [weak self] succeeded in
        DispatchQueue.main.async {
          self?.modelDownloader = nil
          if succeeded {
            call.resolve(["installed": true, "path": destination.path])
          } else {
            call.reject("모델을 설치하지 못했어요. 연결과 저장 공간을 확인해 주세요.")
          }
        }
      }
      modelDownloader = downloader
      downloader.start(from: apiOrigin.appendingPathComponent(modelDownloadPath), token: token)
    } catch { call.reject(storageFailureMessage) }
  }

  private func modelFileUrl() throws -> URL {
    var directory = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
    ).appendingPathComponent(modelDirectoryName, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

    var resourceValues = URLResourceValues()
    resourceValues.isExcludedFromBackup = true
    try directory.setResourceValues(resourceValues)

    return directory.appendingPathComponent(modelFileName)
  }

  private func fileSizeBytes(at file: URL) -> Int64? {
    let attributes = try? FileManager.default.attributesOfItem(atPath: file.path)
    return (attributes?[.size] as? NSNumber)?.int64Value
  }

  private func configuredApiOrigin() -> URL? {
    let origin = getConfig().getString("apiOrigin") ?? ""
    guard let apiOrigin = URL(string: origin), apiOrigin.host != nil, apiOrigin.user == nil,
      apiOrigin.query == nil, apiOrigin.fragment == nil
    else { return nil }

    return apiOrigin
  }

  private func isAllowedScheme(_ apiOrigin: URL) -> Bool {
    if apiOrigin.scheme == "https" { return true }

    #if DEBUG
      return apiOrigin.scheme == "http" && apiOrigin.host == "127.0.0.1"
    #else
      return false
    #endif
  }
}

private final class ModelDownloader: NSObject, URLSessionDownloadDelegate {
  private let requestTimeoutSeconds: TimeInterval = 30

  private let resourceTimeoutSeconds: TimeInterval = 600

  private let readChunkBytes = 65536

  private let httpStatusOk = 200

  private let expectedSha256 = "9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031"

  private let destination: URL

  private let expectedSizeBytes: Int64

  private let completion: (Bool) -> Void

  private var session: URLSession?

  private var succeeded = false

  private let progressLock = NSLock()

  private var receivedBytes: Int64 = 0

  init(destination: URL, expectedSizeBytes: Int64, completion: @escaping (Bool) -> Void) {
    self.destination = destination
    self.expectedSizeBytes = expectedSizeBytes
    self.completion = completion
  }

  func downloadedBytes() -> Int64 {
    progressLock.lock()
    defer { progressLock.unlock() }
    return receivedBytes
  }

  func start(from source: URL, token: String) {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = requestTimeoutSeconds
    configuration.timeoutIntervalForResource = resourceTimeoutSeconds
    configuration.httpCookieStorage = nil
    configuration.urlCache = nil
    session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)

    var request = URLRequest(url: source)
    request.setValue(token, forHTTPHeaderField: "x-speely-download-token")
    session?.downloadTask(with: request).resume()
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    // Refuse redirects so the download token never reaches another host.
    completionHandler(nil)
  }

  func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64
  ) {
    progressLock.lock()
    receivedBytes = max(0, min(totalBytesWritten, expectedSizeBytes))
    progressLock.unlock()

    let announcesOtherSize =
      totalBytesExpectedToWrite > 0 && totalBytesExpectedToWrite != expectedSizeBytes
    if totalBytesWritten > expectedSizeBytes || announcesOtherSize { downloadTask.cancel() }
  }

  func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask,
    didFinishDownloadingTo location: URL
  ) {
    do {
      guard (downloadTask.response as? HTTPURLResponse)?.statusCode == httpStatusOk else { return }
      guard try downloadedFileSizeBytes(at: location) == expectedSizeBytes else { return }
      guard try sha256Hex(of: location) == expectedSha256 else { return }

      try moveIntoPlace(location)
      succeeded = true
    } catch { succeeded = false }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    completion(succeeded && error == nil)
    session.finishTasksAndInvalidate()
    self.session = nil
  }

  private func downloadedFileSizeBytes(at location: URL) throws -> Int64? {
    let attributes = try FileManager.default.attributesOfItem(atPath: location.path)
    return (attributes[.size] as? NSNumber)?.int64Value
  }

  private func sha256Hex(of location: URL) throws -> String {
    let stream = try FileHandle(forReadingFrom: location)
    defer { try? stream.close() }

    var hasher = SHA256()
    while let chunk = try stream.read(upToCount: readChunkBytes), !chunk.isEmpty {
      hasher.update(data: chunk)
    }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }

  private func moveIntoPlace(_ location: URL) throws {
    if FileManager.default.fileExists(atPath: destination.path) {
      _ = try FileManager.default.replaceItemAt(destination, withItemAt: location)
    } else {
      try FileManager.default.moveItem(at: location, to: destination)
    }
  }
}

@objc(SpeelyBridgeViewController)
class SpeelyBridgeViewController: CAPBridgeViewController {
  override func capacitorDidLoad() {
    bridge?.registerPluginInstance(NativeModelFilesPlugin())
    bridge?.registerPluginInstance(NativeOutboxCryptoPlugin())
  }
}

@objc(NativeOutboxCryptoPlugin)
public class NativeOutboxCryptoPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "NativeOutboxCryptoPlugin"
  public let jsName = "NativeOutboxCrypto"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "seal", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "erase", returnType: CAPPluginReturnPromise),
  ]

  private let maximumPlaintextBytes = 1_000_000

  private let maximumAadBase64Length = 4096

  private let maximumIvBase64Length = 64

  private let maximumCiphertextBase64Length = 1_400_000

  private let gcmTagByteCount = 16

  private let keyStore = NativeOutboxKeyStore()

  @objc func erase(_ call: CAPPluginCall) {
    do {
      guard let ownerId = call.getString("ownerId") else { throw OutboxFailure.invalidOwner.error }

      try keyStore.erase(ownerId)
      call.resolve()
    } catch { call.reject("기기 암호화 키를 삭제하지 못했어요. 잠금을 해제하고 다시 시도하세요.") }
  }

  @objc func seal(_ call: CAPPluginCall) {
    do {
      guard let ownerId = call.getString("ownerId"), let plaintext = call.getString("plaintext"),
        plaintext.utf8.count <= maximumPlaintextBytes,
        let additionalData = decodedAdditionalData(call)
      else { throw OutboxFailure.invalidSealRequest.error }

      let sealedBox = try AES.GCM.seal(
        Data(plaintext.utf8), using: keyStore.key(ownerId, create: true),
        authenticating: additionalData)
      call.resolve([
        "iv": sealedBox.nonce.withUnsafeBytes { Data($0).base64EncodedString() },
        "ciphertext": (sealedBox.ciphertext + sealedBox.tag).base64EncodedString(),
      ])
    } catch { call.reject("기기의 등록 요청을 암호화하지 못했어요. 잠금과 저장 공간을 확인하세요.") }
  }

  @objc func open(_ call: CAPPluginCall) {
    do {
      guard let ownerId = call.getString("ownerId"), let ivBase64 = call.getString("iv"),
        ivBase64.count <= maximumIvBase64Length, let iv = Data(base64Encoded: ivBase64),
        let ciphertextBase64 = call.getString("ciphertext"),
        ciphertextBase64.count <= maximumCiphertextBase64Length,
        let ciphertextWithTag = Data(base64Encoded: ciphertextBase64),
        ciphertextWithTag.count >= gcmTagByteCount,
        let additionalData = decodedAdditionalData(call)
      else { throw OutboxFailure.invalidOpenRequest.error }

      let sealedBox = try AES.GCM.SealedBox(
        nonce: AES.GCM.Nonce(data: iv), ciphertext: ciphertextWithTag.dropLast(gcmTagByteCount),
        tag: ciphertextWithTag.suffix(gcmTagByteCount))
      let plaintextData = try AES.GCM.open(
        sealedBox, using: keyStore.key(ownerId, create: false), authenticating: additionalData)
      guard let plaintext = String(data: plaintextData, encoding: .utf8) else {
        throw OutboxFailure.unreadablePlaintext.error
      }

      call.resolve(["plaintext": plaintext])
    } catch { call.reject("보관한 요청을 복구하지 못했어요. 원래 기기와 계정에서 다시 확인하세요.") }
  }

  private func decodedAdditionalData(_ call: CAPPluginCall) -> Data? {
    guard let additionalDataBase64 = call.getString("aad"),
      additionalDataBase64.count <= maximumAadBase64Length
    else { return nil }

    return Data(base64Encoded: additionalDataBase64)
  }
}
