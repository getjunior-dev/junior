// junior-voice: Junior.app's ears, and its eyes for the notch.
//
//   junior-voice screens
//       One JSON line: every display with its notch (null without one).
//   junior-voice listen [--locale en-US] [--hints "Junior,PR"] [--hold-key 38] [--file clip.aiff [--realtime]] [--engine auto|analyzer|classic]
//       Speech to text on this Mac. JSON lines on stdout:
//         {"type":"downloading"}               first use on macOS 26: the system is fetching its speech model
//         {"type":"ready","onDevice":true,"engine":"analyzer"}
//         {"type":"key","down":true}           --hold-key: is that key (a macOS key code) held, on each change
//         {"type":"level","v":0.31}            mic level 0…1, about 20 a second
//         {"type":"partial","text":"review the"}
//         {"type":"final","text":"Review the PR from Bran."}
//         {"type":"error","code":"mic-denied","message":"…"}
//       Lines on stdin: "stop" ends the recording and prints the final text;
//       "cancel", or stdin closing, quits at once.
//
// Two engines, both Apple's and both on this Mac:
//   analyzer  SpeechAnalyzer, macOS 26 and later. The better one: a newer model, good at whole
//             sentences, and it runs with Dictation and Siri switched off.
//   classic   SFSpeechRecognizer, for older macOS. It refuses to run unless Dictation or Siri is on
//             (it reports that as error code dictation-off).
// `auto` takes the analyzer where it exists and falls back to the classic one.
//
// The words never leave the Mac: the analyzer is on-device only, and the classic engine is used
// only with an on-device model for the locale (ready.onDevice). Without one, `listen` refuses to
// start unless --allow-network is passed, because Apple's servers would hear the audio.
//
//   junior-voice status
//       One JSON line: what macOS has answered for the microphone and for
//       Speech Recognition (authorized | denied | not-asked), never asking.
//
// macOS decides privacy prompts by the "responsible" process, which for a child
// is the app that started it: in dev that is the terminal, whose Info.plist has
// no speech line, so macOS kills the child for asking. So before anything else
// this binary re-executes itself as its own responsible process (the same call
// Chromium makes for native messaging hosts). The prompt then names it, and its
// own linked Info.plist supplies the wording, in dev and in Junior.app alike.
//
// Built by scripts/build-native.mjs into native/bin/junior-voice.
import AVFoundation
import AppKit
import Foundation
import Speech

let out = FileHandle.standardOutput
let outLock = NSLock()

func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
  outLock.lock()
  out.write(data)
  out.write("\n".data(using: .utf8)!)
  outLock.unlock()
}

func fail(_ code: String, _ message: String) -> Never {
  emit(["type": "error", "code": code, "message": message])
  exit(2)
}

func option(_ name: String) -> String? {
  let args = CommandLine.arguments
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

// ---- its own responsible process

@_silgen_name("responsibility_spawnattrs_setdisclaim")
func responsibility_spawnattrs_setdisclaim(_ attr: UnsafeMutablePointer<posix_spawnattr_t?>, _ disclaim: Int32) -> Int32

/** Re-exec in place (same pid, same pipes) with responsibility disclaimed. Returns only if that failed. */
func disclaim() {
  if getenv("JUNIOR_VOICE_DISCLAIMED") != nil { return }
  setenv("JUNIOR_VOICE_DISCLAIMED", "1", 1)
  guard let path = Bundle.main.executablePath else { return }
  var attr: posix_spawnattr_t?
  if posix_spawnattr_init(&attr) != 0 { return }
  defer { posix_spawnattr_destroy(&attr) }
  if responsibility_spawnattrs_setdisclaim(&attr, 1) != 0 { return }
  if posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETEXEC)) != 0 { return }
  var argv: [UnsafeMutablePointer<CChar>?] = CommandLine.arguments.map { strdup($0) }
  argv.append(nil)
  _ = posix_spawn(nil, path, nil, &attr, argv, environ)
}

// ---- status

