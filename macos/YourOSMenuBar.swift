import Cocoa
import CoreLocation
import CoreWLAN
import SystemConfiguration

final class HomeNetworkMonitor: NSObject, CLLocationManagerDelegate, CWEventDelegate {
    private let endpoint = URL(string: "http://127.0.0.1:4310/api/internal/network-context")!
    private let locationManager = CLLocationManager()
    private let wifiClient = CWWiFiClient.shared()
    private let queue = DispatchQueue(label: "com.youros.console.network-monitor", qos: .utility)
    private var dynamicStore: SCDynamicStore?
    private var debounceWork: DispatchWorkItem?

    func start() {
        locationManager.delegate = self
        if locationManager.authorizationStatus == .notDetermined {
            locationManager.requestWhenInUseAuthorization()
        }

        wifiClient.delegate = self
        try? wifiClient.startMonitoringEvent(with: .ssidDidChange)
        try? wifiClient.startMonitoringEvent(with: .linkDidChange)

        var context = SCDynamicStoreContext(
            version: 0,
            info: UnsafeMutableRawPointer(Unmanaged.passUnretained(self).toOpaque()),
            retain: nil,
            release: nil,
            copyDescription: nil
        )
        let callback: SCDynamicStoreCallBack = { _, _, info in
            guard let info else { return }
            let monitor = Unmanaged<HomeNetworkMonitor>.fromOpaque(info).takeUnretainedValue()
            monitor.scheduleReport(trigger: "scdynamicstore")
        }
        if let store = SCDynamicStoreCreate(nil, "com.youros.console.menubar.network" as CFString, callback, &context) {
            let patterns = [
                "State:/Network/Global/IPv4",
                "State:/Network/Interface/[^/]+/Link",
                "State:/Network/Interface/[^/]+/IPv4",
                "State:/Network/Interface/[^/]+/AirPort",
            ] as CFArray
            SCDynamicStoreSetNotificationKeys(store, nil, patterns)
            SCDynamicStoreSetDispatchQueue(store, queue)
            dynamicStore = store
        }

        scheduleReport(trigger: "startup", delay: 1.0)
    }

    func stop() {
        debounceWork?.cancel()
        debounceWork = nil
        try? wifiClient.stopMonitoringAllEvents()
        wifiClient.delegate = nil
        if let store = dynamicStore {
            SCDynamicStoreSetDispatchQueue(store, nil)
            dynamicStore = nil
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        scheduleReport(trigger: "location_auth", delay: 0.4)
    }

    func ssidDidChangeForWiFiInterface(withName interfaceName: String) {
        scheduleReport(trigger: "wifi_ssid_change", delay: 0.6)
    }

    func linkDidChangeForWiFiInterface(withName interfaceName: String) {
        scheduleReport(trigger: "wifi_link_change", delay: 0.8)
    }

    func scheduleReport(trigger: String, delay: TimeInterval = 0.8) {
        queue.async { [weak self] in
            guard let self else { return }
            self.debounceWork?.cancel()
            let work = DispatchWorkItem { [weak self] in
                self?.sendReport(trigger: trigger)
            }
            self.debounceWork = work
            self.queue.asyncAfter(deadline: .now() + delay, execute: work)
        }
    }

    func reportNow(trigger: String) {
        queue.async { [weak self] in
            self?.sendReport(trigger: trigger)
        }
    }

    private func authStatusString() -> String {
        switch locationManager.authorizationStatus {
        case .authorized, .authorizedAlways:
            return "authorized"
        case .notDetermined:
            return "not_determined"
        case .denied:
            return "denied"
        case .restricted:
            return "restricted"
        @unknown default:
            return "unknown"
        }
    }

    private func sendReport(trigger: String) {
        let iface = wifiClient.interface()
        let ssid = iface?.ssid()
        let ifaceName = iface?.interfaceName
        var payload: [String: Any] = [
            "location_auth": authStatusString(),
            "trigger": trigger,
        ]
        if let ssid, !ssid.isEmpty {
            payload["wifi_ssid"] = ssid
        } else {
            payload["wifi_ssid"] = NSNull()
        }
        if let ifaceName, !ifaceName.isEmpty {
            payload["wifi_interface"] = ifaceName
        }

        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.timeoutInterval = 4.0
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }
}

enum ServiceState: Equatable {
    case running(pid: String)
    case starting
    case busy(String)
    case stopped
}

struct ManageStatus: Decodable {
    let running: Bool
    let healthy: Bool
    let pid: String
    let edge_pid: String?
    let http2: Bool?
    let http3: Bool?
    let autostart: Bool
}

struct QuickGlance: Decodable {
    let open_tasks: Int?
    let docs_expired: Int?
    let docs_due_soon: Int?
    let docs_missing_date: Int?
    let next_deadline_label: String?
    let next_deadline_days: Int?
    let last_sync_at: String?
    let last_backup_at: String?
    let backup_icloud: Bool?
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let projectDir: String = {
        if let envDir = ProcessInfo.processInfo.environment["YOUROS_PROJECT_DIR"], !envDir.isEmpty {
            return envDir
        }
        if let saved = UserDefaults.standard.string(forKey: "YourOSProjectDir"), !saved.isEmpty {
            return saved
        }
        if let bundleDir = Bundle.main.object(forInfoDictionaryKey: "YourOSProjectDir") as? String, !bundleDir.isEmpty {
            return bundleDir
        }
        return NSHomeDirectory() + "/your-os"
    }()
    private lazy var manageScript = projectDir + "/macos/manage.sh"
    private lazy var installScript = projectDir + "/macos/install.sh"
    private let logDir = NSHomeDirectory() + "/Library/Logs/YourOS"

