import Foundation
import Capacitor
import CryptoKit
import Security

@objc(NativeModelFilesPlugin)
public class NativeModelFilesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeModelFilesPlugin"
    public let jsName = "NativeModelFiles"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "install", returnType: CAPPluginReturnPromise)
    ]
    private let size: Int64 = 639446688
    private var downloader: ModelDownloader?
    private func target() throws -> URL {
        var directory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("SpeelyModels", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var values = URLResourceValues(); values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        return directory.appendingPathComponent("extractor-v1.gguf")
    }
    @objc func status(_ call: CAPPluginCall) {
        do {
            let url = try target()
            let bytes = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value
            var result: [String: Any] = ["installed": bytes == size, "bytes": size,
                "downloading": downloader != nil, "downloadedBytes": downloader?.downloadedBytes() ?? 0]
            if bytes == size { result["path"] = url.path }
            call.resolve(result)
        } catch { call.reject("모델 저장 공간을 확인해 주세요.") }
    }
    @objc func install(_ call: CAPPluginCall) {
        guard downloader == nil else { call.reject("모델 설치가 진행 중입니다."); return }
        guard let token = call.getString("token"), token.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else { call.reject("모델 다운로드 권한을 다시 받아 주세요."); return }
        let origin = getConfig().getString("apiOrigin") ?? ""
        guard let base = URL(string: origin), let host = base.host, base.user == nil, base.query == nil, base.fragment == nil else { call.reject("앱 서버 주소를 먼저 설정해야 합니다."); return }
        var allowed = base.scheme == "https"
        #if DEBUG
        allowed = allowed || (base.scheme == "http" && host == "127.0.0.1")
        #endif
        guard allowed else { call.reject("안전한 서버 주소가 필요합니다."); return }
        do {
            let destination = try target()
            let download = ModelDownloader(destination: destination, limit: size) { [weak self] success in
                DispatchQueue.main.async {
                    self?.downloader = nil
                    if success { call.resolve(["installed": true, "path": destination.path]) }
                    else { call.reject("모델을 설치하지 못했어요. 연결과 저장 공간을 확인해 주세요.") }
                }
            }
            downloader = download
            download.start(base.appendingPathComponent("models/extractor.gguf"), token: token)
        } catch { call.reject("모델 저장 공간을 확인해 주세요.") }
    }
}

private final class ModelDownloader: NSObject, URLSessionDownloadDelegate {
    let destination: URL
    let limit: Int64
    let completion: (Bool) -> Void
    var session: URLSession?
    var succeeded = false
    private let progressLock = NSLock()
    private var receivedBytes: Int64 = 0
    func downloadedBytes() -> Int64 {
        progressLock.lock(); defer { progressLock.unlock() }
        return receivedBytes
    }
    init(destination: URL, limit: Int64, completion: @escaping (Bool) -> Void) {
        self.destination = destination; self.limit = limit; self.completion = completion
    }
    func start(_ url: URL, token: String) {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30; config.timeoutIntervalForResource = 600
        config.httpCookieStorage = nil; config.urlCache = nil
        session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        var request = URLRequest(url: url)
        request.setValue(token, forHTTPHeaderField: "x-speely-download-token")
        session?.downloadTask(with: request).resume()
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        progressLock.lock(); receivedBytes = max(0, min(totalBytesWritten, limit)); progressLock.unlock()
        if totalBytesWritten > limit || (totalBytesExpectedToWrite > 0 && totalBytesExpectedToWrite != limit) { downloadTask.cancel() }
    }
    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        do {
            guard (downloadTask.response as? HTTPURLResponse)?.statusCode == 200 else { return }
            guard (try FileManager.default.attributesOfItem(atPath: location.path)[.size] as? NSNumber)?.int64Value == limit else { return }
            let stream = try FileHandle(forReadingFrom: location); defer { try? stream.close() }
            var hasher = SHA256()
            while let block = try stream.read(upToCount: 65536), !block.isEmpty { hasher.update(data: block) }
            let checksum = hasher.finalize().map { String(format: "%02x", $0) }.joined()
            guard checksum == "9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031" else { return }
            if FileManager.default.fileExists(atPath: destination.path) { _ = try FileManager.default.replaceItemAt(destination, withItemAt: location) }
            else { try FileManager.default.moveItem(at: location, to: destination) }
            succeeded = true
        } catch { succeeded = false }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        completion(succeeded && error == nil)
        session.finishTasksAndInvalidate(); self.session = nil
    }
}

@objc(SpeelyBridgeViewController)
class SpeelyBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() { bridge?.registerPluginInstance(NativeModelFilesPlugin()); bridge?.registerPluginInstance(NativeOutboxCryptoPlugin()) }
}


@objc(NativeOutboxCryptoPlugin)
public class NativeOutboxCryptoPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeOutboxCryptoPlugin"
    public let jsName = "NativeOutboxCrypto"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "seal", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "erase", returnType: CAPPluginReturnPromise)]
    private let keys = NativeOutboxKeyStore()
    @objc func erase(_ call: CAPPluginCall) {
        do {
            guard let owner = call.getString("ownerId") else { throw NSError(domain: "Outbox", code: 1) }
            try keys.erase(owner)
            call.resolve()
        } catch { call.reject("기기 암호화 키를 삭제하지 못했어요. 잠금을 해제하고 다시 시도하세요.") }
    }
    @objc func seal(_ call: CAPPluginCall) {
        do {
            guard let owner = call.getString("ownerId"), let text = call.getString("plaintext"), text.utf8.count <= 1_000_000,
                  let aadText = call.getString("aad"), aadText.count <= 4096, let aad = Data(base64Encoded: aadText) else { throw NSError(domain: "Outbox", code: 2) }
            let box = try AES.GCM.seal(Data(text.utf8), using: keys.key(owner, create: true), authenticating: aad)
            call.resolve(["iv": box.nonce.withUnsafeBytes { Data($0).base64EncodedString() }, "ciphertext": (box.ciphertext + box.tag).base64EncodedString()])
        } catch { call.reject("기기의 등록 요청을 암호화하지 못했어요. 잠금과 저장 공간을 확인하세요.") }
    }
    @objc func open(_ call: CAPPluginCall) {
        do {
            guard let owner = call.getString("ownerId"), let ivText = call.getString("iv"), ivText.count <= 64, let iv = Data(base64Encoded: ivText),
                  let cipherText = call.getString("ciphertext"), cipherText.count <= 1_400_000, let cipher = Data(base64Encoded: cipherText), cipher.count >= 16,
                  let aadText = call.getString("aad"), aadText.count <= 4096, let aad = Data(base64Encoded: aadText) else { throw NSError(domain: "Outbox", code: 3) }
            let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: iv), ciphertext: cipher.dropLast(16), tag: cipher.suffix(16))
            let data = try AES.GCM.open(box, using: keys.key(owner, create: false), authenticating: aad)
            guard let text = String(data: data, encoding: .utf8) else { throw NSError(domain: "Outbox", code: 4) }
            call.resolve(["plaintext": text])
        } catch { call.reject("보관한 요청을 복구하지 못했어요. 원래 기기와 계정에서 다시 확인하세요.") }
    }
}