func status() {
  let speech: String
  switch SFSpeechRecognizer.authorizationStatus() {
  case .authorized: speech = "authorized"
  case .notDetermined: speech = "not-asked"
  default: speech = "denied"
  }
  let mic: String
  switch AVCaptureDevice.authorizationStatus(for: .audio) {
  case .authorized: mic = "authorized"
  case .notDetermined: mic = "not-asked"
  default: mic = "denied"
  }
  let recognizer = SFSpeechRecognizer(locale: Locale(identifier: option("--locale") ?? "en-US"))
  emit(["type": "status", "speech": speech, "mic": mic, "onDevice": recognizer?.supportsOnDeviceRecognition ?? false])
}

// ---- screens

func screens() {
  var list: [[String: Any]] = []
  for s in NSScreen.screens {
    let id = (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.intValue ?? 0
    var entry: [String: Any] = [
      "id": id,
      "width": s.frame.width,
      "height": s.frame.height,
      "menuBar": s.frame.maxY - s.visibleFrame.maxY,
      "notch": NSNull(),
    ]
    // A notch is the gap between the two strips of menu bar beside the camera.
    if s.safeAreaInsets.top > 0, let left = s.auxiliaryTopLeftArea, let right = s.auxiliaryTopRightArea {
      let width = s.frame.width - left.width - right.width
      if width > 0 {
        entry["notch"] = ["x": left.width, "width": width, "height": s.safeAreaInsets.top]
      }
    }
    list.append(entry)
  }
  emit(["type": "screens", "screens": list])
}

// ---- listen

/** The microphone's loudness as 0…1, about 20 times a second. */
func reportLevel(_ buffer: AVAudioPCMBuffer, since last: inout Date) {
  let now = Date()
  if now.timeIntervalSince(last) < 0.05 { return }
  last = now
  guard let data = buffer.floatChannelData?[0] else { return }
  let n = Int(buffer.frameLength)
  if n == 0 { return }
  var sum: Float = 0
  for i in 0..<n { sum += data[i] * data[i] }
  let rms = (sum / Float(n)).squareRoot()
  // Speech sits around -40…-10 dB; map that to 0…1.
  let db = 20 * log10(max(rms, 0.000_01))
  emit(["type": "level", "v": Double(max(0, min(1, (db + 50) / 40)))])
}

/** The classic engine: SFSpeechRecognizer. */
final class Listener {
  let recognizer: SFSpeechRecognizer
  let request = SFSpeechAudioBufferRecognitionRequest()
  let engine = AVAudioEngine()
  var task: SFSpeechRecognitionTask?
  var last = ""
  var done = false
  var stopping = false
  var lastLevel = Date.distantPast

  init(recognizer: SFSpeechRecognizer) {
    self.recognizer = recognizer
  }

  func finish(_ text: String) {
    if done { return }
    done = true
    emit(["type": "final", "text": text])
    exit(0)
  }

  /**
   * Why recognition gave up with nothing heard, when the reason is this Mac's setup and not a quiet
   * room. macOS runs no speech recognition, on-device included, unless Dictation or Siri is on, and
   * it says so only here, as an error on the task. Without this the strip just said "Didn't catch that".
   */
  func setupProblem(_ e: NSError) -> (code: String, message: String)? {
    switch (e.domain, e.code) {
    // Nothing was said, or the task was stopped or cancelled: an empty line, not a fault.
    case ("kAFAssistantErrorDomain", 1110), ("kAFAssistantErrorDomain", 203), ("kAFAssistantErrorDomain", 216), ("kLSRErrorDomain", 301):
      return nil
    case ("kLSRErrorDomain", 201):
      return ("dictation-off", "Dictation is off on this Mac. Turn it on, or just type.")
    case ("kLSRErrorDomain", 102), ("kLSRErrorDomain", 300), ("kAFAssistantErrorDomain", 1101), ("kAFAssistantErrorDomain", 1107):
      return ("no-on-device-model", "The speech model isn’t on this Mac yet. Turn on Dictation, or just type.")
    default:
      // After a stop, an error with nothing heard is almost always "no speech" under another number.
      if stopping { return nil }
      return ("speech-failed", "Speech recognition stopped: \(e.localizedDescription) (\(e.domain) \(e.code)). Type it instead.")
    }
  }

  func start(file: String?, hints: [String]) {
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    if #available(macOS 13.0, *) { request.addsPunctuation = true }
    request.contextualStrings = hints
    let onDevice = recognizer.supportsOnDeviceRecognition
    if onDevice {
      request.requiresOnDeviceRecognition = true
    } else if !CommandLine.arguments.contains("--allow-network") {
      fail("no-on-device-model", "This Mac has no on-device speech model for \(recognizer.locale.identifier). Turn on Dictation in System Settings > Keyboard to download one.")
    }

    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      guard let self else { return }
      if let result {
        let text = result.bestTranscription.formattedString
        self.last = text
        if result.isFinal { self.finish(text) } else { emit(["type": "partial", "text": text]) }
      }
      if let error {
        if self.done { return }
        // Nothing heard and the Mac is why: say that. Otherwise ("no speech detected", a cancelled
        // task) whatever was heard is the answer.
        if self.last.isEmpty, let why = self.setupProblem(error as NSError) { fail(why.code, why.message) }
        self.finish(self.last)
      }
    }

    if let file {
      feed(file: file)
    } else {
      let input = engine.inputNode
      let format = input.outputFormat(forBus: 0)
      if format.sampleRate == 0 { fail("no-mic", "No microphone found.") }
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
        guard let self else { return }
        self.request.append(buffer)
        self.level(buffer)
      }
      engine.prepare()
      do { try engine.start() } catch { fail("no-mic", "The microphone did not start: \(error.localizedDescription)") }
    }
    emit(["type": "ready", "onDevice": onDevice, "locale": recognizer.locale.identifier, "engine": "classic"])
  }

  /** A recording instead of the microphone (tests, and `--file`). */
  func feed(file: String) {
    guard let audio = try? AVAudioFile(forReading: URL(fileURLWithPath: file)) else { fail("bad-file", "Can't read \(file)") }
    DispatchQueue.global().async {
      let format = audio.processingFormat
      while true {
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 4096) else { break }
        do { try audio.read(into: buffer) } catch { break }
        if buffer.frameLength == 0 { break }
        self.request.append(buffer)
        self.level(buffer)
      }
      self.request.endAudio()
    }
  }

  func level(_ buffer: AVAudioPCMBuffer) {
    reportLevel(buffer, since: &lastLevel)
  }

  func stop() {
    stopping = true
    if engine.isRunning {
      engine.stop()
      engine.inputNode.removeTap(onBus: 0)
    }
    request.endAudio()
    // The final result usually follows within a few hundred ms; don't wait forever for it.
    DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { self.finish(self.last) }
  }
}

