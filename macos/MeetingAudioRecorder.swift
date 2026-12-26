import Cocoa
import AVFoundation
import CoreAudio
import AudioToolbox
import Carbon

// MARK: - Types

enum MacRecordingMode: String {
    case meeting = "meeting"
    case voiceNote = "voice_note"

    var label: String {
        switch self {
        case .meeting: return "Meeting"
        case .voiceNote: return "Voice Note"
        }
    }
}

enum MacRecordingPhase: String {
    case idle = "idle"
    case recording = "recording"
    case paused = "paused"
    case finalizing = "finalizing"
}

struct AudioInputDeviceInfo: Equatable {
    let id: AudioDeviceID
    let uid: String
    let name: String
}

struct FinishedMacRecording {
    let filePath: String
    let sidecarPath: String
    let mode: MacRecordingMode
    let title: String
    let customTitle: Bool
    let recordedAt: String
    let durationSec: Int
    let capturedSystemAudio: Bool
    let appContext: String
}

struct MacRecorderSnapshot {
    let phase: MacRecordingPhase
    let mode: MacRecordingMode
    let title: String
    let startedAtIso: String
    let elapsedSec: Int
    let micName: String
    let micLevel: Float
    let systemLevel: Float
    let micActive: Bool
    let systemAudioActive: Bool
    let systemAudioAvailable: Bool
    let micPermission: String
    let activeApp: String
}

struct RecentMacRecordingItem: Decodable {
    let id: String
    let source: String
    let title: String
    let status: String
    let duration_sec: Int
    let recorded_at: String
}

// MARK: - Lock-Protected Float32 Ring Buffer

private final class AudioRingBuffer {
    private var lock = os_unfair_lock_s()
    private var storage: [Float]
    private let capacity: Int
    private var readIndex: Int = 0
    private var writeIndex: Int = 0
    private var count: Int = 0

    init(capacity: Int) {
        self.capacity = max(4096, capacity)
        self.storage = [Float](repeating: 0, count: self.capacity)
    }

    func clear() {
        os_unfair_lock_lock(&lock)
        readIndex = 0
        writeIndex = 0
        count = 0
        os_unfair_lock_unlock(&lock)
    }

    func write(_ samples: UnsafePointer<Float>, sampleCount: Int) {
        guard sampleCount > 0 else { return }
        os_unfair_lock_lock(&lock)
        defer { os_unfair_lock_unlock(&lock) }

        if sampleCount >= capacity {
            let offset = sampleCount - capacity
            for i in 0..<capacity {
                storage[i] = samples[offset + i]
            }
            readIndex = 0
            writeIndex = 0
            count = capacity
            return
        }

        let freeSpace = capacity - count
        if sampleCount > freeSpace {
            let drop = sampleCount - freeSpace
            readIndex = (readIndex + drop) % capacity
            count -= drop
        }

        let firstChunk = min(sampleCount, capacity - writeIndex)
        for i in 0..<firstChunk {
            storage[writeIndex + i] = samples[i]
        }
        let remaining = sampleCount - firstChunk
        if remaining > 0 {
            for i in 0..<remaining {
                storage[i] = samples[firstChunk + i]
            }
        }
        writeIndex = (writeIndex + sampleCount) % capacity
        count += sampleCount
    }

    func read(into dest: UnsafeMutablePointer<Float>, sampleCount: Int, maxDriftSamples: Int) -> Int {
        os_unfair_lock_lock(&lock)
        defer { os_unfair_lock_unlock(&lock) }

        // Trim oldest backlog if clock drift caused excess buffering
        if count > maxDriftSamples {
            let excess = count - sampleCount
            if excess > 0 {
                let drop = min(excess, count - sampleCount)
                readIndex = (readIndex + drop) % capacity
                count -= drop
            }
        }

        let toRead = min(sampleCount, count)
        if toRead > 0 {
            let firstChunk = min(toRead, capacity - readIndex)
            for i in 0..<firstChunk {
                dest[i] = storage[readIndex + i]
            }
            let remaining = toRead - firstChunk
            if remaining > 0 {
                for i in 0..<remaining {
                    dest[firstChunk + i] = storage[i]
                }
            }
            readIndex = (readIndex + toRead) % capacity
            count -= toRead
        }
        if toRead < sampleCount {
            for i in toRead..<sampleCount {
                dest[i] = 0
            }
        }
        return toRead
    }
}

// MARK: - Core Audio Helpers

enum AudioDeviceCatalog {
    static func listInputDevices() -> [AudioInputDeviceInfo] {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size) == noErr,
              size > 0 else { return [] }

