import ExpoModulesCore
import Foundation

struct LoadAndPlayRecord: Record {
  @Field var url: String = ""
  @Field var headers: [String: String]? = nil
  @Field var cacheKey: String? = nil
  @Field var title: String = "Unknown Track"
  @Field var artist: String = "Unknown Artist"
  @Field var album: String? = nil
  @Field var artworkUrl: String? = nil
  @Field var durationMs: Double? = nil
  @Field var startMs: Double? = nil
}

public final class ViperAudioModule: Module, AudioStreamPlayerDelegate, @unchecked Sendable {
  private lazy var player: AudioStreamPlayer = {
    let p = AudioStreamPlayer()
    p.delegate = self
    return p
  }()

  public func definition() -> ModuleDefinition {
    Name("ViperAudio")

    Events(
      "onPlaybackState",
      "onProgress",
      "onTrackEnded",
      "onRouteChanged",
      "onRemoteCommand",
      "onError"
    )

    Function("getEngineBackendName") { () -> String in
      return self.player.getEngineBackendName()
    }

    AsyncFunction("loadAndPlay") { (options: LoadAndPlayRecord) in
      self.player.loadAndPlay(
        urlString: options.url,
        headers: options.headers ?? [:],
        cacheKey: options.cacheKey,
        title: options.title,
        artist: options.artist,
        album: options.album ?? "",
        artworkUrl: options.artworkUrl,
        durationHintSeconds: (options.durationMs ?? 0) / 1000.0,
        startSeconds: (options.startMs ?? 0) / 1000.0
      )
    }

    Function("pause") {
      self.player.pause()
    }

    Function("resume") {
      self.player.resume()
    }

    Function("stop") {
      self.player.stop()
    }

    Function("seekToMs") { (positionMs: Double) in
      self.player.seek(toSeconds: positionMs / 1000.0)
    }

    Function("setDspConfig") { (configJson: String) -> Bool in
      return self.player.applyDspConfigJson(configJson)
    }

    AsyncFunction("loadIrsFile") { (filePath: String) -> Bool in
      return self.player.loadIrsFile(path: filePath)
    }

    Function("unloadIrs") {
      self.player.unloadIrs()
    }

    Function("getSpectrumBins") { () -> [Double] in
      return self.player.getSpectrumBins().map { $0.doubleValue }
    }

    Function("getCurrentRoute") { () -> [String: Any] in
      return self.player.getCurrentRoute()
    }

    Function("getCacheSizeBytes") { () -> Double in
      return Double(self.player.getCacheSizeBytes())
    }

    Function("clearCache") {
      self.player.clearCache()
    }
  }

  // MARK: - AudioStreamPlayerDelegate

  public func playerDidUpdateState(_ state: String) {
    sendEvent("onPlaybackState", ["state": state])
  }

  public func playerDidUpdateProgress(positionMs: Double, durationMs: Double, bufferedRatio: Double) {
    sendEvent("onProgress", [
      "positionMs": positionMs,
      "durationMs": durationMs,
      "bufferedRatio": bufferedRatio,
    ])
  }

  public func playerDidFinishTrack() {
    sendEvent("onTrackEnded", [:])
  }

  public func playerDidChangeRoute(routeType: String, deviceName: String, sampleRate: Double) {
    sendEvent("onRouteChanged", [
      "routeType": routeType,
      "deviceName": deviceName,
      "sampleRate": sampleRate,
    ])
  }

  public func playerDidReceiveRemoteCommand(_ command: String) {
    sendEvent("onRemoteCommand", ["command": command])
  }

  public func playerDidFail(code: String, message: String) {
    sendEvent("onError", ["code": code, "message": message])
  }
}