    private let localURL: String = {
        if let v = ProcessInfo.processInfo.environment["YOUROS_LOCAL_URL"], !v.isEmpty { return v }
        if let v = UserDefaults.standard.string(forKey: "YourOSLocalURL"), !v.isEmpty { return v }
        return "https://youros.localhost"
    }()
    private let lanURL: String = {
        if let v = ProcessInfo.processInfo.environment["YOUROS_LAN_URL"], !v.isEmpty { return v }
        if let v = UserDefaults.standard.string(forKey: "YourOSLanURL"), !v.isEmpty { return v }
        return "https://your-os.local"
    }()
    private let tailscaleURL: String = {
        if let v = ProcessInfo.processInfo.environment["YOUROS_TAILSCALE_URL"], !v.isEmpty { return v }
        if let v = UserDefaults.standard.string(forKey: "YourOSTailscaleURL"), !v.isEmpty { return v }
        return ""
    }()

    private var statusItem: NSStatusItem!
    private var menu: NSMenu!
    private var pollTimer: Timer?
    private var recordingTickTimer: Timer?
    private let networkMonitor = HomeNetworkMonitor()
    private lazy var recorder = MeetingAudioRecorder(projectDir: projectDir)
    private let hotkeyManager = GlobalHotkeyManager()
    private let recorderBridge = MacRecorderBridge()
    private var recentMacRecordings: [RecentMacRecordingItem] = []
    private var lastRenderedState: ServiceState?
    private var lastRenderedDark: Bool?
    private var lastRenderedRecPhase: MacRecordingPhase = .idle

    private var currentState: ServiceState = .starting
    private var glance: QuickGlance?
    private var autoStartEnabled: Bool = true
    private var http3Enabled: Bool = false
    private var isActionRunning: Bool = false

    // Recording menu items
    private var recStatusHeaderItem: NSMenuItem!
    private var recSignalDetailItem: NSMenuItem!
    private var startMeetingItem: NSMenuItem!
    private var startVoiceNoteItem: NSMenuItem!
    private var stopAndTranscribeItem: NSMenuItem!
    private var stopAndNameItem: NSMenuItem!
    private var pauseResumeItem: NSMenuItem!
    private var discardRecItem: NSMenuItem!
    private var recorderOptionsItem: NSMenuItem!
    private var recorderOptionsMenu: NSMenu!

    // Compact menu items
    private var statusLineItem: NSMenuItem!
    private var glanceSyncItem: NSMenuItem!
    private var openConsoleItem: NSMenuItem!
    private var updateItem: NSMenuItem!
    private var backupItem: NSMenuItem!
    private var emailSyncItem: NSMenuItem!
    private var syncItem: NSMenuItem!
    private var restartItem: NSMenuItem!
    private var toggleServerItem: NSMenuItem!
    private var autoStartItem: NSMenuItem!

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        buildMenu()
        statusItem.menu = menu

        DistributedNotificationCenter.default().addObserver(
            self,
            selector: #selector(handleThemeChange),
            name: Notification.Name("AppleInterfaceThemeChangedNotification"),
            object: nil
        )

        NSWorkspace.shared.notificationCenter.addObserver(
            self,
            selector: #selector(handleSystemDidSleep),
            name: NSWorkspace.willSleepNotification,
            object: nil
        )

        NSWorkspace.shared.notificationCenter.addObserver(
            self,
            selector: #selector(handleSystemDidWake),
            name: NSWorkspace.didWakeNotification,
            object: nil
        )

        updateUI()
        refreshStatus()
        notifyCortexWake(reason: "boot", sleepDurationSec: 0)
        networkMonitor.start()
        setupRecorderIntegration()

        pollTimer = Timer.scheduledTimer(withTimeInterval: 30.0, repeats: true) { [weak self] _ in
            self?.refreshStatus()
            self?.networkMonitor.reportNow(trigger: "poll")
            self?.publishRecorderState()
        }
    }

    private var lastSleepDate: Date?

    @objc private func handleSystemDidSleep() {
        lastSleepDate = Date()
        if recorder.isRecordingOrPaused {
            stopAndSubmitRecording(customTitleOverride: nil, silent: true)
        }
    }

    @objc private func handleSystemDidWake() {
        let sleepSec = lastSleepDate.map { max(0, Int(Date().timeIntervalSince($0))) } ?? 0
        lastSleepDate = nil
        notifyCortexWake(reason: "wake", sleepDurationSec: sleepSec)
        networkMonitor.scheduleReport(trigger: "wake", delay: 2.0)
        DispatchQueue.main.asyncAfter(deadline: .now() + 4.0) { [weak self] in
            self?.refreshStatus()
            self?.networkMonitor.reportNow(trigger: "wake_settled")
            self?.publishRecorderState()
        }
    }