        let count = Int(size) / MemoryLayout<AudioDeviceID>.size
        var ids = [AudioDeviceID](repeating: 0, count: count)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &ids) == noErr else {
            return []
        }

        var result: [AudioInputDeviceInfo] = []
        for id in ids {
            guard hasInputChannels(deviceID: id) else { continue }
            guard let uid = deviceUID(for: id), !uid.isEmpty else { continue }
            // Skip our own private aggregate tap devices
            if uid.contains("com.youros.console") { continue }
            let name = deviceName(for: id) ?? "Audio Input"
            result.append(AudioInputDeviceInfo(id: id, uid: uid, name: name))
        }
        return result.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    static func defaultInputDeviceID() -> AudioDeviceID? {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultInputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var id = AudioDeviceID(kAudioObjectUnknown)
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &id) == noErr,
              id != kAudioObjectUnknown else { return nil }
        return id
    }

    static func defaultOutputDeviceID() -> AudioDeviceID? {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var id = AudioDeviceID(kAudioObjectUnknown)
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &id) == noErr,
              id != kAudioObjectUnknown else { return nil }
        return id
    }

    static func defaultOutputDeviceUID() -> String? {
        guard let id = defaultOutputDeviceID() else { return nil }
        return deviceUID(for: id)
    }

    static func deviceID(forUID uid: String) -> AudioDeviceID? {
        return listInputDevices().first(where: { $0.uid == uid })?.id
    }

    static func deviceName(for deviceID: AudioDeviceID) -> String? {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioObjectPropertyName,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var cfStr: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let status = AudioObjectGetPropertyData(deviceID, &addr, 0, nil, &size, &cfStr)
        guard status == noErr, let str = cfStr?.takeRetainedValue() else { return nil }
        return str as String
    }

    static func deviceUID(for deviceID: AudioDeviceID) -> String? {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceUID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var cfStr: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let status = AudioObjectGetPropertyData(deviceID, &addr, 0, nil, &size, &cfStr)
        guard status == noErr, let str = cfStr?.takeRetainedValue() else { return nil }
        return str as String
    }

    static func currentProcessAudioObjectID() -> AudioObjectID? {
        var pid = ProcessInfo.processInfo.processIdentifier
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyTranslatePIDToProcessObject,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var objID = AudioObjectID(kAudioObjectUnknown)
        var size = UInt32(MemoryLayout<AudioObjectID>.size)
        let status = AudioObjectGetPropertyData(
            AudioObjectID(kAudioObjectSystemObject),
            &addr,
            UInt32(MemoryLayout<pid_t>.size),
            &pid,
            &size,
            &objID
        )
        guard status == noErr, objID != kAudioObjectUnknown else { return nil }
        return objID
    }

    private static func hasInputChannels(deviceID: AudioDeviceID) -> Bool {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreamConfiguration,
            mScope: kAudioDevicePropertyScopeInput,
            mElement: kAudioObjectPropertyElementMain
        )
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(deviceID, &addr, 0, nil, &size) == noErr,
              size > 0 else { return false }
        let rawPtr = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { rawPtr.deallocate() }
        let listPtr = rawPtr.assumingMemoryBound(to: AudioBufferList.self)
        guard AudioObjectGetPropertyData(deviceID, &addr, 0, nil, &size, listPtr) == noErr else { return false }
        let buffers = UnsafeMutableAudioBufferListPointer(listPtr)
        return buffers.reduce(0) { $0 + Int($1.mNumberChannels) } > 0
    }
}

// MARK: - Core Audio Process Tap System Output Capture (macOS 14.2+)

@available(macOS 14.2, *)
private final class SystemAudioTapCapture {
    private let queue = DispatchQueue(label: "com.youros.console.system-audio-tap", qos: .userInitiated)
    private var tapID: AudioObjectID = kAudioObjectUnknown
    private var aggregateDeviceID: AudioObjectID = kAudioObjectUnknown
    private var ioProcID: AudioDeviceIOProcID?
    private var streamFormat: AVAudioFormat?
    private var converter: AVAudioConverter?
    private let targetFormat: AVAudioFormat
    private let onSamples: (UnsafePointer<Float>, Int, Float) -> Void
    private var isRunning = false
    private var outputListenerInstalled = false
    private var restartWork: DispatchWorkItem?

    init(targetFormat: AVAudioFormat, onSamples: @escaping (UnsafePointer<Float>, Int, Float) -> Void) {
        self.targetFormat = targetFormat
        self.onSamples = onSamples
    }

    func start(completion: @escaping (Result<Void, Error>) -> Void) {
        queue.async { [weak self] in
            guard let self else { return }
            do {
                try self.startTapInternal()
                self.installDefaultOutputListener()
                self.isRunning = true
                completion(.success(()))
            } catch {
                self.teardownTapInternal()
                completion(.failure(error))
            }
        }
    }

    func stop() {
        queue.sync {
            self.restartWork?.cancel()
            self.restartWork = nil
            self.isRunning = false
            self.removeDefaultOutputListener()
            self.teardownTapInternal()
        }
    }