/**
 * The analyzer engine: SpeechAnalyzer with a SpeechTranscriber, macOS 26 and later. On-device only.
 * Text arrives in pieces: a piece is first "volatile" (still changing), then final. What was heard
 * is every final piece plus the volatile tail.
 */
@available(macOS 26.0, *)
final class Analyzer {
  let locale: Locale
  /** Called instead of starting, when this engine can't serve the locale: the classic one takes over. */
  let fallback: () -> Void
  let engine = AVAudioEngine()
  var analyzer: SpeechAnalyzer?
  var feed: AsyncStream<AnalyzerInput>.Continuation?
  var target: AVAudioFormat?
  var converter: AVAudioConverter?
  var settled = ""
  var loose = ""
  var started = false
  var done = false
  var stopping = false
  var lastLevel = Date.distantPast

  init(locale: Locale, fallback: @escaping () -> Void) {
    self.locale = locale
    self.fallback = fallback
  }

  var heard: String {
    let gap = settled.isEmpty || loose.isEmpty || settled.hasSuffix(" ") || loose.hasPrefix(" ") ? "" : " "
    return (settled + gap + loose).split(whereSeparator: { $0 == " " || $0 == "\n" }).joined(separator: " ")
  }

  func finish() {
    if done { return }
    done = true
    emit(["type": "final", "text": heard])
    exit(0)
  }