    private func notifyCortexWake(reason: String, sleepDurationSec: Int) {
        guard let url = URL(string: "http://127.0.0.1:4310/api/internal/system-wake") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 5.0
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let payload: [String: Any] = ["reason": reason, "sleep_duration_sec": sleepDurationSec]
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    func applicationWillTerminate(_ notification: Notification) {
        if recorder.isRecordingOrPaused {
            _ = recorder.stopAndFinalize(customTitleOverride: nil)
        }
        recordingTickTimer?.invalidate()
        pollTimer?.invalidate()
        hotkeyManager.stop()
        recorderBridge.stop()
        networkMonitor.stop()
        NSWorkspace.shared.notificationCenter.removeObserver(self)
    }

    @objc private func handleThemeChange() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            self?.updateStatusIcon(force: true)
        }
    }

    func menuWillOpen(_ menu: NSMenu) {
        refreshStatus()
        rebuildRecorderOptionsMenu()
        recorderBridge.fetchRecentRecordings { [weak self] items in
            self?.recentMacRecordings = items
            self?.rebuildRecorderOptionsMenu()
        }
    }

    private func buildMenu() {
        // Clean Status Header
        statusLineItem = NSMenuItem(title: "Checking...", action: nil, keyEquivalent: "")
        statusLineItem.isEnabled = false
        menu.addItem(statusLineItem)

        glanceSyncItem = NSMenuItem(title: "Sync: - · Backup: -", action: nil, keyEquivalent: "")
        glanceSyncItem.isEnabled = false
        glanceSyncItem.isHidden = true
        menu.addItem(glanceSyncItem)

        menu.addItem(NSMenuItem.separator())

        // Voice Notes & Meetings Recorder (Mic + System Output)
        recStatusHeaderItem = NSMenuItem(title: "● Recording Meeting · 00:00", action: nil, keyEquivalent: "")
        recStatusHeaderItem.isEnabled = false
        recStatusHeaderItem.isHidden = true
        menu.addItem(recStatusHeaderItem)

        recSignalDetailItem = NSMenuItem(title: "Mic: listening · Output: listening", action: nil, keyEquivalent: "")
        recSignalDetailItem.isEnabled = false
        recSignalDetailItem.isHidden = true
        menu.addItem(recSignalDetailItem)

        startMeetingItem = makeItem("Record Meeting (Mic + Output)", action: #selector(startMeetingRecording))
        menu.addItem(startMeetingItem)

        startVoiceNoteItem = makeItem("Record Voice Note (Mic Only)", action: #selector(startVoiceNoteRecording))
        menu.addItem(startVoiceNoteItem)

        stopAndTranscribeItem = makeItem("Stop & Transcribe", action: #selector(stopRecordingNow))
        stopAndTranscribeItem.isHidden = true
        menu.addItem(stopAndTranscribeItem)

        stopAndNameItem = makeItem("Stop & Name...", action: #selector(stopRecordingWithName))
        stopAndNameItem.isHidden = true
        menu.addItem(stopAndNameItem)

        pauseResumeItem = makeItem("Pause Recording", action: #selector(togglePauseRecording))
        pauseResumeItem.isHidden = true
        menu.addItem(pauseResumeItem)

        discardRecItem = makeItem("Discard Recording", action: #selector(discardActiveRecording))
        discardRecItem.isHidden = true
        menu.addItem(discardRecItem)

        recorderOptionsMenu = NSMenu()
        recorderOptionsItem = NSMenuItem(title: "Recorder & Recent Captures", action: nil, keyEquivalent: "")
        recorderOptionsItem.submenu = recorderOptionsMenu
        menu.addItem(recorderOptionsItem)
        rebuildRecorderOptionsMenu()

        menu.addItem(NSMenuItem.separator())

        // Core Navigation (short, scannable)
        openConsoleItem = makeItem("Open YourOS", action: #selector(openLocalConsole), key: "o")
        menu.addItem(openConsoleItem)

        let jumpMenu = NSMenu()
        jumpMenu.addItem(makeItem("Audio & Meetings", action: #selector(openAudio)))
        jumpMenu.addItem(makeItem("Playbook & Tips", action: #selector(openInsights)))
        jumpMenu.addItem(makeItem("Private Brain", action: #selector(openBrain)))
        jumpMenu.addItem(makeItem("Work Signals", action: #selector(openWork)))
        jumpMenu.addItem(makeItem("Lab Pulse", action: #selector(openLab)))
        jumpMenu.addItem(NSMenuItem.separator())
        jumpMenu.addItem(makeItem("Documents & Radar", action: #selector(openDocuments)))
        jumpMenu.addItem(makeItem("Simulators", action: #selector(openSimulators)))
        jumpMenu.addItem(makeItem("Month Overview", action: #selector(openMonth)))
        jumpMenu.addItem(NSMenuItem.separator())
        let lanHost = lanURL.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "")
        jumpMenu.addItem(makeItem("Open LAN (\(lanHost))", action: #selector(openLanConsole)))
        jumpMenu.addItem(makeItem("Copy Local URL", action: #selector(copyLocalURL)))
        jumpMenu.addItem(makeItem("Copy LAN URL", action: #selector(copyLanURL)))
        if !tailscaleURL.isEmpty {
            jumpMenu.addItem(makeItem("Copy Tailscale URL", action: #selector(copyTailscaleURL)))
        }

        let jumpParent = NSMenuItem(title: "Quick Open / URLs", action: nil, keyEquivalent: "")
        jumpParent.submenu = jumpMenu
        menu.addItem(jumpParent)

        menu.addItem(NSMenuItem.separator())

        // Fast Actions
        updateItem = makeItem("Update & Rebuild", action: #selector(rebuildAndUpdate), key: "u")
        menu.addItem(updateItem)

        backupItem = makeItem("Backup Now", action: #selector(runBackupNow), key: "b")
        menu.addItem(backupItem)

        emailSyncItem = makeItem("Sync Emails", action: #selector(runEmailSync), key: "e")
        menu.addItem(emailSyncItem)

        syncItem = makeItem("Sync Crypto", action: #selector(runCryptoSync))
        menu.addItem(syncItem)

        menu.addItem(NSMenuItem.separator())

        // Daemon Controls
        restartItem = makeItem("Restart", action: #selector(restartServer), key: "r")
        menu.addItem(restartItem)

        toggleServerItem = makeItem("Stop", action: #selector(toggleServer))
        menu.addItem(toggleServerItem)

        menu.addItem(NSMenuItem.separator())

        autoStartItem = makeItem("Launch at Login", action: #selector(toggleAutoStart))
        menu.addItem(autoStartItem)

        let toolsMenu = NSMenu()
        toolsMenu.addItem(makeItem("Server Log", action: #selector(openServerLog)))
        toolsMenu.addItem(makeItem("Error Log", action: #selector(openErrorLog)))
        toolsMenu.addItem(makeItem("Edge Proxy Log", action: #selector(openEdgeLog)))
        toolsMenu.addItem(makeItem("Backup Log", action: #selector(openBackupLog)))
        toolsMenu.addItem(makeItem("Email Sync Log", action: #selector(openEmailSyncLog)))
        toolsMenu.addItem(makeItem("Logs Folder", action: #selector(openLogsFolder)))
        toolsMenu.addItem(NSMenuItem.separator())
        toolsMenu.addItem(makeItem("Project Folder", action: #selector(openProjectFolder)))
        toolsMenu.addItem(makeItem("Rebuild Icon", action: #selector(rebuildMenuBarApp)))

        let toolsParent = NSMenuItem(title: "Tools & Logs", action: nil, keyEquivalent: "")
        toolsParent.submenu = toolsMenu
        menu.addItem(toolsParent)

        menu.addItem(NSMenuItem.separator())

        menu.addItem(makeItem("Quit Icon", action: #selector(quitMenuBarOnly), key: "q"))
        menu.addItem(makeItem("Stop & Quit", action: #selector(stopServerAndQuit)))
    }

    private func makeItem(_ title: String, action: Selector, key: String = "") -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        item.target = self
        return item
    }

    // MARK: - Status, Quick Glance & Icon

    private func refreshStatus() {
        if isActionRunning { return }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let self else { return }
            let result = self.runShell(self.manageScript, args: ["status", "--json"])
            guard result.exitCode == 0,
                  let data = result.stdout.data(using: .utf8),
                  let decoded = try? JSONDecoder().decode(ManageStatus.self, from: data) else {
                DispatchQueue.main.async {
                    if !self.isActionRunning {
                        self.currentState = .stopped
                        self.glance = nil
                        self.updateUI()
                    }
                }
                return
            }

            var parsedGlance: QuickGlance? = nil
            if decoded.running && decoded.healthy {
                let gRes = self.runShell(self.manageScript, args: ["glance"])
                if gRes.exitCode == 0,
                   let gData = gRes.stdout.data(using: .utf8),
                   let g = try? JSONDecoder().decode(QuickGlance.self, from: gData),
                   (g.open_tasks != nil || g.last_sync_at != nil || g.last_backup_at != nil) {
                    parsedGlance = g
                }
            }

            DispatchQueue.main.async {
                if self.isActionRunning { return }
                self.autoStartEnabled = decoded.autostart
                self.http3Enabled = decoded.http3 ?? false
                self.glance = parsedGlance
                if decoded.running && decoded.healthy {
                    self.currentState = .running(pid: decoded.pid)
                } else if decoded.running && !decoded.healthy {
                    self.currentState = .starting
                } else {
                    self.currentState = .stopped
                }
                self.updateUI()
            }
        }
    }

    private func formatRelativeTime(_ iso: String?) -> String {
        guard let iso, !iso.isEmpty else { return "Never" }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = formatter.date(from: iso)
        if date == nil {
            formatter.formatOptions = [.withInternetDateTime]
            date = formatter.date(from: iso)
        }
        guard let d = date else { return String(iso.prefix(10)) }
        let sec = Int(Date().timeIntervalSince(d))
        if sec < 90 { return "Just now" }
        if sec < 3600 { return "\(sec / 60)m ago" }
        if sec < 86400 { return "\(sec / 3600)h ago" }
        return "\(sec / 86400)d ago"
    }

    private func updateUI() {
        updateRecorderMenuItems()
        updateStatusIcon()

        let controlsEnabled = !isActionRunning
        updateItem.isEnabled = controlsEnabled
        backupItem.isEnabled = controlsEnabled
        emailSyncItem.isEnabled = controlsEnabled
        syncItem.isEnabled = controlsEnabled
        restartItem.isEnabled = controlsEnabled
        toggleServerItem.isEnabled = controlsEnabled
        autoStartItem.isEnabled = controlsEnabled
        autoStartItem.state = autoStartEnabled ? .on : .off

        switch currentState {
        case .running(let pid):
            let protoTag = http3Enabled ? "H3/H2" : "H2"
            statusLineItem.title = "● Online · \(protoTag) :443\(pid.isEmpty ? "" : " (PID \(pid))")"
            toggleServerItem.title = "Stop"
            openConsoleItem.isEnabled = true
            statusItem.button?.toolTip = "YourOS: Online (\(protoTag))"
        case .starting:
            statusLineItem.title = "◐ Starting..."
            toggleServerItem.title = "Stop"
            openConsoleItem.isEnabled = true
            statusItem.button?.toolTip = "YourOS: Starting..."
        case .busy(let label):
            statusLineItem.title = "◐ \(label)"
            toggleServerItem.title = "Stop"
            openConsoleItem.isEnabled = true
            statusItem.button?.toolTip = "YourOS: \(label)"
        case .stopped:
            statusLineItem.title = "○ Stopped"
            toggleServerItem.title = "Start"
            openConsoleItem.isEnabled = false
            statusItem.button?.toolTip = "YourOS: Stopped"
        }

        if let g = glance {
            let syncTxt = formatRelativeTime(g.last_sync_at)
            let bakTxt = formatRelativeTime(g.last_backup_at)
            let cloudTag = (g.backup_icloud ?? false) ? " (iCloud)" : ""
            glanceSyncItem.title = "Sync: \(syncTxt) · Backup: \(bakTxt)\(cloudTag)"
            glanceSyncItem.isHidden = false
        } else {
            glanceSyncItem.isHidden = true
        }
    }

    private func updateStatusIcon(force: Bool = false) {
        guard let button = statusItem.button else { return }
        let isDarkMenuBar = button.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        let snap = recorder.snapshot()
        let isRec = snap.phase == .recording || snap.phase == .paused

        if isRec {
            statusItem.length = NSStatusItem.variableLength
            let timeStr = formatElapsedClock(snap.elapsedSec)
            let font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
            let textColor: NSColor = snap.phase == .paused
                ? NSColor(srgbRed: 0.961, green: 0.620, blue: 0.043, alpha: 1.0)
                : NSColor(srgbRed: 0.957, green: 0.247, blue: 0.369, alpha: 1.0)
            button.attributedTitle = NSAttributedString(
                string: " \(timeStr)",
                attributes: [.font: font, .foregroundColor: textColor]
            )
            button.imagePosition = .imageLeading
            button.toolTip = "YourOS: \(snap.phase == .paused ? "Paused" : "Recording") \(snap.mode.label) (\(timeStr))"
        } else {
            statusItem.length = NSStatusItem.squareLength
            button.attributedTitle = NSAttributedString(string: "")
            button.title = ""
            button.imagePosition = .imageOnly
        }

        if !force && lastRenderedState == currentState && lastRenderedDark == isDarkMenuBar && lastRenderedRecPhase == snap.phase {
            return
        }
        lastRenderedState = currentState
        lastRenderedDark = isDarkMenuBar
        lastRenderedRecPhase = snap.phase
        button.image = renderMenuBarIcon(state: currentState, recPhase: snap.phase, darkMenuBar: isDarkMenuBar)
    }

    private func renderMenuBarIcon(state: ServiceState, recPhase: MacRecordingPhase, darkMenuBar: Bool) -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let img = NSImage(size: size, flipped: false) { rect in
            NSGraphicsContext.current?.shouldAntialias = true

            let alpha: CGFloat = (state == .stopped && recPhase == .idle) ? 0.45 : 1.0
            let glyphColor: NSColor = darkMenuBar
                ? NSColor(srgbRed: 0.98, green: 0.96, blue: 0.93, alpha: alpha)
                : NSColor(srgbRed: 0.09, green: 0.08, blue: 0.07, alpha: alpha)

            if let ctx = NSGraphicsContext.current?.cgContext {
                ctx.saveGState()
                ctx.translateBy(x: rect.width / 2.0 - 0.6, y: rect.height / 2.0)

                // Radiant 6-ray rounded spark
                let rayW: CGFloat = 1.9
                let rayH: CGFloat = 4.9
                let innerOffset: CGFloat = 1.85
                let rayRect = CGRect(x: -rayW / 2.0, y: innerOffset, width: rayW, height: rayH)

                glyphColor.setFill()
                for i in 0..<6 {
                    ctx.saveGState()
                    ctx.rotate(by: CGFloat(i) * (.pi / 3.0))
                    let pill = CGPath(roundedRect: rayRect, cornerWidth: rayW / 2.0, cornerHeight: rayW / 2.0, transform: nil)
                    ctx.addPath(pill)
                    ctx.fillPath()
                    ctx.restoreGState()
                }
                ctx.restoreGState()
            }

            let dotSize: CGFloat = (recPhase == .recording || recPhase == .paused) ? 5.6 : 4.6
            let dotRect = NSRect(x: rect.width - dotSize - 0.4, y: 0.8, width: dotSize, height: dotSize)
            let dotColor: NSColor
            if recPhase == .recording {
                dotColor = NSColor(srgbRed: 0.957, green: 0.247, blue: 0.369, alpha: 1.0)
            } else if recPhase == .paused {
                dotColor = NSColor(srgbRed: 0.961, green: 0.620, blue: 0.043, alpha: 1.0)
            } else {
                switch state {
                case .running:
                    dotColor = NSColor(srgbRed: 0.133, green: 0.773, blue: 0.369, alpha: 1.0)
                case .starting, .busy:
                    dotColor = NSColor(srgbRed: 0.961, green: 0.620, blue: 0.043, alpha: 1.0)
                case .stopped:
                    dotColor = NSColor(srgbRed: 0.957, green: 0.247, blue: 0.369, alpha: 1.0)
                }
            }

            let haloRect = dotRect.insetBy(dx: -0.9, dy: -0.9)
            let haloColor = darkMenuBar ? NSColor(white: 0.08, alpha: 0.8) : NSColor(white: 0.96, alpha: 0.9)
            haloColor.setFill()
            NSBezierPath(ovalIn: haloRect).fill()

            dotColor.setFill()
            NSBezierPath(ovalIn: dotRect).fill()
            return true
        }
        img.isTemplate = false
        return img
    }

    // MARK: - Mac Recording Engine & YourOS Bridge

    private func setupRecorderIntegration() {
        recorder.onStateChanged = { [weak self] _ in
            self?.updateUI()
            self?.publishRecorderState()
        }

        hotkeyManager.start(
            onMeeting: { [weak self] in self?.handleHotkeyToggle(mode: .meeting) },
            onVoiceNote: { [weak self] in self?.handleHotkeyToggle(mode: .voiceNote) }
        )

        recorderBridge.onRemoteCommand = { [weak self] action, title in
            self?.handleRemoteRecorderCommand(action: action, title: title)
        }
        recorderBridge.start()

        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
            self?.publishRecorderState()
        }
    }

    private func publishRecorderState(lastError: String = "") {
        let snap = recorder.snapshot()
        recorderBridge.postState(snap, hotkeyEnabled: hotkeyManager.isEnabled, lastError: lastError)
    }

    private func startRecordingTickTimer() {
        stopRecordingTickTimer()
        let timer = Timer(timeInterval: 1.0, repeats: true) { [weak self] _ in
            guard let self else { return }
            self.updateRecorderMenuItems()
            self.updateStatusIcon()
            self.publishRecorderState()
        }
        RunLoop.main.add(timer, forMode: .common)
        recordingTickTimer = timer
    }

    private func stopRecordingTickTimer() {
        recordingTickTimer?.invalidate()
        recordingTickTimer = nil
    }

    private func formatElapsedClock(_ sec: Int) -> String {
        let clamped = max(0, sec)
        let h = clamped / 3600
        let m = (clamped % 3600) / 60
        let s = clamped % 60
        if h > 0 {
            return String(format: "%d:%02d:%02d", h, m, s)
        }
        return String(format: "%02d:%02d", m, s)
    }

    private func updateRecorderMenuItems() {
        let snap = recorder.snapshot()
        let active = snap.phase == .recording || snap.phase == .paused

        recStatusHeaderItem.isHidden = !active
        recSignalDetailItem.isHidden = !active
        startMeetingItem.isHidden = active
        startVoiceNoteItem.isHidden = active
        stopAndTranscribeItem.isHidden = !active
        stopAndNameItem.isHidden = !active
        pauseResumeItem.isHidden = !active
        discardRecItem.isHidden = !active

        if active {
            let prefix = snap.phase == .paused ? "◐ Paused" : "● Recording"
            recStatusHeaderItem.title = "\(prefix) \(snap.mode.label) · \(formatElapsedClock(snap.elapsedSec))"
            let micState = snap.micActive ? "active" : "listening"
            if snap.mode == .meeting {
                let sysState = snap.systemAudioActive ? "active" : "listening"
                recSignalDetailItem.title = "Mic: \(micState) · System Output: \(sysState)"
            } else {
                recSignalDetailItem.title = "Mic: \(micState) (\(snap.micName))"
            }
            pauseResumeItem.title = snap.phase == .paused ? "Resume Recording" : "Pause Recording"
        } else {
            let hkHint = hotkeyManager.isEnabled ? "  ⌃⌥R" : ""
            let vnHint = hotkeyManager.isEnabled ? "  ⌃⌥V" : ""
            startMeetingItem.title = "Record Meeting (Mic + Output)\(hkHint)"
            startVoiceNoteItem.title = "Record Voice Note (Mic Only)\(vnHint)"
        }
    }

    private func rebuildRecorderOptionsMenu() {
        recorderOptionsMenu.removeAllItems()

        // Microphone Picker Submenu
        let micMenu = NSMenu()
        let defaultMicItem = NSMenuItem(title: "System Default", action: #selector(selectMicrophone(_:)), keyEquivalent: "")
        defaultMicItem.target = self
        defaultMicItem.representedObject = ""
        defaultMicItem.state = (recorder.selectedMicUID == nil || recorder.selectedMicUID!.isEmpty) ? .on : .off
        micMenu.addItem(defaultMicItem)

        let devices = AudioDeviceCatalog.listInputDevices()
        if !devices.isEmpty {
            micMenu.addItem(NSMenuItem.separator())
            for dev in devices {
                let item = NSMenuItem(title: dev.name, action: #selector(selectMicrophone(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = dev.uid
                item.state = (recorder.selectedMicUID == dev.uid) ? .on : .off
                micMenu.addItem(item)
            }
        }
        let micParent = NSMenuItem(title: "Microphone: \(recorder.activeMicDisplayName())", action: nil, keyEquivalent: "")
        micParent.submenu = micMenu
        recorderOptionsMenu.addItem(micParent)

        let hkItem = makeItem("Global Shortcuts (⌃⌥R / ⌃⌥V)", action: #selector(toggleGlobalHotkeys))
        hkItem.state = hotkeyManager.isEnabled ? .on : .off
        recorderOptionsMenu.addItem(hkItem)

        recorderOptionsMenu.addItem(NSMenuItem.separator())

        // Recent Mac Captures
        if !recentMacRecordings.isEmpty {
            let hdr = NSMenuItem(title: "Recent Mac Captures", action: nil, keyEquivalent: "")
            hdr.isEnabled = false
            recorderOptionsMenu.addItem(hdr)
            for rec in recentMacRecordings.prefix(5) {
                let badge: String
                if rec.status == "processing" { badge = "Transcribing..." }
                else if rec.status == "failed" { badge = "Failed" }
                else { badge = formatElapsedClock(rec.duration_sec) }
                let clippedTitle = rec.title.count > 36 ? String(rec.title.prefix(35)) + "…" : rec.title
                let item = NSMenuItem(title: "\(clippedTitle) (\(badge))", action: #selector(openSpecificRecording(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = rec.id
                recorderOptionsMenu.addItem(item)
            }
            recorderOptionsMenu.addItem(NSMenuItem.separator())
        }

        recorderOptionsMenu.addItem(makeItem("Open Audio & Meetings", action: #selector(openAudio)))
        recorderOptionsMenu.addItem(NSMenuItem.separator())

        let micPerm = recorder.micPermissionStatusString()
        let micPermLabel = micPerm == "authorized" ? "Microphone Permission (Allowed)" : "Grant Microphone Permission..."
        recorderOptionsMenu.addItem(makeItem(micPermLabel, action: #selector(openMicrophoneSettings)))
        recorderOptionsMenu.addItem(makeItem("System Audio Recording Permission...", action: #selector(openSystemAudioSettings)))
    }

    private func handleHotkeyToggle(mode: MacRecordingMode) {
        if recorder.isRecordingOrPaused {
            stopAndSubmitRecording(customTitleOverride: nil)
        } else {
            beginRecording(mode: mode, customTitle: nil)
        }
    }

    private func handleRemoteRecorderCommand(action: String, title: String?) {
        switch action {
        case "start_meeting":
            if !recorder.isRecordingOrPaused {
                beginRecording(mode: .meeting, customTitle: title)
            }
        case "start_voice_note":
            if !recorder.isRecordingOrPaused {
                beginRecording(mode: .voiceNote, customTitle: title)
            }
        case "stop":
            if recorder.isRecordingOrPaused {
                stopAndSubmitRecording(customTitleOverride: title)
            }
        case "pause":
            recorder.setPaused(true)
        case "resume":
            recorder.setPaused(false)
        case "discard":
            if recorder.isRecordingOrPaused {
                stopRecordingTickTimer()
                recorder.discard()
                notify(title: "Recording Discarded", message: "Audio capture was discarded.")
            }
        default:
            break
        }
    }

    private func beginRecording(mode: MacRecordingMode, customTitle: String?) {
        recorder.start(mode: mode, customTitle: customTitle) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let snap):
                self.startRecordingTickTimer()
                self.updateUI()
                self.publishRecorderState()
                let desc = mode == .meeting
                    ? "Capturing microphone + system audio output."
                    : "Capturing microphone (\(snap.micName))."
                self.notify(title: "Recording \(mode.label)", message: desc)
            case .failure(let err):
                self.stopRecordingTickTimer()
                self.updateUI()
                self.publishRecorderState(lastError: err.localizedDescription)
                self.showRecordingPermissionAlert(message: err.localizedDescription, mode: mode)
            }
        }
    }

    private func stopAndSubmitRecording(customTitleOverride: String?, silent: Bool = false) {
        stopRecordingTickTimer()
        guard let finished = recorder.stopAndFinalize(customTitleOverride: customTitleOverride) else {
            updateUI()
            publishRecorderState()
            if !silent {
                notify(title: "Recording Too Short", message: "No audio was captured.")
            }
            return
        }

        updateUI()
        publishRecorderState()
        if !silent {
            notify(
                title: "Transcribing \(finished.mode.label)",
                message: "Captured \(formatElapsedClock(finished.durationSec)). Running YourOS transcription & Brain sync..."
            )
        }

        recorderBridge.submitFinishedRecording(finished) { [weak self] res in
            guard let self else { return }
            switch res {
            case .success(let recId):
                self.recorderBridge.pollTranscriptionCompletion(recordingId: recId) { ok, title, errMsg in
                    if ok {
                        self.notify(title: "\(finished.mode.label) Ready", message: title)
                    } else if !errMsg.isEmpty {
                        self.notify(title: "Transcription Failed", message: String(errMsg.prefix(140)))
                    }
                }
            case .failure:
                if !silent {
                    self.notify(
                        title: "Recording Saved Offline",
                        message: "Saved to pending queue and will transcribe automatically when YourOS is online."
                    )
                }
            }
        }
    }

    private func showRecordingPermissionAlert(message: String, mode: MacRecordingMode) {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "Could Not Start \(mode.label) Recording"
        alert.informativeText = message
        alert.addButton(withTitle: "Open Privacy Settings")
        alert.addButton(withTitle: "Cancel")
        if alert.runModal() == .alertFirstButtonReturn {
            if message.localizedCaseInsensitiveContains("Microphone") {
                openMicrophoneSettings()
            } else {
                openSystemAudioSettings()
            }
        }
    }

    @objc private func startMeetingRecording() {
        beginRecording(mode: .meeting, customTitle: nil)
    }

    @objc private func startVoiceNoteRecording() {
        beginRecording(mode: .voiceNote, customTitle: nil)
    }

    @objc private func stopRecordingNow() {
        stopAndSubmitRecording(customTitleOverride: nil)
    }

    @objc private func stopRecordingWithName() {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = "Name This \(recorder.activeMode.label)"
        alert.informativeText = "Leave blank to let YourOS generate an English title automatically."
        alert.addButton(withTitle: "Stop & Transcribe")
        alert.addButton(withTitle: "Keep Recording")

        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        input.placeholderString = "e.g. Weekly Engineering Sync"
        alert.accessoryView = input
        alert.window.initialFirstResponder = input

        if alert.runModal() == .alertFirstButtonReturn {
            let typed = input.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            stopAndSubmitRecording(customTitleOverride: typed.isEmpty ? nil : typed)
        }
    }

    @objc private func togglePauseRecording() {
        recorder.togglePause()
    }

    @objc private func discardActiveRecording() {
        let snap = recorder.snapshot()
        if snap.elapsedSec >= 5 {
            NSApp.activate(ignoringOtherApps: true)
            let alert = NSAlert()
            alert.alertStyle = .warning
            alert.messageText = "Discard \(formatElapsedClock(snap.elapsedSec)) \(snap.mode.label)?"
            alert.informativeText = "This audio capture will be permanently deleted without transcribing."
            alert.addButton(withTitle: "Discard")
            alert.addButton(withTitle: "Keep Recording")
            if alert.runModal() != .alertFirstButtonReturn { return }
        }
        stopRecordingTickTimer()
        recorder.discard()
        publishRecorderState()
        notify(title: "Recording Discarded", message: "Audio capture was removed.")
    }

    @objc private func selectMicrophone(_ sender: NSMenuItem) {
        let uid = (sender.representedObject as? String) ?? ""
        recorder.selectedMicUID = uid.isEmpty ? nil : uid
        rebuildRecorderOptionsMenu()
        publishRecorderState()
        notify(title: "Microphone Selected", message: recorder.activeMicDisplayName())
    }

    @objc private func toggleGlobalHotkeys() {
        hotkeyManager.isEnabled = !hotkeyManager.isEnabled
        updateUI()
        rebuildRecorderOptionsMenu()
        publishRecorderState()
    }

    @objc private func openSpecificRecording(_ sender: NSMenuItem) {
        guard let recId = sender.representedObject as? String, !recId.isEmpty else {
            openAudio()
            return
        }
        let encoded = recId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? recId
        openURL(localURL + "/audio?recording=" + encoded)
    }

    @objc private func openMicrophoneSettings() {
        openURL("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
    }

    @objc private func openSystemAudioSettings() {
        openURL("x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture")
    }

    // MARK: - Actions

    @objc private func openLocalConsole() { openURL(localURL) }
    @objc private func openLanConsole() { openURL(lanURL) }
    @objc private func openAudio() { openURL(localURL + "/audio") }
    @objc private func openInsights() { openURL(localURL + "/insights") }
    @objc private func openBrain() { openURL(localURL + "/brain") }
    @objc private func openWork() { openURL(localURL + "/work") }
    @objc private func openLab() { openURL(localURL + "/lab") }
    @objc private func openDocuments() { openURL(localURL + "/documents") }
    @objc private func openSimulators() { openURL(localURL + "/simulators") }
    @objc private func openMonth() { openURL(localURL + "/month") }

    @objc private func copyLocalURL() { copyToClipboard(localURL, label: "Local URL") }
    @objc private func copyLanURL() { copyToClipboard(lanURL, label: "LAN URL") }
    @objc private func copyTailscaleURL() { copyToClipboard(tailscaleURL, label: "Tailscale URL") }

    @objc private func rebuildAndUpdate() {
        runAction(label: "Rebuilding...", args: ["update"]) { [weak self] ok, out in
            if ok {
                self?.notify(title: "YourOS Updated", message: "Frontend rebuilt and daemon restarted.")
            } else {
                self?.showErrorAlert(title: "Update Failed", detail: out)
            }
        }
    }

    @objc private func runBackupNow() {
        runAction(label: "Backing up...", args: ["backup"]) { [weak self] ok, out in
            if ok {
                self?.notify(title: "Backup Saved", message: "Encrypted snapshot synced to iCloud.")
            } else {
                self?.showErrorAlert(title: "Backup Failed", detail: out)
            }
        }
    }

    @objc private func runEmailSync() {
        runAction(label: "Syncing emails...", args: ["email-sync"]) { [weak self] ok, out in
            if ok {
                let summary = out.isEmpty ? "Connected email accounts and balances synced." : String(out.prefix(160))
                self?.notify(title: "Email Sync Complete", message: summary)
            } else {
                self?.showErrorAlert(title: "Email Sync Unavailable", detail: out)
            }
        }
    }

    @objc private func runCryptoSync() {
        runAction(label: "Syncing...", args: ["sync"]) { [weak self] ok, out in
            if ok {
                self?.notify(title: "Crypto Synced", message: "Live balances and net worth updated.")
            } else {
                self?.showErrorAlert(title: "Sync Failed", detail: out)
            }
        }
    }

    @objc private func restartServer() {
        runAction(label: "Restarting...", args: ["restart"]) { [weak self] ok, out in
            if ok {
                self?.notify(title: "YourOS Restarted", message: "Healthy at \(self?.localURL ?? "https://youros.localhost")")
            } else {
                self?.showErrorAlert(title: "Restart Failed", detail: out)
            }
        }
    }

    @objc private func toggleServer() {
        if case .stopped = currentState {
            runAction(label: "Starting...", args: ["start"]) { [weak self] ok, out in
                if ok { self?.notify(title: "YourOS Started", message: "Online at \(self?.localURL ?? "https://youros.localhost")") }
                else { self?.showErrorAlert(title: "Start Failed", detail: out) }
            }
        } else {
            runAction(label: "Stopping...", args: ["stop"]) { [weak self] ok, _ in
                if ok { self?.notify(title: "YourOS Stopped", message: "Background server stopped.") }
            }
        }
    }

    @objc private func toggleAutoStart() {
        let nextArg = autoStartEnabled ? "autostart-off" : "autostart-on"
        let nextLbl = autoStartEnabled ? "off" : "on"
        runAction(label: "Updating...", args: [nextArg]) { [weak self] ok, _ in
            if ok { self?.notify(title: "Launch at Login", message: "Auto-start turned \(nextLbl).") }
        }
    }

    @objc private func openServerLog() { openInConsoleApp(logDir + "/server.log") }
    @objc private func openErrorLog() { openInConsoleApp(logDir + "/server.err.log") }
    @objc private func openEdgeLog() { openInConsoleApp(logDir + "/edge.err.log") }
    @objc private func openBackupLog() { openInConsoleApp(logDir + "/backup.log") }
    @objc private func openEmailSyncLog() {
        openInConsoleApp(NSHomeDirectory() + "/.gemini/antigravity/sidecar_data/email-sync-trigger/logs/sidecar.log")
    }
    @objc private func openLogsFolder() { NSWorkspace.shared.open(URL(fileURLWithPath: logDir)) }
    @objc private func openProjectFolder() { NSWorkspace.shared.open(URL(fileURLWithPath: projectDir)) }

    @objc private func rebuildMenuBarApp() {
        notify(title: "Rebuilding Icon", message: "Relaunching menu bar app. Server stays online.")
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/bash")
        task.arguments = ["-c", "nohup \"\(installScript)\" --app-only >/tmp/youros-menubar-rebuild.log 2>&1 &"]
        try? task.run()
    }

    @objc private func quitMenuBarOnly() { NSApp.terminate(nil) }

    @objc private func stopServerAndQuit() {
        _ = runShell(manageScript, args: ["stop"])
        NSApp.terminate(nil)
    }

    // MARK: - Helpers

    private func runAction(label: String, args: [String], completion: @escaping (Bool, String) -> Void) {
        guard !isActionRunning else { return }
        isActionRunning = true
        currentState = .busy(label)
        updateUI()

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            let result = self.runShell(self.manageScript, args: args)
            let combined = [result.stdout, result.stderr]
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
                .joined(separator: "\n")

            DispatchQueue.main.async {
                self.isActionRunning = false
                self.refreshStatus()
                completion(result.exitCode == 0, combined)
            }
        }
    }

    private func runShell(_ executable: String, args: [String]) -> (exitCode: Int32, stdout: String, stderr: String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = args

        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "\(NSHomeDirectory())/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        env["HOME"] = NSHomeDirectory()
        process.environment = env

        let outPipe = Pipe()
        let errPipe = Pipe()
        process.standardOutput = outPipe
        process.standardError = errPipe

        do {
            try process.run()
        } catch {
            return (1, "", error.localizedDescription)
        }

        let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
        let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()

        return (
            process.terminationStatus,
            String(data: outData, encoding: .utf8) ?? "",
            String(data: errData, encoding: .utf8) ?? ""
        )
    }

    private func openURL(_ raw: String) {
        if let url = URL(string: raw) { NSWorkspace.shared.open(url) }
    }

    private func openInConsoleApp(_ path: String) {
        let fm = FileManager.default
        if !fm.fileExists(atPath: path) {
            try? fm.createDirectory(atPath: logDir, withIntermediateDirectories: true)
            fm.createFile(atPath: path, contents: nil)
        }
        NSWorkspace.shared.open(
            [URL(fileURLWithPath: path)],
            withApplicationAt: URL(fileURLWithPath: "/System/Applications/Utilities/Console.app"),
            configuration: NSWorkspace.OpenConfiguration()
        )
    }

    private func copyToClipboard(_ value: String, label: String) {
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(value, forType: .string)
        notify(title: "Copied \(label)", message: value)
    }

    private func notify(title: String, message: String) {
        let escTitle = title.replacingOccurrences(of: "\"", with: "\\\"")
        let escMsg = message.replacingOccurrences(of: "\"", with: "\\\"")
        let script = "display notification \"\(escMsg)\" with title \"\(escTitle)\""
        DispatchQueue.global(qos: .utility).async {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            p.arguments = ["-e", script]
            try? p.run()
        }
    }

    private func showErrorAlert(title: String, detail: String) {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = title
        alert.informativeText = detail.isEmpty ? "See ~/Library/Logs/YourOS/server.err.log" : String(detail.suffix(800))
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Open Logs")
        if alert.runModal() == .alertSecondButtonReturn {
            openErrorLog()
        }
    }
}

@main
enum YourOSMenuBarMain {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let delegate = AppDelegate()
        app.delegate = delegate
        app.run()
    }
}