    private func startTapInternal() throws {
        teardownTapInternal()

        let excludedProcesses: [AudioObjectID] = AudioDeviceCatalog.currentProcessAudioObjectID().map { [$0] } ?? []
        let tapDesc = CATapDescription(stereoGlobalTapButExcludeProcesses: excludedProcesses)
        let tapUUID = UUID()
        tapDesc.uuid = tapUUID
        tapDesc.name = "YourOS Meeting Audio Capture"
        tapDesc.isPrivate = true
        tapDesc.muteBehavior = .unmuted

        var createdTapID = AudioObjectID(kAudioObjectUnknown)
        let tapStatus = AudioHardwareCreateProcessTap(tapDesc, &createdTapID)
        guard tapStatus == noErr, createdTapID != kAudioObjectUnknown else {
            throw NSError(
                domain: "YourOSRecorder",
                code: Int(tapStatus),
                userInfo: [NSLocalizedDescriptionKey: "System audio capture failed (OSStatus \(tapStatus)). Grant 'System Audio Recording Only' in System Settings -> Privacy & Security."]
            )
        }
        tapID = createdTapID

        var asbd = AudioStreamBasicDescription()
        var formatAddr = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyFormat,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var formatSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        let fmtStatus = AudioObjectGetPropertyData(tapID, &formatAddr, 0, nil, &formatSize, &asbd)
        guard fmtStatus == noErr, let avFmt = AVAudioFormat(streamDescription: &asbd) else {
            throw NSError(
                domain: "YourOSRecorder",
                code: Int(fmtStatus),
                userInfo: [NSLocalizedDescriptionKey: "Could not read system audio tap format (OSStatus \(fmtStatus))."]
            )
        }
        streamFormat = avFmt
        converter = AVAudioConverter(from: avFmt, to: targetFormat)

        let tapEntry: [String: Any] = [
            kAudioSubTapUIDKey: tapUUID.uuidString,
            kAudioSubTapDriftCompensationKey: true,
        ]
        var aggDesc: [String: Any] = [
            kAudioAggregateDeviceNameKey: "YourOS System Audio Tap",
            kAudioAggregateDeviceUIDKey: "com.youros.console.menubar.tap.\(tapUUID.uuidString)",
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapListKey: [tapEntry],
        ]
        if let defaultOutUID = AudioDeviceCatalog.defaultOutputDeviceUID(), !defaultOutUID.isEmpty {
            aggDesc[kAudioAggregateDeviceMainSubDeviceKey] = defaultOutUID
            aggDesc[kAudioAggregateDeviceTapAutoStartKey] = false
        } else {
            aggDesc[kAudioAggregateDeviceTapAutoStartKey] = true
        }

        var createdAggID = AudioObjectID(kAudioObjectUnknown)
        var aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &createdAggID)
        if aggStatus != noErr || createdAggID == kAudioObjectUnknown {
            // Fallback to tap-only auto-start aggregate if output clock binding fails
            aggDesc.removeValue(forKey: kAudioAggregateDeviceMainSubDeviceKey)
            aggDesc[kAudioAggregateDeviceTapAutoStartKey] = true
            aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &createdAggID)
        }
        guard aggStatus == noErr, createdAggID != kAudioObjectUnknown else {
            throw NSError(
                domain: "YourOSRecorder",
                code: Int(aggStatus),
                userInfo: [NSLocalizedDescriptionKey: "Could not create system audio aggregate device (OSStatus \(aggStatus))."]
            )
        }
        aggregateDeviceID = createdAggID

        var createdProc: AudioDeviceIOProcID?
        let procStatus = AudioDeviceCreateIOProcIDWithBlock(&createdProc, aggregateDeviceID, queue) { [weak self] _, inInputData, _, _, _ in
            guard let self else { return }
            self.handleInputBufferList(inInputData)
        }
        guard procStatus == noErr, let proc = createdProc else {
            throw NSError(
                domain: "YourOSRecorder",
                code: Int(procStatus),
                userInfo: [NSLocalizedDescriptionKey: "System audio permission denied or IOProc failed (OSStatus \(procStatus))."]
            )
        }
        ioProcID = proc

        let startStatus = AudioDeviceStart(aggregateDeviceID, proc)
        guard startStatus == noErr else {
            throw NSError(
                domain: "YourOSRecorder",
                code: Int(startStatus),
                userInfo: [NSLocalizedDescriptionKey: "Could not start system audio tap (OSStatus \(startStatus))."]
            )
        }
    }

    private func teardownTapInternal() {
        if let proc = ioProcID, aggregateDeviceID != kAudioObjectUnknown {
            AudioDeviceStop(aggregateDeviceID, proc)
            AudioDeviceDestroyIOProcID(aggregateDeviceID, proc)
        }
        ioProcID = nil
        if aggregateDeviceID != kAudioObjectUnknown {
            AudioHardwareDestroyAggregateDevice(aggregateDeviceID)
            aggregateDeviceID = kAudioObjectUnknown
        }
        if tapID != kAudioObjectUnknown {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = kAudioObjectUnknown
        }
        converter = nil
        streamFormat = nil
    }

    private func handleInputBufferList(_ inputList: UnsafePointer<AudioBufferList>) {
        guard let srcFmt = streamFormat else { return }
        let bufListPtr = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inputList))
        guard bufListPtr.contains(where: { $0.mDataByteSize > 0 && $0.mData != nil }) else { return }

        guard let inBuf = AVAudioPCMBuffer(pcmFormat: srcFmt, bufferListNoCopy: inputList, deallocator: nil),
              inBuf.frameLength > 0 else { return }

        if srcFmt.sampleRate == targetFormat.sampleRate && srcFmt.channelCount == 1 && !srcFmt.isInterleaved,
           let ch = inBuf.floatChannelData?[0] {
            let count = Int(inBuf.frameLength)
            let rms = Self.computeRMS(ch, count: count)
            onSamples(ch, count, rms)
            return
        }

        guard let conv = converter else { return }
        let ratio = targetFormat.sampleRate / max(1.0, srcFmt.sampleRate)
        let outCap = AVAudioFrameCount(ceil(Double(inBuf.frameLength) * ratio)) + 32
        guard let outBuf = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: outCap) else { return }

        var supplied = false
        var convErr: NSError?
        let status = conv.convert(to: outBuf, error: &convErr) { _, outStatus in
            if supplied {
                outStatus.pointee = .noDataNow
                return nil
            }
            supplied = true
            outStatus.pointee = .haveData
            return inBuf
        }
        guard (status == .haveData || status == .inputRanDry),
              outBuf.frameLength > 0,
              let ch = outBuf.floatChannelData?[0] else { return }

        let count = Int(outBuf.frameLength)
        let rms = Self.computeRMS(ch, count: count)
        onSamples(ch, count, rms)
    }

    private static func computeRMS(_ samples: UnsafePointer<Float>, count: Int) -> Float {
        guard count > 0 else { return 0 }
        var sumSq: Float = 0
        for i in 0..<count {
            let s = samples[i]
            sumSq += s * s
        }
        return sqrtf(sumSq / Float(count))
    }

    private lazy var defaultOutputListenerBlock: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
        self?.scheduleOutputDeviceRestart()
    }

    private func installDefaultOutputListener() {
        guard !outputListenerInstalled else { return }
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        if AudioObjectAddPropertyListenerBlock(
            AudioObjectID(kAudioObjectSystemObject),
            &addr,
            queue,
            defaultOutputListenerBlock
        ) == noErr {
            outputListenerInstalled = true
        }
    }

    private func removeDefaultOutputListener() {
        guard outputListenerInstalled else { return }
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        AudioObjectRemovePropertyListenerBlock(
            AudioObjectID(kAudioObjectSystemObject),
            &addr,
            queue,
            defaultOutputListenerBlock
        )
        outputListenerInstalled = false
    }

    private func scheduleOutputDeviceRestart() {
        guard isRunning else { return }
        restartWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.isRunning else { return }
            try? self.startTapInternal()
        }
        restartWork = work
        queue.asyncAfter(deadline: .now() + 0.35, execute: work)
    }
}

// MARK: - Main Meeting & Voice Note Recorder

final class MeetingAudioRecorder {
    static let targetSampleRate: Double = 24_000.0
    private static let tickIntervalMs: Int = 20
    private static let framesPerTick: Int = 480 // 20 ms at 24 kHz

    private let pendingDir: String
    private let writerQueue = DispatchQueue(label: "com.youros.console.recorder-writer", qos: .userInitiated)
    private let targetFormat: AVAudioFormat

    private let micRing = AudioRingBuffer(capacity: 48_000)
    private let sysRing = AudioRingBuffer(capacity: 48_000)

