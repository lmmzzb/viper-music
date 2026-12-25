import AVFoundation
import CryptoKit
import Foundation
import MediaPlayer
#if canImport(UIKit)
import UIKit
#endif

public protocol AudioStreamPlayerDelegate: AnyObject {
  func playerDidUpdateState(_ state: String)
  func playerDidUpdateProgress(positionMs: Double, durationMs: Double, bufferedRatio: Double)
  func playerDidFinishTrack()
  func playerDidChangeRoute(routeType: String, deviceName: String, sampleRate: Double)
  func playerDidReceiveRemoteCommand(_ command: String)
  func playerDidFail(code: String, message: String)
}

public final class AudioStreamPlayer: NSObject, @unchecked Sendable {
  public weak var delegate: AudioStreamPlayerDelegate?

  private let engine = AVAudioEngine()
  private var sourceNode: AVAudioSourceNode?
  private var dspBridge: ViperDSPBridge
  private var renderFormat: AVAudioFormat

  private let stateLock = NSLock()
  private let decodeQueue = DispatchQueue(label: "com.vipermusic.decode", qos: .userInitiated)
  private var urlSession: URLSession!

  private var generation: UInt64 = 0
  private var currentState: String = "idle"
  private var isDecodingActive = false
  private var decoderReachedEOF = false
  private var totalFileFrames: AVAudioFramePosition = 0
  private var fileSampleRate: Double = 48000.0
  private var pendingSeekSeconds: Double?
  private var activeDownloadTask: URLSessionDownloadTask?
  private var activeAudioFile: AVAudioFile?
  private var activeConverter: AVAudioConverter?

  private var progressTimer: DispatchSourceTimer?
  private var currentNowPlayingInfo: [String: Any] = [:]
  private var currentArtworkTask: URLSessionDataTask?
  private var currentDurationSeconds: Double = 0

