import { readFile, writeFile } from 'node:fs/promises';

// Reviewed patch for capacitor-llama 0.1.6: never log financial source text.
// Fail installation on upstream drift so the fix cannot silently disappear.
const root = 'node_modules/@cantoo/capacitor-llama/';

const marker = '// Speely privacy patch: source text must never enter device logs.';

const iosToggleBefore = JSON.parse(
  await readFile('scripts/build/native-patches/ios-log-toggle-before.json', 'utf8'),
);

const iosToggleAfter = `+ (void)toggleNativeLog:(BOOL)enabled onEmitLog:(void (^)(NSString *level, NSString *text))onEmitLog {
    // Speely privacy: enabling or disabling diagnostics must never restore payload logging.
    (void)enabled; (void)onEmitLog;
    llama_log_set([](lm_ggml_log_level, const char *, void *) {}, nullptr);
    lm_ggml_log_set([](lm_ggml_log_level, const char *, void *) {}, nullptr);
}
`;

const patches = [
  ['ios/Sources/CapacitorLlamaPlugin/LlamaContext.mm', iosToggleBefore, iosToggleAfter],
  [
    'ios/Sources/CapacitorLlamaPlugin/LlamaContext.mm',
    '+ (NSDictionary *)modelInfo:(NSString *)path skip:(NSArray *)skip {\n    struct lm_gguf_init_params params = {',
    '+ (NSDictionary *)modelInfo:(NSString *)path skip:(NSArray *)skip {\n    // Speely privacy: suppress native parser errors before opening user paths.\n    [self toggleNativeLog:NO onEmitLog:nil];\n    struct lm_gguf_init_params params = {',
  ],
  [
    'ios/Sources/CapacitorLlamaPlugin/LlamaContext.mm',
    'NSLog(@"%s: failed to load \'%s\'\\n", __func__, [path UTF8String]);',
    '// Speely privacy: omit model path diagnostics.',
  ],
  [
    'ios/Sources/CapacitorLlamaPlugin/LlamaContext.mm',
    'NSLog(@"chatTemplate: %@", chatTemplate);',
    '// Speely privacy: omit user-controlled chat templates.',
  ],
  [
    'ios/Sources/CapacitorLlamaPlugin/LlamaContext.mm',
    'NSLog(@"embedding: 0: %f, 1: %f, 2: %f", embedding[0], embedding[1], embedding[2]);',
    '// Speely privacy: omit content-derived embeddings.',
  ],
  [
    'ios/Sources/CapacitorLlamaPlugin/CAPLlama.mm',
    'NSLog(@"Native Log - Level: %@, Text: %@", level, text);',
    '// Speely privacy: never forward native diagnostic payloads.',
  ],
  [
    'android/src/main/java/com/capllama/CapacitorLlama.java',
    'Log.d("debug", "completion prompt: " + prompt);',
  ],
  [
    'ios/Sources/CapacitorLlamaPlugin/CapacitorLlamaPlugin.swift',
    'print("Messages JSON String: \\(jsonString ?? "nil")")',
  ],
  [
    'android/src/main/java/com/capllama/LlamaContext.java',
    'if (hasFp16 && isAtLeastArmV84) {',
    '// Speely compatibility patch: require the actual SIMD instructions.\n            if (hasFp16 && isAtLeastArmV84 && hasDotProd && hasI8mm) {',
  ],
];

for (const [path, unsafe, replacement = marker] of patches) {
  const filename = root + path;
  const text = await readFile(filename, 'utf8');

  if (text.includes(replacement) && !text.includes(unsafe)) continue;
  if (text.split(unsafe).length !== 2)
    throw new Error('Review required: native privacy patch no longer matches ' + path);
  await writeFile(filename, text.replace(unsafe, replacement));
}

// Capacitor 7 iOS HTTP cookie rotation: use the response origin, preserve cookie
// parsing (including commas in Expires), and await WebKit before resolving JS.
const httpPath = 'node_modules/@capacitor/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift';

const originalCookieHandler = `    public static func setCookiesFromResponse(_ response: HTTPURLResponse, _ config: InstanceConfiguration?) {
        let headers = response.allHeaderFields
        if let cookies = headers["Set-Cookie"] as? String {
            for cookie in cookies.components(separatedBy: ",") {
                let domainComponents = cookie.lowercased().components(separatedBy: "domain=")
                if domainComponents.count > 1 {
                    CapacitorCookieManager(config).setCookie(
                        domainComponents[1].components(separatedBy: ";")[0],
                        cookie
                    )
                } else {
                    CapacitorCookieManager(config).setCookie("", cookie)
                }
            }
        }
        CapacitorCookieManager(config).syncCookiesToWebView()
    }`;