  /** It broke. With words already heard, they are the answer; with none, say why. */
  func broke(_ error: Error) {
    if done { return }
    if !heard.isEmpty || stopping { return finish() }
    let e = error as NSError
    fail("speech-failed", "Speech recognition stopped: \(e.localizedDescription) (\(e.domain) \(e.code)). Type it instead.")
  }

  func start(file: String?, hints: [String]) {
    Task { @MainActor in
      do { try await self.run(file: file, hints: hints) } catch { self.broke(error) }
    }
  }

  @MainActor
  func run(file: String?, hints: [String]) async throws {
    guard let supported = await SpeechTranscriber.supportedLocale(equivalentTo: locale) else { return fallback() }
    let transcriber = SpeechTranscriber(locale: supported, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
    // The model is the system's own, shared by every app, fetched once.
    let status = await AssetInventory.status(forModules: [transcriber])
    if status == .unsupported { return fallback() }
    if status != .installed, let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
      emit(["type": "downloading"])
      try await request.downloadAndInstall()
    }
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else { return fallback() }
    target = format

    let analyzer = SpeechAnalyzer(modules: [transcriber])
    self.analyzer = analyzer
    if !hints.isEmpty {
      let context = AnalysisContext()
      context.contextualStrings[.general] = hints
      try await analyzer.setContext(context)
    }
    let (stream, feed) = AsyncStream<AnalyzerInput>.makeStream()
    self.feed = feed

    Task { @MainActor in
      do {
        for try await result in transcriber.results {
          let text = String(result.text.characters)
          if result.isFinal {
            self.settled += (self.settled.isEmpty || self.settled.hasSuffix(" ") || text.hasPrefix(" ") ? "" : " ") + text
            self.loose = ""
          } else {
            self.loose = text
          }
          if !self.done && !self.heard.isEmpty { emit(["type": "partial", "text": self.heard]) }
        }
        // The stream ends once the input is finished and everything is final.
        self.finish()
      } catch { self.broke(error) }
    }

    try await analyzer.start(inputSequence: stream)
    started = true
    // Stopped while the model was still loading: there is nothing to hear any more.
    if stopping { return finish() }

    if let file {
      feedFile(file)
    } else {
      let input = engine.inputNode
      let native = input.outputFormat(forBus: 0)
      if native.sampleRate == 0 { fail("no-mic", "No microphone found.") }
      input.installTap(onBus: 0, bufferSize: 2048, format: native) { [weak self] buffer, _ in
        guard let self else { return }
        reportLevel(buffer, since: &self.lastLevel)
        if let converted = self.convert(buffer) { self.feed?.yield(AnalyzerInput(buffer: converted)) }
      }
      engine.prepare()
      do { try engine.start() } catch { fail("no-mic", "The microphone did not start: \(error.localizedDescription)") }
    }
    emit(["type": "ready", "onDevice": true, "locale": supported.identifier, "engine": "analyzer"])
  }

  /** The microphone's own format into the one the model takes. */
  func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    guard let target else { return nil }
    if buffer.format == target { return buffer }
    if converter == nil || converter?.inputFormat != buffer.format {
      converter = AVAudioConverter(from: buffer.format, to: target)
      converter?.primeMethod = .none
    }
    guard let converter else { return nil }
    let ratio = target.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 32
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return nil }
    var given = false
    var problem: NSError?
    let status = converter.convert(to: out, error: &problem) { _, state in
      if given {
        state.pointee = .noDataNow
        return nil
      }
      given = true
      state.pointee = .haveData
      return buffer
    }
    if status == .error || out.frameLength == 0 { return nil }
    return out
  }

  /** A recording instead of the microphone (tests, and `--file`). `--realtime` feeds it at speaking speed, as a microphone would. */
  func feedFile(_ file: String) {
    guard let audio = try? AVAudioFile(forReading: URL(fileURLWithPath: file)) else { fail("bad-file", "Can't read \(file)") }
    let paced = CommandLine.arguments.contains("--realtime")
    DispatchQueue.global().async {
      let format = audio.processingFormat
      while true {
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 2048) else { break }
        do { try audio.read(into: buffer) } catch { break }
        if buffer.frameLength == 0 { break }
        if let converted = self.convert(buffer) { self.feed?.yield(AnalyzerInput(buffer: converted)) }
        if paced { Thread.sleep(forTimeInterval: Double(buffer.frameLength) / format.sampleRate) }
      }
      DispatchQueue.main.async { self.stop() }
    }
  }

  func stop() {
    if stopping { return }
    stopping = true
    if engine.isRunning {
      engine.stop()
      engine.inputNode.removeTap(onBus: 0)
    }
    feed?.finish()
    // Not started yet (the model is still loading): run() sees `stopping` and ends it.
    guard started, let analyzer else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 8) { self.finish() }
      return
    }
    Task { @MainActor in
      do { try await analyzer.finalizeAndFinishThroughEndOfInput() } catch { self.broke(error) }
      // The results loop ends on its own after this and prints the final line. This is the net under it.
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.finish() }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 6) { self.finish() }
  }
}