    private var audioEngine: AVAudioEngine?
    private var micConverter: AVAudioConverter?
    private var micSourceFormat: AVAudioFormat?
    private var engineConfigObserver: NSObjectProtocol?

    private var systemTap: AnyObject?
    private var audioFile: AVAudioFile?
    private var mixTimer: DispatchSourceTimer?

    private var currentFilePath: String = ""
    private var currentMode: MacRecordingMode = .meeting
    private var currentTitle: String = ""
    private var currentCustomTitle: Bool = false
    private var currentStartedAtIso: String = ""
    private var currentAppContext: String = ""

    private var totalWrittenFrames: Int64 = 0
    private var phase: MacRecordingPhase = .idle
    private var systemAudioCaptured: Bool = false
    private var micLevelSmoothed: Float = 0
    private var sysLevelSmoothed: Float = 0
    private var micLastSignalAt: TimeInterval = 0
    private var sysLastSignalAt: TimeInterval = 0

    var selectedMicUID: String? {
        didSet {
            if let uid = selectedMicUID, !uid.isEmpty {
                UserDefaults.standard.set(uid, forKey: "YourOSSelectedMicUID")
            } else {
                UserDefaults.standard.removeObject(forKey: "YourOSSelectedMicUID")
            }
        }
    }

    var onStateChanged: ((MacRecorderSnapshot) -> Void)?