const cookieHandler = `    // Speely cookie patch: persist the response-origin cookie before JS resumes.
    public static func setCookiesFromResponse(_ response: HTTPURLResponse, _ config: InstanceConfiguration?, completion: @escaping () -> Void) {
        guard let url = response.url else { completion(); return }
        let headers = response.allHeaderFields.reduce(into: [String: String]()) { result, entry in
            result[String(describing: entry.key)] = String(describing: entry.value)
        }
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: headers, for: url)
        guard !cookies.isEmpty else { completion(); return }
        let jar = HTTPCookieStorage.shared
        jar.setCookies(cookies, for: url, mainDocumentURL: nil)
        DispatchQueue.main.async {
            let group = DispatchGroup()
            let webCookies = WKWebsiteDataStore.default().httpCookieStore
            for cookie in cookies {
                group.enter()
                if let expires = cookie.expiresDate, expires <= Date() {
                    jar.deleteCookie(cookie)
                    webCookies.delete(cookie) { group.leave() }
                } else {
                    webCookies.setCookie(cookie) { group.leave() }
                }
            }
            group.notify(queue: .main) {
                // Reconcile URLSession after any observer callbacks from WebKit.
                jar.setCookies(cookies, for: url, mainDocumentURL: nil)
                completion()
            }
        }
    }`;

const originalResolve = `            setCookiesFromResponse(response as! HTTPURLResponse, config)

            let type = ResponseType(rawValue: responseType) ?? .default
            call.resolve(self.buildResponse(data, response as! HTTPURLResponse, responseType: type))`;

const resolveAfterCookies = `            setCookiesFromResponse(response as! HTTPURLResponse, config) {
                let type = ResponseType(rawValue: responseType) ?? .default
                call.resolve(self.buildResponse(data, response as! HTTPURLResponse, responseType: type))
            }`;

let http = await readFile(httpPath, 'utf8');

for (const [before, after] of [
  ['import Foundation\n\n', 'import Foundation\nimport WebKit\n\n'],
  [originalCookieHandler, cookieHandler],
  [originalResolve, resolveAfterCookies],
]) {
  if (http.includes(after) && !http.includes(before)) continue;

  if (http.split(before).length !== 2)
    throw new Error('Review required: iOS cookie patch no longer matches HttpRequestHandler.swift');

  http = http.replace(before, after);
}

await writeFile(httpPath, http);

// On cold start, URLSession's disk jar can contain the pre-rotation token even
// when WebKit has the newer persistent cookie. Restore it before creating a task.
const taskStart =
  '        let task = urlSession.dataTask(with: urlRequest) { (data, response, error) in';

const restoredTaskStart = `        // Speely cookie patch: hydrate URLSession from WebKit before a request.
        DispatchQueue.main.async {
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
                if let cookieURL = urlRequest.url {
                    let jar = HTTPCookieStorage.shared
                    jar.cookies(for: cookieURL)?.forEach { jar.deleteCookie($0) }
                    jar.setCookies(cookies, for: cookieURL, mainDocumentURL: nil)
                }
        let task = urlSession.dataTask(with: urlRequest) { (data, response, error) in`;

const taskEnd = '        task.resume()\n    }\n}';

const restoredTaskEnd = '        task.resume()\n            }\n        }\n    }\n}';

http = await readFile(httpPath, 'utf8');

if (!http.includes(restoredTaskStart) && !http.includes('Speely request cookie snapshot')) {
  if (http.split(taskStart).length !== 2 || http.split(taskEnd).length !== 2)
    throw new Error('Review required: iOS cookie hydration patch no longer matches');

  http = http.replace(taskStart, restoredTaskStart).replace(taskEnd, restoredTaskEnd);
  await writeFile(httpPath, http);
}

// Freeze each request's cookie header before URLSession can observe another
// parallel request clearing the shared jar. Foundation still filters URL scope.
if (!http.includes('Speely request cookie snapshot')) {
  if (!http.includes(restoredTaskStart))
    throw new Error('Review required: cookie snapshot predecessor missing');

  const snapshotStart = restoredTaskStart
    .replace(
      '                if let cookieURL = urlRequest.url {',
      '                var cookieRequest = urlRequest\n                // Speely request cookie snapshot: never reread the shared jar asynchronously.\n                cookieRequest.httpShouldHandleCookies = false\n                cookieRequest.setValue(nil, forHTTPHeaderField: "Cookie")\n                if let cookieURL = urlRequest.url {',
    )
    .replace(
      '                    jar.setCookies(cookies, for: cookieURL, mainDocumentURL: nil)',
      '                    jar.setCookies(cookies, for: cookieURL, mainDocumentURL: nil)\n                    let scopedCookies = jar.cookies(for: cookieURL) ?? []\n                    let fields = HTTPCookie.requestHeaderFields(with: scopedCookies)\n                    cookieRequest.setValue(fields["Cookie"], forHTTPHeaderField: "Cookie")',
    )
    .replace('dataTask(with: urlRequest)', 'dataTask(with: cookieRequest)');

  http = http.replace(restoredTaskStart, snapshotStart);
  await writeFile(httpPath, http);
}