func listen() {
  let locale = Locale(identifier: option("--locale") ?? "en-US")
  let hints = (option("--hints") ?? "").split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
  let file = option("--file")
  let want = option("--engine") ?? "auto"

  var stopEngine: () -> Void = {}
  let classic = {
    guard let recognizer = SFSpeechRecognizer(locale: locale) else {
      fail("no-language", "Speech recognition doesn't support \(locale.identifier).")
    }
    if !recognizer.isAvailable { fail("unavailable", "Speech recognition isn't available right now.") }
    let listener = Listener(recognizer: recognizer)
    stopEngine = { listener.stop() }
    listener.start(file: file, hints: hints)
  }
  // The analyzer where macOS has it (26 and later); the classic engine everywhere else, and
  // wherever the analyzer has no model for the locale.
  let begin: () -> Void = {
    if #available(macOS 26.0, *), want != "classic", SpeechTranscriber.isAvailable {
      let analyzer = Analyzer(locale: locale, fallback: classic)
      stopEngine = { analyzer.stop() }
      analyzer.start(file: file, hints: hints)
    } else {
      classic()
    }
  }

  // stdin: stop / cancel. A closed stdin means the app went away.
  DispatchQueue.global().async {
    while let line = readLine() {
      let cmd = line.trimmingCharacters(in: .whitespacesAndNewlines)
      if cmd == "stop" { DispatchQueue.main.async { stopEngine() } }
      if cmd == "cancel" { exit(0) }
    }
    if file == nil { exit(0) }
  }

  // Push to talk: the app's global shortcut only reports the press, so the
  // release is read here, from the keyboard's state (no event tap, no permission).
  if let code = option("--hold-key").flatMap({ UInt16($0) }) {
    var was: Bool? = nil
    Timer.scheduledTimer(withTimeInterval: 0.03, repeats: true) { _ in
      let down = CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(code))
      if down != was {
        was = down
        emit(["type": "key", "down": down])
      }
    }
  }

  let withMic = {
    if file != nil { begin(); return }
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: begin()
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .audio) { ok in
        DispatchQueue.main.async {
          if ok { begin() } else { fail("mic-denied", "Junior isn't allowed to use the microphone.") }
        }
      }
    default: fail("mic-denied", "Junior isn't allowed to use the microphone.")
    }
  }
  switch SFSpeechRecognizer.authorizationStatus() {
  case .authorized: withMic()
  case .notDetermined:
    SFSpeechRecognizer.requestAuthorization { status in
      DispatchQueue.main.async {
        if status == .authorized { withMic() } else { fail("speech-denied", "Junior isn't allowed to use Speech Recognition.") }
      }
    }
  default: fail("speech-denied", "Junior isn't allowed to use Speech Recognition.")
  }
  RunLoop.main.run()
}

switch CommandLine.arguments.dropFirst().first {
case "screens": screens()
case "status":
  disclaim()
  status()
case "listen":
  disclaim()
  listen()
default:
  FileHandle.standardError.write("usage: junior-voice screens | status | listen [--locale en-US] [--hints a,b] [--file clip.aiff] [--engine auto|analyzer|classic] [--allow-network]\n".data(using: .utf8)!)
  exit(64)
}