    init(projectDir: String) {
        self.pendingDir = projectDir + "/data/vault/mac_recordings/pending"
        self.targetFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Self.targetSampleRate, channels: 1, interleaved: false)!
        self.selectedMicUID = UserDefaults.standard.string(forKey: "YourOSSelectedMicUID")
        try? FileManager.default.createDirectory(atPath: pendingDir, withIntermediateDirectories: true)
    }

    var isRecordingOrPaused: Bool {
        return phase == .recording || phase == .paused
    }

    var currentPhase: MacRecordingPhase { phase }
    var activeMode: MacRecordingMode { currentMode }

    func micPermissionStatusString() -> String {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return "authorized"
        case .notDetermined: return "not_determined"
        case .denied: return "denied"
        case .restricted: return "restricted"
        @unknown default: return "unknown"
        }
    }

    func activeMicDisplayName() -> String {
        if let uid = selectedMicUID, !uid.isEmpty,
           let found = AudioDeviceCatalog.listInputDevices().first(where: { $0.uid == uid }) {
            return found.name
        }
        if let defId = AudioDeviceCatalog.defaultInputDeviceID(),
           let name = AudioDeviceCatalog.deviceName(for: defId) {
            return "\(name) (Default)"
        }
        return "System Default"
    }

    func snapshot() -> MacRecorderSnapshot {
        let now = Date().timeIntervalSince1970
        let elapsed = Int(Double(totalWrittenFrames) / Self.targetSampleRate)
        let micActive = phase == .recording && (now - micLastSignalAt) < 4.0
        let sysActive = phase == .recording && systemAudioCaptured && (now - sysLastSignalAt) < 6.0
        let sysAvailable: Bool
        if #available(macOS 14.2, *) {
            sysAvailable = true
        } else {
            sysAvailable = false
        }
        return MacRecorderSnapshot(
            phase: phase,
            mode: currentMode,
            title: currentTitle,
            startedAtIso: currentStartedAtIso,
            elapsedSec: elapsed,
            micName: activeMicDisplayName(),
            micLevel: phase == .recording ? micLevelSmoothed : 0,
            systemLevel: (phase == .recording && currentMode == .meeting) ? sysLevelSmoothed : 0,
            micActive: micActive,
            systemAudioActive: sysActive,
            systemAudioAvailable: sysAvailable,
            micPermission: micPermissionStatusString(),
            activeApp: currentAppContext
        )
    }

    func start(mode: MacRecordingMode, customTitle: String? = nil, completion: @escaping (Result<MacRecorderSnapshot, Error>) -> Void) {
        if phase != .idle {
            completion(.failure(NSError(domain: "YourOSRecorder", code: 1, userInfo: [NSLocalizedDescriptionKey: "A recording is already active."])))
            return
        }

        let authStatus = AVCaptureDevice.authorizationStatus(for: .audio)
        if authStatus == .denied || authStatus == .restricted {
            completion(.failure(NSError(
                domain: "YourOSRecorder",
                code: 403,
                userInfo: [NSLocalizedDescriptionKey: "Microphone access is denied. Enable YourOS in System Settings -> Privacy & Security -> Microphone."]
            )))
            return
        }
        if authStatus == .notDetermined {
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
                DispatchQueue.main.async {
                    guard let self else { return }
                    if !granted {
                        completion(.failure(NSError(
                            domain: "YourOSRecorder",
                            code: 403,
                            userInfo: [NSLocalizedDescriptionKey: "Microphone permission was declined. Enable YourOS in System Settings -> Privacy & Security -> Microphone."]
                        )))
                    } else {
                        self.beginCapture(mode: mode, customTitle: customTitle, completion: completion)
                    }
                }
            }
            return
        }

        beginCapture(mode: mode, customTitle: customTitle, completion: completion)
    }

    private func beginCapture(mode: MacRecordingMode, customTitle: String?, completion: @escaping (Result<MacRecorderSnapshot, Error>) -> Void) {
        try? FileManager.default.createDirectory(atPath: pendingDir, withIntermediateDirectories: true)

        let now = Date()
        let isoFmt = ISO8601DateFormatter()
        isoFmt.formatOptions = [.withInternetDateTime]
        let startedIso = isoFmt.string(from: now)

        let slugFmt = DateFormatter()
        slugFmt.dateFormat = "yyyyMMdd-HHmmss"
        let prefix = mode == .voiceNote ? "voice-note" : "meeting"
        let fileName = "\(prefix)-\(slugFmt.string(from: now))-\(UUID().uuidString.prefix(6).lowercased()).wav"
        let filePath = (pendingDir as NSString).appendingPathComponent(fileName)

        let detectedApp = Self.detectMeetingAppContext()
        let trimmedCustom = (customTitle ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let displayFmt = DateFormatter()
        displayFmt.dateFormat = "MMM d, HH:mm"
        let defaultTitle: String
        if mode == .meeting && !detectedApp.isEmpty {
            defaultTitle = "\(detectedApp) Meeting · \(displayFmt.string(from: now))"
        } else {
            defaultTitle = "\(mode.label) · \(displayFmt.string(from: now))"
        }

        let wavSettings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: Self.targetSampleRate,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ]

        let createdFile: AVAudioFile
        do {
            createdFile = try AVAudioFile(
                forWriting: URL(fileURLWithPath: filePath),
                settings: wavSettings,
                commonFormat: .pcmFormatFloat32,
                interleaved: false
            )
        } catch {
            completion(.failure(error))
            return
        }

        writerQueue.sync {
            self.micRing.clear()
            self.sysRing.clear()
            self.audioFile = createdFile
            self.currentFilePath = filePath
            self.currentMode = mode
            self.currentTitle = trimmedCustom.isEmpty ? defaultTitle : trimmedCustom
            self.currentCustomTitle = !trimmedCustom.isEmpty
            self.currentStartedAtIso = startedIso
            self.currentAppContext = detectedApp
            self.totalWrittenFrames = 0
            self.micLevelSmoothed = 0
            self.sysLevelSmoothed = 0
            self.micLastSignalAt = 0
            self.sysLastSignalAt = 0
            self.systemAudioCaptured = false
            self.phase = .recording
        }

        do {
            try startMicrophoneEngine()
        } catch {
            teardownAll(deleteFile: true)
            completion(.failure(error))
            return
        }

        startMixTimer()

        if mode == .meeting {
            if #available(macOS 14.2, *) {
                let tap = SystemAudioTapCapture(targetFormat: targetFormat) { [weak self] samples, count, rms in
                    guard let self, self.phase == .recording else { return }
                    self.sysRing.write(samples, sampleCount: count)
                    self.sysLevelSmoothed = self.sysLevelSmoothed * 0.7 + min(1.0, rms * 6.0) * 0.3
                    if rms > 0.0005 {
                        self.sysLastSignalAt = Date().timeIntervalSince1970
                    }
                }
                self.systemTap = tap
                tap.start { [weak self] result in
                    guard let self else { return }
                    DispatchQueue.main.async {
                        switch result {
                        case .success:
                            self.systemAudioCaptured = true
                            let snap = self.snapshot()
                            self.onStateChanged?(snap)
                            completion(.success(snap))
                        case .failure(let err):
                            // Keep microphone recording running, or surface clear error if tap failed
                            self.systemAudioCaptured = false
                            self.systemTap = nil
                            let snap = self.snapshot()
                            self.onStateChanged?(snap)
                            // Still return success with warning? Better: return failure only if user needs to grant permission
                            // Wait: if we stop cleanly on permission failure, user knows immediately to click Allow!
                            self.teardownAll(deleteFile: true)
                            completion(.failure(err))
                        }
                    }
                }
                return
            }
        }

        let snap = snapshot()
        DispatchQueue.main.async {
            self.onStateChanged?(snap)
            completion(.success(snap))
        }
    }

    func togglePause() {
        writerQueue.sync {
            if phase == .recording {
                phase = .paused
                micRing.clear()
                sysRing.clear()
                micLevelSmoothed = 0
                sysLevelSmoothed = 0
            } else if phase == .paused {
                micRing.clear()
                sysRing.clear()
                phase = .recording
            }
        }
        let snap = snapshot()
        DispatchQueue.main.async { self.onStateChanged?(snap) }
    }

    func setPaused(_ paused: Bool) {
        if paused && phase == .recording { togglePause() }
        else if !paused && phase == .paused { togglePause() }
    }

    func stopAndFinalize(customTitleOverride: String? = nil) -> FinishedMacRecording? {
        guard phase == .recording || phase == .paused else { return nil }
        phase = .finalizing

        let mode = currentMode
        let filePath = currentFilePath
        let startedIso = currentStartedAtIso
        let appContext = currentAppContext
        let capturedSys = systemAudioCaptured
        let overrideTrimmed = (customTitleOverride ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let finalTitle = overrideTrimmed.isEmpty ? currentTitle : overrideTrimmed
        let isCustomTitle = !overrideTrimmed.isEmpty || currentCustomTitle
        let durationSec = max(1, Int(round(Double(totalWrittenFrames) / Self.targetSampleRate)))

        teardownAll(deleteFile: false)

        // Ensure file exists and has meaningful audio
        guard !filePath.isEmpty,
              let attrs = try? FileManager.default.attributesOfItem(atPath: filePath),
              let fSize = attrs[.size] as? NSNumber,
              fSize.intValue > 2048 else {
            try? FileManager.default.removeItem(atPath: filePath)
            let snap = snapshot()
            DispatchQueue.main.async { self.onStateChanged?(snap) }
            return nil
        }

        let sidecarPath = (filePath as NSString).deletingPathExtension + ".json"
        let sidecarPayload: [String: Any] = [
            "mode": mode.rawValue,
            "title": finalTitle,
            "custom_title": isCustomTitle,
            "recorded_at": startedIso,
            "duration_sec": durationSec,
            "captured_system_audio": capturedSys,
            "app_context": appContext,
        ]
        if let jsonData = try? JSONSerialization.data(withJSONObject: sidecarPayload, options: [.prettyPrinted]) {
            try? jsonData.write(to: URL(fileURLWithPath: sidecarPath))
        }

        let snap = snapshot()
        DispatchQueue.main.async { self.onStateChanged?(snap) }

        return FinishedMacRecording(
            filePath: filePath,
            sidecarPath: sidecarPath,
            mode: mode,
            title: finalTitle,
            customTitle: isCustomTitle,
            recordedAt: startedIso,
            durationSec: durationSec,
            capturedSystemAudio: capturedSys,
            appContext: appContext
        )
    }

    func discard() {
        guard phase != .idle else { return }
        teardownAll(deleteFile: true)
        let snap = snapshot()
        DispatchQueue.main.async { self.onStateChanged?(snap) }
    }

    // MARK: - Microphone Engine

    private func startMicrophoneEngine() throws {
        stopMicrophoneEngine()

        let engine = AVAudioEngine()
        let inputNode = engine.inputNode

        if let uid = selectedMicUID, !uid.isEmpty,
           var devID = AudioDeviceCatalog.deviceID(forUID: uid),
           let audioUnit = inputNode.audioUnit {
            AudioUnitSetProperty(
                audioUnit,
                kAudioOutputUnitProperty_CurrentDevice,
                kAudioUnitScope_Global,
                0,
                &devID,
                UInt32(MemoryLayout<AudioDeviceID>.size)
            )
        }

        let hwFormat = inputNode.outputFormat(forBus: 0)
        guard hwFormat.sampleRate > 0 && hwFormat.channelCount > 0 else {
            throw NSError(
                domain: "YourOSRecorder",
                code: 500,
                userInfo: [NSLocalizedDescriptionKey: "No active microphone input format detected."]
            )
        }

        micSourceFormat = hwFormat
        micConverter = AVAudioConverter(from: hwFormat, to: targetFormat)

        inputNode.installTap(onBus: 0, bufferSize: 1024, format: hwFormat) { [weak self] buffer, _ in
            guard let self, self.phase == .recording else { return }
            self.handleMicBuffer(buffer)
        }

        engine.prepare()
        try engine.start()
        audioEngine = engine

        engineConfigObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: engine,
            queue: nil
        ) { [weak self] _ in
            guard let self, self.phase == .recording || self.phase == .paused else { return }
            DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 0.25) { [weak self] in
                guard let self, self.phase == .recording || self.phase == .paused else { return }
                try? self.startMicrophoneEngine()
            }
        }
    }

    private func stopMicrophoneEngine() {
        if let obs = engineConfigObserver {
            NotificationCenter.default.removeObserver(obs)
            engineConfigObserver = nil
        }
        if let eng = audioEngine {
            eng.inputNode.removeTap(onBus: 0)
            eng.stop()
            audioEngine = nil
        }
        micConverter = nil
        micSourceFormat = nil
    }

    private func handleMicBuffer(_ buffer: AVAudioPCMBuffer) {
        guard buffer.frameLength > 0 else { return }
        let srcFmt = buffer.format

        if srcFmt.sampleRate == targetFormat.sampleRate && srcFmt.channelCount == 1 && !srcFmt.isInterleaved,
           let ch = buffer.floatChannelData?[0] {
            let count = Int(buffer.frameLength)
            micRing.write(ch, sampleCount: count)
            updateMicMeter(ch, count: count)
            return
        }

        if micConverter == nil || micSourceFormat != srcFmt {
            micSourceFormat = srcFmt
            micConverter = AVAudioConverter(from: srcFmt, to: targetFormat)
        }
        guard let conv = micConverter else { return }

        let ratio = targetFormat.sampleRate / max(1.0, srcFmt.sampleRate)
        let outCap = AVAudioFrameCount(ceil(Double(buffer.frameLength) * ratio)) + 32
        guard let outBuf = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: outCap) else { return }

        var supplied = false
        var err: NSError?
        let status = conv.convert(to: outBuf, error: &err) { _, outStatus in
            if supplied {
                outStatus.pointee = .noDataNow
                return nil
            }
            supplied = true
            outStatus.pointee = .haveData
            return buffer
        }
        guard (status == .haveData || status == .inputRanDry),
              outBuf.frameLength > 0,
              let ch = outBuf.floatChannelData?[0] else { return }

        let count = Int(outBuf.frameLength)
        micRing.write(ch, sampleCount: count)
        updateMicMeter(ch, count: count)
    }

    private func updateMicMeter(_ samples: UnsafePointer<Float>, count: Int) {
        guard count > 0 else { return }
        var sumSq: Float = 0
        for i in 0..<count {
            let s = samples[i]
            sumSq += s * s
        }
        let rms = sqrtf(sumSq / Float(count))
        micLevelSmoothed = micLevelSmoothed * 0.7 + min(1.0, rms * 8.0) * 0.3
        if rms > 0.002 {
            micLastSignalAt = Date().timeIntervalSince1970
        }
    }

    // MARK: - Drift-Free Wall-Clock Mixer

    private func startMixTimer() {
        stopMixTimer()
        let timer = DispatchSource.makeTimerSource(queue: writerQueue)
        timer.schedule(
            deadline: .now() + .milliseconds(Self.tickIntervalMs),
            repeating: .milliseconds(Self.tickIntervalMs),
            leeway: .milliseconds(2)
        )
        let micScratch = UnsafeMutablePointer<Float>.allocate(capacity: Self.framesPerTick)
        let sysScratch = UnsafeMutablePointer<Float>.allocate(capacity: Self.framesPerTick)

        timer.setEventHandler { [weak self] in
            guard let self else { return }
            guard self.phase == .recording, let file = self.audioFile else { return }

            let frames = Self.framesPerTick
            let maxDrift = frames * 8 // 160 ms drift ceiling
            _ = self.micRing.read(into: micScratch, sampleCount: frames, maxDriftSamples: maxDrift)

            guard let outBuf = AVAudioPCMBuffer(pcmFormat: self.targetFormat, frameCapacity: AVAudioFrameCount(frames)),
                  let dst = outBuf.floatChannelData?[0] else { return }
            outBuf.frameLength = AVAudioFrameCount(frames)

            if self.currentMode == .meeting {
                _ = self.sysRing.read(into: sysScratch, sampleCount: frames, maxDriftSamples: maxDrift)
                for i in 0..<frames {
                    let mixed = micScratch[i] + sysScratch[i]
                    dst[i] = Self.softLimit(mixed)
                }
            } else {
                for i in 0..<frames {
                    dst[i] = Self.softLimit(micScratch[i])
                }
            }

            do {
                try file.write(from: outBuf)
                self.totalWrittenFrames += Int64(frames)
            } catch {
                // keep going on transient write issue
            }
        }

        timer.setCancelHandler {
            micScratch.deallocate()
            sysScratch.deallocate()
        }

        mixTimer = timer
        timer.resume()
    }

    private func stopMixTimer() {
        if let t = mixTimer {
            t.cancel()
            mixTimer = nil
        }
    }

    private static func softLimit(_ x: Float) -> Float {
        let absX = abs(x)
        if absX <= 0.72 { return x }
        return tanhf(x * 0.92) / 0.92
    }

    private func teardownAll(deleteFile: Bool) {
        stopMixTimer()
        stopMicrophoneEngine()

        if #available(macOS 14.2, *), let tap = systemTap as? SystemAudioTapCapture {
            tap.stop()
        }
        systemTap = nil

        let pathToDelete = currentFilePath
        writerQueue.sync {
            self.audioFile = nil
            self.micRing.clear()
            self.sysRing.clear()
            self.phase = .idle
            self.systemAudioCaptured = false
            self.micLevelSmoothed = 0
            self.sysLevelSmoothed = 0
            self.currentFilePath = ""
            self.currentTitle = ""
            self.currentCustomTitle = false
            self.currentStartedAtIso = ""
            self.currentAppContext = ""
            self.totalWrittenFrames = 0
        }

        if deleteFile && !pathToDelete.isEmpty {
            try? FileManager.default.removeItem(atPath: pathToDelete)
            let sidecar = (pathToDelete as NSString).deletingPathExtension + ".json"
            try? FileManager.default.removeItem(atPath: sidecar)
        }
    }

    private static func detectMeetingAppContext() -> String {
        let candidates: [(bundleSubstr: String, label: String)] = [
            ("us.zoom.xos", "Zoom"),
            ("com.microsoft.teams", "Teams"),
            ("com.apple.FaceTime", "FaceTime"),
            ("com.hnc.Discord", "Discord"),
            ("com.tinyspeck.slackmacgap", "Slack"),
            ("ru.keepcoder.Telegram", "Telegram"),
            ("net.whatsapp.WhatsApp", "WhatsApp"),
        ]
        if let front = NSWorkspace.shared.frontmostApplication, let bid = front.bundleIdentifier {
            for c in candidates where bid.localizedCaseInsensitiveContains(c.bundleSubstr) {
                return c.label
            }
        }
        let running = NSWorkspace.shared.runningApplications
        for c in candidates {
            if running.contains(where: { ($0.bundleIdentifier ?? "").localizedCaseInsensitiveContains(c.bundleSubstr) && $0.isActive }) {
                return c.label
            }
        }
        return ""
    }
}