  private lazy var cacheDirectory: URL = {
    let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    let dir = base.appendingPathComponent("viper-audio-cache", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }()

  public override init() {
    let sessionRate = AVAudioSession.sharedInstance().sampleRate
    let initialRate = sessionRate > 8000 ? sessionRate : 48000.0
    self.renderFormat = AVAudioFormat(standardFormatWithSampleRate: initialRate, channels: 2)!
    self.dspBridge = ViperDSPBridge(sampleRate: initialRate, channels: 2)
    super.init()

    let config = URLSessionConfiguration.default
    config.timeoutIntervalForRequest = 20
    config.timeoutIntervalForResource = 180
    self.urlSession = URLSession(configuration: config)

    configureAudioSession()
    setupAudioEngineGraph()
    setupRemoteCommands()
    startProgressTimer()
  }

  deinit {
    progressTimer?.cancel()
    NotificationCenter.default.removeObserver(self)
    engine.stop()
  }

  // MARK: - Audio Session & Engine Setup

  private func configureAudioSession() {
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.playback, mode: .default, options: [])
      try session.setActive(true)
    } catch {
      delegate?.playerDidFail(code: "SESSION_INIT", message: error.localizedDescription)
    }

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleRouteChange(_:)),
      name: AVAudioSession.routeChangeNotification,
      object: session
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleInterruption(_:)),
      name: AVAudioSession.interruptionNotification,
      object: session
    )
  }

  private func setupAudioEngineGraph() {
    if let existing = sourceNode {
      engine.detach(existing)
    }

    let rate = AVAudioSession.sharedInstance().sampleRate
    let targetRate = rate > 8000 ? rate : 48000.0
    renderFormat = AVAudioFormat(standardFormatWithSampleRate: targetRate, channels: 2)!
    dspBridge.prepare(withSampleRate: targetRate, channels: 2)

    let bridge = self.dspBridge
    let node = AVAudioSourceNode(format: renderFormat) { _, _, frameCount, audioBufferList -> OSStatus in
      _ = bridge.render(into: audioBufferList, frameCount: frameCount)
      return noErr
    }

    sourceNode = node
    engine.attach(node)
    engine.connect(node, to: engine.mainMixerNode, format: renderFormat)
    engine.prepare()
  }

  private func ensureEngineRunning() {
    do {
      try AVAudioSession.sharedInstance().setActive(true)
      if !engine.isRunning {
        try engine.start()
      }
    } catch {
      delegate?.playerDidFail(code: "ENGINE_START", message: error.localizedDescription)
    }
  }

  // MARK: - Public Controls

  public func loadAndPlay(
    urlString: String,
    headers: [String: String],
    cacheKey: String?,
    title: String,
    artist: String,
    album: String,
    artworkUrl: String?,
    durationHintSeconds: Double,
    startSeconds: Double
  ) {
    stateLock.lock()
    generation &+= 1
    let currentGen = generation
    isDecodingActive = false
    decoderReachedEOF = false
    pendingSeekSeconds = startSeconds > 0 ? startSeconds : nil
    activeDownloadTask?.cancel()
    activeDownloadTask = nil
    activeAudioFile = nil
    activeConverter = nil
    currentDurationSeconds = max(0, durationHintSeconds)
    stateLock.unlock()

    dspBridge.clearRingBuffer()
    dspBridge.resetEngine()
    dspBridge.setPlayedFrameOffset(Int64(max(0, startSeconds) * renderFormat.sampleRate))

    updateNowPlaying(title: title, artist: artist, album: album, artworkUrl: artworkUrl, durationSeconds: durationHintSeconds, positionSeconds: startSeconds, rate: 0.0)
    emitState("loading")

    guard let url = resolveAudioURL(urlString) else {
      emitState("error")
      delegate?.playerDidFail(code: "INVALID_URL", message: "Invalid audio URL: \(urlString)")
      return
    }

    if url.isFileURL {
      openAndStreamLocalFile(fileURL: url, gen: currentGen)
      return
    }

    let keyInput = cacheKey ?? urlString
    if let cachedURL = findCachedFileURL(forKey: keyInput) {
      openAndStreamLocalFile(fileURL: cachedURL, gen: currentGen)
      return
    }

    let initialExt = url.pathExtension.isEmpty ? "audio" : url.pathExtension
    let fallbackDest = cacheFileURL(forKey: keyInput, ext: initialExt)
    downloadAndPlay(remoteURL: url, headers: headers, cacheKey: keyInput, destinationURL: fallbackDest, gen: currentGen)
  }

  public func pause() {
    stateLock.lock()
    let wasPlaying = currentState == "playing"
    stateLock.unlock()
    if wasPlaying {
      engine.pause()
      emitState("paused")
      syncNowPlayingRate(0.0)
    }
  }

  public func resume() {
    ensureEngineRunning()
    emitState("playing")
    syncNowPlayingRate(1.0)
  }

  public func stop() {
    stateLock.lock()
    generation &+= 1
    isDecodingActive = false
    decoderReachedEOF = false
    activeDownloadTask?.cancel()
    activeDownloadTask = nil
    activeAudioFile = nil
    activeConverter = nil
    stateLock.unlock()

    engine.pause()
    dspBridge.clearRingBuffer()
    dspBridge.setPlayedFrameOffset(0)
    emitState("idle")
  }

  public func seek(toSeconds seconds: Double) {
    var shouldRestartDecode = false
    var activeGen: UInt64 = 0
    stateLock.lock()
    guard activeAudioFile != nil else {
      pendingSeekSeconds = max(0, seconds)
      stateLock.unlock()
      return
    }
    pendingSeekSeconds = max(0, seconds)
    decoderReachedEOF = false
    if !isDecodingActive && currentState == "playing" {
      isDecodingActive = true
      shouldRestartDecode = true
      activeGen = generation
    }
    stateLock.unlock()

    dspBridge.clearRingBuffer()
    dspBridge.setPlayedFrameOffset(Int64(max(0, seconds) * renderFormat.sampleRate))
    syncNowPlayingPosition(max(0, seconds))
    if shouldRestartDecode {
      startDecodeLoop(gen: activeGen)
    }
  }

  // MARK: - DSP & Route Controls

  public func applyDspConfigJson(_ json: String) -> Bool {
    return dspBridge.applyDspConfigJson(json)
  }

  public func loadIrsFile(path: String) -> Bool {
    return dspBridge.loadIrsFile(atPath: path)
  }

  public func unloadIrs() {
    dspBridge.unloadIrs()
  }

  public func getSpectrumBins() -> [NSNumber] {
    return dspBridge.copySpectrumBins()
  }

  public func getEngineBackendName() -> String {
    return dspBridge.engineBackendName()
  }

  public func getCurrentRoute() -> [String: Any] {
    let session = AVAudioSession.sharedInstance()
    let outputs = session.currentRoute.outputs
    guard let first = outputs.first else {
      return ["routeType": "speaker", "deviceName": "Speaker", "sampleRate": session.sampleRate]
    }
    let routeType: String
    switch first.portType {
    case .builtInSpeaker, .builtInReceiver:
      routeType = "speaker"
    case .headphones, .usbAudio, .lineOut:
      routeType = "wired"
    case .bluetoothA2DP, .bluetoothHFP, .bluetoothLE:
      routeType = "bluetooth"
    default:
      routeType = "other"
    }
    return [
      "routeType": routeType,
      "deviceName": first.portName,
      "sampleRate": session.sampleRate,
    ]
  }

  public func getCacheSizeBytes() -> Int64 {
    guard let files = try? FileManager.default.contentsOfDirectory(at: cacheDirectory, includingPropertiesForKeys: [.fileSizeKey]) else {
      return 0
    }
    var total: Int64 = 0
    for f in files {
      if let val = try? f.resourceValues(forKeys: [.fileSizeKey]).fileSize {
        total += Int64(val)
      }
    }
    return total
  }

  public func clearCache() {
    guard let files = try? FileManager.default.contentsOfDirectory(at: cacheDirectory, includingPropertiesForKeys: nil) else {
      return
    }
    for f in files {
      try? FileManager.default.removeItem(at: f)
    }
  }

  // MARK: - Download & Decode Pipeline

  private static let knownCacheExtensions = ["mp3", "flac", "m4a", "wav", "aac", "alac", "audio"]

  private func resolveAudioURL(_ urlString: String) -> URL? {
    if let direct = URL(string: urlString) {
      return direct
    }
    if urlString.hasPrefix("file://") {
      let stripped = String(urlString.dropFirst("file://".count))
      let decoded = stripped.removingPercentEncoding ?? stripped
      return URL(fileURLWithPath: decoded)
    }
    if let encoded = urlString.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
      return URL(string: encoded)
    }
    return nil
  }

  private func cacheBaseName(forKey key: String) -> String {
    let digest = SHA256.hash(data: Data(key.utf8))
    return digest.map { String(format: "%02x", $0) }.joined()
  }

  private func cacheFileURL(forKey key: String, ext: String) -> URL {
    let hex = cacheBaseName(forKey: key)
    let cleanExt = ext.lowercased().replacingOccurrences(of: "[^a-z0-9]", with: "", options: .regularExpression)
    let suffix = cleanExt.isEmpty ? "audio" : cleanExt
    return cacheDirectory.appendingPathComponent("\(hex).\(suffix)")
  }

  private func findCachedFileURL(forKey key: String) -> URL? {
    for ext in Self.knownCacheExtensions {
      let candidate = cacheFileURL(forKey: key, ext: ext)
      if let attrs = try? FileManager.default.attributesOfItem(atPath: candidate.path),
         let size = attrs[.size] as? NSNumber, size.int64Value > 1024 {
        return candidate
      }
    }
    return nil
  }

  private func detectAudioExtension(response: URLResponse?, fallbackURL: URL) -> String {
    if let mime = response?.mimeType?.lowercased() {
      if mime.contains("flac") { return "flac" }
      if mime.contains("mpeg") || mime.contains("mp3") { return "mp3" }
      if mime.contains("mp4") || mime.contains("m4a") { return "m4a" }
      if mime.contains("aac") { return "aac" }
      if mime.contains("wav") || mime.contains("wave") { return "wav" }
      if mime.contains("alac") { return "alac" }
      if mime.contains("ogg") { return "ogg" }
    }
    if let suggested = response?.suggestedFilename {
      let ext = (suggested as NSString).pathExtension.lowercased()
      if Self.knownCacheExtensions.contains(ext) && ext != "audio" {
        return ext
      }
    }
    let urlExt = fallbackURL.pathExtension.lowercased()
    if !urlExt.isEmpty { return urlExt }
    return "mp3"
  }

  private func downloadAndPlay(
    remoteURL: URL,
    headers: [String: String],
    cacheKey: String,
    destinationURL: URL,
    gen: UInt64
  ) {
    var request = URLRequest(url: remoteURL)
    for (k, v) in headers {
      request.setValue(v, forHTTPHeaderField: k)
    }

    let task = urlSession.downloadTask(with: request) { [weak self] tempURL, response, error in
      guard let self = self else { return }
      self.stateLock.lock()
      let validGen = (self.generation == gen)
      self.stateLock.unlock()
      if !validGen { return }

      if let error = error {
        if (error as NSError).code == NSURLErrorCancelled { return }
        self.emitState("error")
        self.delegate?.playerDidFail(code: "DOWNLOAD_FAILED", message: error.localizedDescription)
        return
      }

      if let httpResp = response as? HTTPURLResponse, httpResp.statusCode >= 400 {
        self.emitState("error")
        self.delegate?.playerDidFail(code: "HTTP_\(httpResp.statusCode)", message: "Remote source returned HTTP \(httpResp.statusCode)")
        return
      }

      guard let tempURL = tempURL else {
        self.emitState("error")
        self.delegate?.playerDidFail(code: "EMPTY_BODY", message: "Downloaded file missing")
        return
      }

      let detectedExt = self.detectAudioExtension(response: response, fallbackURL: destinationURL)
      let finalURL = self.cacheFileURL(forKey: cacheKey, ext: detectedExt)

      do {
        if FileManager.default.fileExists(atPath: finalURL.path) {
          try FileManager.default.removeItem(at: finalURL)
        }
        try FileManager.default.moveItem(at: tempURL, to: finalURL)
        self.openAndStreamLocalFile(fileURL: finalURL, gen: gen)
      } catch {
        self.emitState("error")
        self.delegate?.playerDidFail(code: "CACHE_WRITE", message: error.localizedDescription)
      }
    }

    stateLock.lock()
    if generation == gen {
      activeDownloadTask = task
    }
    stateLock.unlock()
    task.resume()
  }

  private func openAndStreamLocalFile(fileURL: URL, gen: UInt64) {
    do {
      let audioFile = try AVAudioFile(forReading: fileURL)
      let fileFormat = audioFile.processingFormat

      guard let converter = AVAudioConverter(from: fileFormat, to: renderFormat) else {
        emitState("error")
        delegate?.playerDidFail(code: "CONVERTER_INIT", message: "Unsupported audio format")
        return
      }

      let durationSec = Double(audioFile.length) / max(1.0, fileFormat.sampleRate)

      stateLock.lock()
      guard generation == gen else {
        stateLock.unlock()
        return
      }
      activeAudioFile = audioFile
      activeConverter = converter
      totalFileFrames = audioFile.length
      fileSampleRate = fileFormat.sampleRate
      currentDurationSeconds = durationSec
      isDecodingActive = true
      decoderReachedEOF = false
      if let initialSeek = pendingSeekSeconds {
        let targetFrame = AVAudioFramePosition(initialSeek * fileFormat.sampleRate)
        audioFile.framePosition = min(max(0, targetFrame), audioFile.length)
        pendingSeekSeconds = nil
      }
      stateLock.unlock()

      ensureEngineRunning()
      emitState("playing")
      syncNowPlayingDurationAndRate(duration: durationSec, rate: 1.0)
      startDecodeLoop(gen: gen)
    } catch {
      emitState("error")
      delegate?.playerDidFail(code: "DECODE_OPEN", message: error.localizedDescription)
    }
  }

  private func startDecodeLoop(gen: UInt64) {
    decodeQueue.async { [weak self] in
      guard let self = self else { return }
      let chunkFrames: AVAudioFrameCount = 4096

      while true {
        self.stateLock.lock()
        let active = self.isDecodingActive && (self.generation == gen)
        let audioFile = self.activeAudioFile
        let converter = self.activeConverter
        let seekTarget = self.pendingSeekSeconds
        if seekTarget != nil {
          self.pendingSeekSeconds = nil
        }
        self.stateLock.unlock()

        if !active { break }
        guard let file = audioFile, let conv = converter else { break }

        if let seekSec = seekTarget {
          let framePos = AVAudioFramePosition(seekSec * file.processingFormat.sampleRate)
          file.framePosition = min(max(0, framePos), file.length)
          conv.reset()
        }

        let ratio = self.renderFormat.sampleRate / max(1.0, file.processingFormat.sampleRate)
        let outCap = AVAudioFrameCount(ceil(Double(chunkFrames) * ratio)) + 128

        // Ensure ring buffer can hold the full converted buffer in one atomic write
        while self.dspBridge.freeFrames() < UInt(outCap) {
          self.stateLock.lock()
          let stillActive = self.isDecodingActive && (self.generation == gen) && (self.pendingSeekSeconds == nil)
          self.stateLock.unlock()
          if !stillActive { break }
          Thread.sleep(forTimeInterval: 0.02)
        }

        self.stateLock.lock()
        let okToRead = self.isDecodingActive && (self.generation == gen)
        self.stateLock.unlock()
        if !okToRead { break }

        guard let inBuffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: chunkFrames) else {
          break
        }

        do {
          try file.read(into: inBuffer, frameCount: chunkFrames)
        } catch {
          break
        }

        if inBuffer.frameLength == 0 {
          self.stateLock.lock()
          if self.generation == gen {
            self.decoderReachedEOF = true
            self.isDecodingActive = false
          }
          self.stateLock.unlock()
          break
        }

        guard let outBuffer = AVAudioPCMBuffer(pcmFormat: self.renderFormat, frameCapacity: outCap) else {
          break
        }

        var inputConsumed = false
        var convError: NSError?
        conv.convert(to: outBuffer, error: &convError) { _, outStatus in
          if inputConsumed {
            outStatus.pointee = .noDataNow
            return nil
          }
          inputConsumed = true
          outStatus.pointee = .haveData
          return inBuffer
        }

        if outBuffer.frameLength > 0 {
          _ = self.dspBridge.write(outBuffer)
        }
      }
    }
  }

  // MARK: - Progress & Track Completion Timer

  private func startProgressTimer() {
    let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
    timer.schedule(deadline: .now() + 0.25, repeating: 0.25)
    timer.setEventHandler { [weak self] in
      guard let self = self else { return }
      self.stateLock.lock()
      let state = self.currentState
      let eof = self.decoderReachedEOF
      let durationSec = self.currentDurationSeconds
      self.stateLock.unlock()

      guard state == "playing" else { return }
      let played = Double(self.dspBridge.playedFrames())
      let posSec = played / max(1.0, self.renderFormat.sampleRate)
      let bufferedRatio = durationSec > 0 ? min(1.0, (posSec + Double(self.dspBridge.availableFrames()) / self.renderFormat.sampleRate) / durationSec) : 0.0

      self.delegate?.playerDidUpdateProgress(
        positionMs: posSec * 1000.0,
        durationMs: durationSec * 1000.0,
        bufferedRatio: bufferedRatio
      )

      if eof && self.dspBridge.availableFrames() == 0 {
        self.engine.pause()
        self.emitState("ended")
        self.delegate?.playerDidFinishTrack()
      }
    }
    timer.resume()
    progressTimer = timer
  }

  private func emitState(_ newState: String) {
    stateLock.lock()
    currentState = newState
    stateLock.unlock()
    delegate?.playerDidUpdateState(newState)
  }

  // MARK: - Now Playing & Remote Command Center

  private func setupRemoteCommands() {
    let cc = MPRemoteCommandCenter.shared()
    cc.playCommand.addTarget { [weak self] _ in
      self?.resume()
      self?.delegate?.playerDidReceiveRemoteCommand("play")
      return .success
    }
    cc.pauseCommand.addTarget { [weak self] _ in
      self?.pause()
      self?.delegate?.playerDidReceiveRemoteCommand("pause")
      return .success
    }
    cc.togglePlayPauseCommand.addTarget { [weak self] _ in
      guard let self = self else { return .commandFailed }
      self.stateLock.lock()
      let isPlaying = self.currentState == "playing"
      self.stateLock.unlock()
      if isPlaying {
        self.pause()
      } else {
        self.resume()
      }
      self.delegate?.playerDidReceiveRemoteCommand("toggle")
      return .success
    }
    cc.nextTrackCommand.addTarget { [weak self] _ in
      self?.delegate?.playerDidReceiveRemoteCommand("next")
      return .success
    }
    cc.previousTrackCommand.addTarget { [weak self] _ in
      self?.delegate?.playerDidReceiveRemoteCommand("previous")
      return .success
    }
    cc.changePlaybackPositionCommand.addTarget { [weak self] event in
      guard let posEvent = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
      self?.seek(toSeconds: posEvent.positionTime)
      return .success
    }
  }

  public func updateNowPlaying(
    title: String,
    artist: String,
    album: String,
    artworkUrl: String?,
    durationSeconds: Double,
    positionSeconds: Double,
    rate: Double
  ) {
    let info: [String: Any] = [
      MPMediaItemPropertyTitle: title,
      MPMediaItemPropertyArtist: artist,
      MPMediaItemPropertyAlbumTitle: album,
      MPMediaItemPropertyPlaybackDuration: max(0, durationSeconds),
      MPNowPlayingInfoPropertyElapsedPlaybackTime: max(0, positionSeconds),
      MPNowPlayingInfoPropertyPlaybackRate: rate,
    ]
    stateLock.lock()
    currentNowPlayingInfo = info
    stateLock.unlock()
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info

    currentArtworkTask?.cancel()
    #if canImport(UIKit)
    if let artStr = artworkUrl, let url = URL(string: artStr) {
      currentArtworkTask = urlSession.dataTask(with: url) { [weak self] data, _, _ in
        guard let self = self, let data = data, let img = UIImage(data: data) else { return }
        let artwork = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
        DispatchQueue.main.async {
          self.stateLock.lock()
          self.currentNowPlayingInfo[MPMediaItemPropertyArtwork] = artwork
          let snapshot = self.currentNowPlayingInfo
          self.stateLock.unlock()
          MPNowPlayingInfoCenter.default().nowPlayingInfo = snapshot
        }
      }
      currentArtworkTask?.resume()
    }
    #endif
  }

  private func syncNowPlayingRate(_ rate: Double) {
    let posSec = Double(dspBridge.playedFrames()) / max(1.0, renderFormat.sampleRate)
    stateLock.lock()
    currentNowPlayingInfo[MPNowPlayingInfoPropertyPlaybackRate] = rate
    currentNowPlayingInfo[MPNowPlayingInfoPropertyElapsedPlaybackTime] = posSec
    let snapshot = currentNowPlayingInfo
    stateLock.unlock()
    MPNowPlayingInfoCenter.default().nowPlayingInfo = snapshot
  }

  private func syncNowPlayingPosition(_ posSec: Double) {
    stateLock.lock()
    currentNowPlayingInfo[MPNowPlayingInfoPropertyElapsedPlaybackTime] = posSec
    let snapshot = currentNowPlayingInfo
    stateLock.unlock()
    MPNowPlayingInfoCenter.default().nowPlayingInfo = snapshot
  }

  private func syncNowPlayingDurationAndRate(duration: Double, rate: Double) {
    let posSec = Double(dspBridge.playedFrames()) / max(1.0, renderFormat.sampleRate)
    stateLock.lock()
    currentNowPlayingInfo[MPMediaItemPropertyPlaybackDuration] = duration
    currentNowPlayingInfo[MPNowPlayingInfoPropertyElapsedPlaybackTime] = posSec
    currentNowPlayingInfo[MPNowPlayingInfoPropertyPlaybackRate] = rate
    let snapshot = currentNowPlayingInfo
    stateLock.unlock()
    MPNowPlayingInfoCenter.default().nowPlayingInfo = snapshot
  }

  // MARK: - Notifications (Route Change & Interruptions)

  @objc private func handleRouteChange(_ notification: Notification) {
    guard let info = notification.userInfo,
          let reasonRaw = info[AVAudioSessionRouteChangeReasonKey] as? UInt,
          let reason = AVAudioSession.RouteChangeReason(rawValue: reasonRaw) else {
      return
    }

    if reason == .oldDeviceUnavailable {
      pause()
    }

    let route = getCurrentRoute()
    let rType = route["routeType"] as? String ?? "speaker"
    let dName = route["deviceName"] as? String ?? "Speaker"
    let sRate = route["sampleRate"] as? Double ?? 48000.0

    // Re-sync engine format if hardware sample rate changed (e.g. external DAC plugged in)
    if abs(sRate - renderFormat.sampleRate) > 1.0 && sRate > 8000 {
      stateLock.lock()
      let wasPlaying = currentState == "playing"
      let curPosSec = Double(dspBridge.playedFrames()) / max(1.0, renderFormat.sampleRate)
      stateLock.unlock()

      engine.stop()
      setupAudioEngineGraph()
      if wasPlaying {
        seek(toSeconds: curPosSec)
        ensureEngineRunning()
      }
    }

    delegate?.playerDidChangeRoute(routeType: rType, deviceName: dName, sampleRate: sRate)
  }

  @objc private func handleInterruption(_ notification: Notification) {
    guard let info = notification.userInfo,
          let typeRaw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: typeRaw) else {
      return
    }
    if type == .began {
      pause()
    } else if type == .ended,
              let optsRaw = info[AVAudioSessionInterruptionOptionKey] as? UInt {
      let opts = AVAudioSession.InterruptionOptions(rawValue: optsRaw)
      if opts.contains(.shouldResume) {
        resume()
      }
    }
  }
}