// MARK: - Carbon Global Hotkeys (Zero Accessibility Permission Needed)

final class GlobalHotkeyManager {
    private var hotKeyRefs: [EventHotKeyRef?] = []
    private var eventHandlerRef: EventHandlerRef?
    private var onMeetingHotkey: (() -> Void)?
    private var onVoiceNoteHotkey: (() -> Void)?

    private static weak var sharedInstance: GlobalHotkeyManager?

    var isEnabled: Bool {
        get {
            if UserDefaults.standard.object(forKey: "YourOSHotkeysEnabled") == nil { return true }
            return UserDefaults.standard.bool(forKey: "YourOSHotkeysEnabled")
        }
        set {
            UserDefaults.standard.set(newValue, forKey: "YourOSHotkeysEnabled")
            if newValue { register() } else { unregister() }
        }
    }

    func start(onMeeting: @escaping () -> Void, onVoiceNote: @escaping () -> Void) {
        self.onMeetingHotkey = onMeeting
        self.onVoiceNoteHotkey = onVoiceNote
        Self.sharedInstance = self
        if isEnabled {
            register()
        }
    }

    func stop() {
        unregister()
        if let handler = eventHandlerRef {
            RemoveEventHandler(handler)
            eventHandlerRef = nil
        }
    }

    private func register() {
        unregister()
        if eventHandlerRef == nil {
            var eventSpec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            let callback: EventHandlerUPP = { _, event, _ -> OSStatus in
                var hkID = EventHotKeyID()
                let status = GetEventParameter(
                    event,
                    EventParamName(kEventParamDirectObject),
                    EventParamType(typeEventHotKeyID),
                    nil,
                    MemoryLayout<EventHotKeyID>.size,
                    nil,
                    &hkID
                )
                if status == noErr {
                    DispatchQueue.main.async {
                        if hkID.id == 1 {
                            GlobalHotkeyManager.sharedInstance?.onMeetingHotkey?()
                        } else if hkID.id == 2 {
                            GlobalHotkeyManager.sharedInstance?.onVoiceNoteHotkey?()
                        }
                    }
                }
                return noErr
            }
            InstallEventHandler(GetApplicationEventTarget(), callback, 1, &eventSpec, nil, &eventHandlerRef)
        }

        // Control + Option + R -> Toggle Meeting Recording (kVK_ANSI_R = 15)
        var ref1: EventHotKeyRef?
        let id1 = EventHotKeyID(signature: OSType(0x59524F53), id: 1) // 'YROS'
        RegisterEventHotKey(UInt32(kVK_ANSI_R), UInt32(controlKey | optionKey), id1, GetApplicationEventTarget(), 0, &ref1)

        // Control + Option + V -> Toggle Voice Note Recording (kVK_ANSI_V = 9)
        var ref2: EventHotKeyRef?
        let id2 = EventHotKeyID(signature: OSType(0x59524F53), id: 2) // 'YROS'
        RegisterEventHotKey(UInt32(kVK_ANSI_V), UInt32(controlKey | optionKey), id2, GetApplicationEventTarget(), 0, &ref2)

        hotKeyRefs = [ref1, ref2]
    }

    private func unregister() {
        for ref in hotKeyRefs {
            if let ref { UnregisterEventHotKey(ref) }
        }
        hotKeyRefs.removeAll()
    }
}

// MARK: - Loopback YourOS Bridge (SSE Commands + State Heartbeat + Ingest)

final class MacRecorderBridge: NSObject, URLSessionDataDelegate {
    private let baseURL = "http://127.0.0.1:4310"
    private let queue = DispatchQueue(label: "com.youros.console.recorder-bridge", qos: .utility)
    private var sseSession: URLSession?
    private var sseTask: URLSessionDataTask?
    private var sseBuffer = ""
    private var isStopped = false
    private var reconnectDelay: TimeInterval = 2.0

    var onRemoteCommand: ((String, String?) -> Void)?

    func start() {
        isStopped = false
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = TimeInterval(Int.max)
        config.timeoutIntervalForResource = TimeInterval(Int.max)
        sseSession = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        connectCommandStream()
    }

    func stop() {
        isStopped = true
        sseTask?.cancel()
        sseTask = nil
        sseSession?.invalidateAndCancel()
        sseSession = nil
    }

    private func connectCommandStream() {
        guard !isStopped, let url = URL(string: baseURL + "/api/internal/mac-recording/commands") else { return }
        sseTask?.cancel()
        sseBuffer = ""
        var req = URLRequest(url: url)
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        let task = sseSession?.dataTask(with: req)
        sseTask = task
        task?.resume()
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let chunk = String(data: data, encoding: .utf8) else { return }
        queue.async { [weak self] in
            guard let self else { return }
            self.reconnectDelay = 2.0
            self.sseBuffer.append(chunk)
            while let range = self.sseBuffer.range(of: "\n\n") {
                let block = String(self.sseBuffer[..<range.lowerBound])
                self.sseBuffer.removeSubrange(..<range.upperBound)
                self.parseSseBlock(block)
            }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard !isStopped else { return }
        queue.asyncAfter(deadline: .now() + reconnectDelay) { [weak self] in
            guard let self, !self.isStopped else { return }
            self.reconnectDelay = min(15.0, self.reconnectDelay * 1.5)
            self.connectCommandStream()
        }
    }

    private func parseSseBlock(_ block: String) {
        var eventName = ""
        var dataLines: [String] = []
        for line in block.components(separatedBy: "\n") {
            if line.hasPrefix("event:") {
                eventName = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
            } else if line.hasPrefix("data:") {
                dataLines.append(line.dropFirst(5).trimmingCharacters(in: .whitespaces))
            }
        }
        guard eventName == "command", !dataLines.isEmpty else { return }
        let jsonStr = dataLines.joined(separator: "\n")
        guard let data = jsonStr.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let action = obj["action"] as? String else { return }
        let title = obj["title"] as? String
        DispatchQueue.main.async { [weak self] in
            self?.onRemoteCommand?(action, title)
        }
    }

    func postState(_ snap: MacRecorderSnapshot, hotkeyEnabled: Bool, lastError: String = "") {
        guard let url = URL(string: baseURL + "/api/internal/mac-recording/state") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 4.0
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let payload: [String: Any] = [
            "connected": true,
            "phase": snap.phase.rawValue,
            "mode": snap.mode.rawValue,
            "title": snap.title,
            "started_at": snap.startedAtIso,
            "elapsed_sec": snap.elapsedSec,
            "mic_name": snap.micName,
            "mic_level": snap.micLevel,
            "system_level": snap.systemLevel,
            "mic_active": snap.micActive,
            "system_audio_active": snap.systemAudioActive,
            "system_audio_available": snap.systemAudioAvailable,
            "mic_permission": snap.micPermission,
            "active_app": snap.activeApp,
            "hotkey_enabled": hotkeyEnabled,
            "last_error": lastError,
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    func submitFinishedRecording(
        _ rec: FinishedMacRecording,
        completion: @escaping (Result<String, Error>) -> Void
    ) {
        guard let url = URL(string: baseURL + "/api/internal/mac-recording/ingest") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 15.0
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let payload: [String: Any] = [
            "file_path": rec.filePath,
            "mode": rec.mode.rawValue,
            "title": rec.title,
            "custom_title": rec.customTitle,
            "recorded_at": rec.recordedAt,
            "duration_sec": rec.durationSec,
            "captured_system_audio": rec.capturedSystemAudio,
            "app_context": rec.appContext,
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        URLSession.shared.dataTask(with: req) { data, response, error in
            if let error {
                completion(.failure(error))
                return
            }
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let recId = obj["recording_id"] as? String else {
                let msg = data.flatMap { String(data: $0, encoding: .utf8) } ?? "Server returned unexpected response."
                completion(.failure(NSError(domain: "YourOSRecorder", code: 500, userInfo: [NSLocalizedDescriptionKey: msg])))
                return
            }
            completion(.success(recId))
        }.resume()
    }

    func fetchRecentRecordings(completion: @escaping ([RecentMacRecordingItem]) -> Void) {
        guard let url = URL(string: baseURL + "/api/internal/mac-recording/status") else { return }
        var req = URLRequest(url: url)
        req.timeoutInterval = 3.0
        URLSession.shared.dataTask(with: req) { data, _, _ in
            guard let data else { return }
            struct Resp: Decodable { let recent: [RecentMacRecordingItem]? }
            if let decoded = try? JSONDecoder().decode(Resp.self, from: data), let list = decoded.recent {
                DispatchQueue.main.async { completion(list) }
            }
        }.resume()
    }

    func pollTranscriptionCompletion(
        recordingId: String,
        attemptsLeft: Int = 90,
        onComplete: @escaping (Bool, String, String) -> Void
    ) {
        guard attemptsLeft > 0 else { return }
        let encoded = recordingId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? recordingId
        guard let url = URL(string: baseURL + "/api/internal/mac-recording/status?id=" + encoded) else { return }
        var req = URLRequest(url: url)
        req.timeoutInterval = 4.0
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            if let data,
               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let rec = obj["recording"] as? [String: Any],
               let status = rec["status"] as? String {
                let title = (rec["title"] as? String) ?? "Mac Recording"
                let err = (rec["error"] as? String) ?? ""
                if status == "done" {
                    DispatchQueue.main.async { onComplete(true, title, "") }
                    return
                }
                if status == "failed" {
                    DispatchQueue.main.async { onComplete(false, title, err) }
                    return
                }
            }
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 3.0) {
                self?.pollTranscriptionCompletion(recordingId: recordingId, attemptsLeft: attemptsLeft - 1, onComplete: onComplete)
            }
        }.resume()
    }
}
