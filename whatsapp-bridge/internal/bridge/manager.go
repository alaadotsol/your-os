package bridge

import (
	"context"
	"fmt"
	"log"
	"math/rand"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCompanionReg"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"

	arch "youros/whatsapp-bridge/internal/store"
)

type PairingState struct {
	Mode      string `json:"mode,omitempty"`       // "qr" | "phone"
	QRCode    string `json:"qr_code,omitempty"`    // raw QR payload for client-side SVG rendering
	PairCode  string `json:"pair_code,omitempty"`  // 8-char ABCD-EFGH code
	Phone     string `json:"phone,omitempty"`      // phone used for pairing code
	Step      int    `json:"step,omitempty"`       // QR rotation number
	ExpiresAt string `json:"expires_at,omitempty"` // RFC3339
	StartedAt string `json:"started_at,omitempty"` // RFC3339
	Status    string `json:"status,omitempty"`     // "waiting" | "ready" | "success" | "timeout" | "error"
	Error     string `json:"error,omitempty"`
}

type AccountSnapshot struct {
	ID                 string            `json:"id"`
	Label              string            `json:"label"`
	PhoneHint          string            `json:"phone_hint"`
	JID                string            `json:"jid"`
	Phone              string            `json:"phone"`
	PushName           string            `json:"push_name"`
	AutoConnect        bool              `json:"auto_connect"`
	State              string            `json:"state"` // "connected" | "connecting" | "reconnecting" | "pairing" | "unpaired" | "logged_out" | "paused" | "error"
	Connected          bool              `json:"connected"`
	LoggedIn           bool              `json:"logged_in"`
	NeedsReconnect     bool              `json:"needs_reconnect"`
	LastConnectedAt    string            `json:"last_connected_at,omitempty"`
	LastDisconnectedAt string            `json:"last_disconnected_at,omitempty"`
	LastKeepAliveAt    string            `json:"last_keepalive_at,omitempty"`
	LastEventAt        string            `json:"last_event_at,omitempty"`
	UptimeSeconds      int64             `json:"uptime_seconds"`
	ReconnectCount     int               `json:"reconnect_count"`
	KeepAliveFailures  int               `json:"keepalive_failures"`
	DisconnectReason   string            `json:"disconnect_reason,omitempty"`
	LastError          string            `json:"last_error,omitempty"`
	Stats              arch.AccountStats `json:"stats"`
	Pairing            *PairingState     `json:"pairing,omitempty"`
}

type BridgeEvent struct {
	Type      string `json:"type"`
	AccountID string `json:"account_id,omitempty"`
	Detail    string `json:"detail,omitempty"`
	Timestamp string `json:"timestamp"`
	Payload   any    `json:"payload,omitempty"`
}

type accountRuntime struct {
	id          string
	sessionPath string
	mgr         *Manager

	mu                 sync.Mutex
	container          *sqlstore.Container
	device             *store.Device
	client             *whatsmeow.Client
	state              string
	connected          bool
	loggedIn           bool
	autoConnect        bool
	lastConnectedAt    time.Time
	lastDisconnectedAt time.Time
	lastKeepAliveAt    time.Time
	lastEventAt        time.Time
	reconnectCount     int
	keepAliveFailures  int
	disconnectReason   string
	lastError          string
	pairing            *PairingState
	pairCancel         context.CancelFunc
	reconnecting       bool
	manualPause        bool
}

type Manager struct {
	dataDir string
	archive *arch.Archive
	ctx     context.Context
	cancel  context.CancelFunc

	mu       sync.RWMutex
	accounts map[string]*accountRuntime
	order    []string

	subMu sync.RWMutex
	subs  map[chan BridgeEvent]struct{}

	// Throttle noisy message_ingested SSE events per account.
	lastMsgNotifyMu sync.Mutex
	lastMsgNotify   map[string]time.Time

	// Bounded concurrency for async WhatsApp voice note media downloads.
	audioDlSem chan struct{}
}

var nonDigitsRe = regexp.MustCompile(`\D+`)
var safeFileRe = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)

func NewManager(dataDir string, archive *arch.Archive) (*Manager, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, fmt.Errorf("mkdir whatsapp dataDir: %w", err)
	}

	// Clean, realistic companion device metadata.
	store.DeviceProps.Os = proto.String("YourOS Mac")
	platformType := waCompanionReg.DeviceProps_CHROME
	store.DeviceProps.PlatformType = &platformType
	store.DeviceProps.RequireFullSync = proto.Bool(false)

	// Best-effort refresh of latest WhatsApp Web protocol version so 405 ClientOutdated is avoided.
	verCtx, verCancel := context.WithTimeout(context.Background(), 5*time.Second)
	if latestVer, err := whatsmeow.GetLatestVersion(verCtx, &http.Client{Timeout: 4 * time.Second}); err == nil && latestVer != nil {
		store.SetWAVersion(*latestVer)
		log.Printf("[whatsapp] using latest WA Web version %s", latestVer.String())
	} else if err != nil {
		log.Printf("[whatsapp] using bundled WA Web version (latest check skipped: %v)", err)
	}
	verCancel()

	ctx, cancel := context.WithCancel(context.Background())
	m := &Manager{
		dataDir:       dataDir,
		archive:       archive,
		ctx:           ctx,
		cancel:        cancel,
		accounts:      make(map[string]*accountRuntime),
		subs:          make(map[chan BridgeEvent]struct{}),
		lastMsgNotify: make(map[string]time.Time),
		audioDlSem:    make(chan struct{}, 3),
	}

	recs, err := archive.ListAccounts(ctx)
	if err != nil {
		cancel()
		return nil, err
	}
	for _, rec := range recs {
		rt := &accountRuntime{
			id:          rec.ID,
			sessionPath: filepath.Join(dataDir, fmt.Sprintf("session_%s.db", rec.ID)),
			mgr:         m,
			state:       "unpaired",
			autoConnect: rec.AutoConnect,
		}
		if err := rt.initClient(ctx); err != nil {
			log.Printf("[whatsapp:%s] init client warning: %v", rec.ID, err)
			rt.state = "error"
			rt.lastError = err.Error()
		}
		m.accounts[rec.ID] = rt
		m.order = append(m.order, rec.ID)
	}

	return m, nil
}

func (m *Manager) Start() {
	for _, id := range m.order {
		rt := m.accounts[id]
		rt.mu.Lock()
		hasSession := rt.device != nil && rt.device.ID != nil
		shouldConnect := hasSession && rt.autoConnect
		rt.mu.Unlock()
		if shouldConnect {
			go rt.connectWithRetry("startup")
		}
	}
	go m.runWatchdog()
}

func (m *Manager) Stop() {
	m.cancel()
	m.mu.RLock()
	rts := make([]*accountRuntime, 0, len(m.accounts))
	for _, id := range m.order {
		rts = append(rts, m.accounts[id])
	}
	m.mu.RUnlock()

	for _, rt := range rts {
		rt.mu.Lock()
		if rt.pairCancel != nil {
			rt.pairCancel()
			rt.pairCancel = nil
		}
		cli := rt.client
		cont := rt.container
		rt.mu.Unlock()
		if cli != nil {
			cli.Disconnect()
		}
		if cont != nil {
			_ = cont.Close()
		}
	}
}

func (m *Manager) Subscribe() (chan BridgeEvent, func()) {
	ch := make(chan BridgeEvent, 64)
	m.subMu.Lock()
	m.subs[ch] = struct{}{}
	m.subMu.Unlock()
	unsub := func() {
		m.subMu.Lock()
		delete(m.subs, ch)
		m.subMu.Unlock()
	}
	return ch, unsub
}

func (m *Manager) broadcast(ev BridgeEvent) {
	if ev.Timestamp == "" {
		ev.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	m.subMu.RLock()
	defer m.subMu.RUnlock()
	for ch := range m.subs {
		select {
		case ch <- ev:
		default:
			// Drop if slow subscriber is full.
		}
	}
}

func (m *Manager) BroadcastEvent(ev BridgeEvent) {
	m.broadcast(ev)
}

func (m *Manager) notifyMessageThrottled(accountID string) {
	m.lastMsgNotifyMu.Lock()
	last := m.lastMsgNotify[accountID]
	now := time.Now()
	if now.Sub(last) < 1500*time.Millisecond {
		m.lastMsgNotifyMu.Unlock()
		return
	}
	m.lastMsgNotify[accountID] = now
	m.lastMsgNotifyMu.Unlock()
	m.broadcast(BridgeEvent{
		Type:      "message_ingested",
		AccountID: accountID,
	})
}

func (m *Manager) getRuntime(accountID string) (*accountRuntime, error) {
	m.mu.RLock()
	rt, ok := m.accounts[accountID]
	m.mu.RUnlock()
	if !ok {
		return nil, fmt.Errorf("unknown whatsapp account %q", accountID)
	}
	return rt, nil
}

func (m *Manager) ListAccountSnapshots(ctx context.Context) ([]AccountSnapshot, error) {
	recs, err := m.archive.ListAccounts(ctx)
	if err != nil {
		return nil, err
	}
	recByID := make(map[string]arch.AccountRecord, len(recs))
	for _, r := range recs {
		recByID[r.ID] = r
	}

	m.mu.RLock()
	order := append([]string(nil), m.order...)
	m.mu.RUnlock()

	var out []AccountSnapshot
	for _, id := range order {
		rt, err := m.getRuntime(id)
		if err != nil {
			continue
		}
		rec := recByID[id]
		stats, _ := m.archive.GetAccountStats(ctx, id)
		out = append(out, rt.snapshot(rec, stats))
	}
	return out, nil
}

func (m *Manager) UpdateAccount(ctx context.Context, accountID string, label, phoneHint *string, autoConnect *bool) (AccountSnapshot, error) {
	rt, err := m.getRuntime(accountID)
	if err != nil {
		return AccountSnapshot{}, err
	}
	if err := m.archive.UpdateAccountMeta(ctx, accountID, label, phoneHint, autoConnect); err != nil {
		return AccountSnapshot{}, err
	}
	if autoConnect != nil {
		rt.mu.Lock()
		rt.autoConnect = *autoConnect
		rt.manualPause = !*autoConnect
		rt.mu.Unlock()
	}
	rec, err := m.archive.GetAccount(ctx, accountID)
	if err != nil {
		return AccountSnapshot{}, err
	}
	stats, _ := m.archive.GetAccountStats(ctx, accountID)
	snap := rt.snapshot(*rec, stats)
	m.broadcast(BridgeEvent{Type: "status_changed", AccountID: accountID, Payload: snap})
	return snap, nil
}

func (m *Manager) StartQRPairing(ctx context.Context, accountID string) (AccountSnapshot, error) {
	rt, err := m.getRuntime(accountID)
	if err != nil {
		return AccountSnapshot{}, err
	}
	if err := rt.startQRPairing(); err != nil {
		return AccountSnapshot{}, err
	}
	rec, _ := m.archive.GetAccount(ctx, accountID)
	stats, _ := m.archive.GetAccountStats(ctx, accountID)
	return rt.snapshot(*rec, stats), nil
}

func (m *Manager) StartPhonePairing(ctx context.Context, accountID, rawPhone string) (AccountSnapshot, error) {
	rt, err := m.getRuntime(accountID)
	if err != nil {
		return AccountSnapshot{}, err
	}
	digits := nonDigitsRe.ReplaceAllString(strings.TrimSpace(rawPhone), "")
	if len(digits) < 8 || len(digits) > 16 {
		return AccountSnapshot{}, fmt.Errorf("enter a valid international phone number (digits with country code, e.g. 14155550199 or 447700900123)")
	}
	if err := rt.startPhonePairing(ctx, digits); err != nil {
		return AccountSnapshot{}, err
	}
	rec, _ := m.archive.GetAccount(ctx, accountID)
	stats, _ := m.archive.GetAccountStats(ctx, accountID)
	return rt.snapshot(*rec, stats), nil
}

func (m *Manager) CancelPairing(ctx context.Context, accountID string) (AccountSnapshot, error) {
	rt, err := m.getRuntime(accountID)
	if err != nil {
		return AccountSnapshot{}, err
	}
	rt.cancelPairing()
	rec, _ := m.archive.GetAccount(ctx, accountID)
	stats, _ := m.archive.GetAccountStats(ctx, accountID)
	return rt.snapshot(*rec, stats), nil
}

func (m *Manager) Reconnect(ctx context.Context, accountID string) (AccountSnapshot, error) {
	rt, err := m.getRuntime(accountID)
	if err != nil {
		return AccountSnapshot{}, err
	}
	if err := rt.forceReconnect("manual"); err != nil {
		return AccountSnapshot{}, err
	}
	rec, _ := m.archive.GetAccount(ctx, accountID)
	stats, _ := m.archive.GetAccountStats(ctx, accountID)
	return rt.snapshot(*rec, stats), nil
}

func (m *Manager) Disconnect(ctx context.Context, accountID string) (AccountSnapshot, error) {
	rt, err := m.getRuntime(accountID)
	if err != nil {
		return AccountSnapshot{}, err
	}
	rt.pauseConnection()
	rec, _ := m.archive.GetAccount(ctx, accountID)
	stats, _ := m.archive.GetAccountStats(ctx, accountID)
	return rt.snapshot(*rec, stats), nil
}

func (m *Manager) Logout(ctx context.Context, accountID string, wipeArchive bool) (AccountSnapshot, error) {
	rt, err := m.getRuntime(accountID)
	if err != nil {
		return AccountSnapshot{}, err
	}
	if err := rt.logout(ctx, wipeArchive); err != nil {
		return AccountSnapshot{}, err
	}
	rec, _ := m.archive.GetAccount(ctx, accountID)
	stats, _ := m.archive.GetAccountStats(ctx, accountID)
	return rt.snapshot(*rec, stats), nil
}

// runWatchdog detects macOS sleep/wake jumps and silently stalled websockets so both numbers
// self-heal in seconds without manual intervention.
func (m *Manager) runWatchdog() {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	lastWall := time.Now()

	for {
		select {
		case <-m.ctx.Done():
			return
		case now := <-ticker.C:
			wallDelta := now.Sub(lastWall)
			lastWall = now
			wakeDetected := wallDelta > 20*time.Second
			if wakeDetected {
				log.Printf("[whatsapp] macOS sleep/wake detected (wall jump %s); checking both accounts", wallDelta.Round(time.Second))
			}

			m.mu.RLock()
			order := append([]string(nil), m.order...)
			m.mu.RUnlock()

			for _, id := range order {
				rt := m.accounts[id]
				rt.watchdogCheck(wakeDetected)
			}
		}
	}
}

func (rt *accountRuntime) initClient(ctx context.Context) error {
	rt.mu.Lock()
	defer rt.mu.Unlock()
	return rt.initClientLocked(ctx)
}

func (rt *accountRuntime) initClientLocked(ctx context.Context) error {
	if rt.client != nil {
		rt.client.Disconnect()
		rt.client = nil
	}
	if rt.container != nil {
		_ = rt.container.Close()
		rt.container = nil
	}

	dsn := fmt.Sprintf(
		"file:%s?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(10000)",
		rt.sessionPath,
	)
	dbLogger := waLog.Stdout(fmt.Sprintf("wa-db-%s", rt.id), "WARN", false)
	container, err := sqlstore.New(ctx, "sqlite", dsn, dbLogger)
	if err != nil {
		return fmt.Errorf("open session store %s: %w", rt.id, err)
	}
	device, err := container.GetFirstDevice(ctx)
	if err != nil {
		_ = container.Close()
		return fmt.Errorf("get device %s: %w", rt.id, err)
	}

	cliLogger := waLog.Stdout(fmt.Sprintf("wa-%s", rt.id), "WARN", false)
	client := whatsmeow.NewClient(device, cliLogger)
	client.EnableAutoReconnect = true
	client.InitialAutoReconnect = true
	client.AutoTrustIdentity = true

	client.AddEventHandler(rt.handleEvent)

	rt.container = container
	rt.device = device
	rt.client = client
	if device.ID != nil {
		if rt.state == "unpaired" || rt.state == "logged_out" {
			rt.state = "connecting"
		}
		_ = rt.mgr.archive.UpdateAccountIdentity(
			ctx,
			rt.id,
			device.ID.ToNonAD().String(),
			device.LID.ToNonAD().String(),
			device.ID.User,
			device.PushName,
		)
	} else {
		if rt.state != "logged_out" {
			rt.state = "unpaired"
		}
	}
	return nil
}

func (rt *accountRuntime) resetSessionStoreLocked(ctx context.Context) error {
	if rt.client != nil {
		rt.client.Disconnect()
		rt.client = nil
	}
	if rt.container != nil {
		_ = rt.container.Close()
		rt.container = nil
	}
	for _, suffix := range []string{"", "-wal", "-shm"} {
		_ = os.Remove(rt.sessionPath + suffix)
	}
	return rt.initClientLocked(ctx)
}

func (rt *accountRuntime) snapshot(rec arch.AccountRecord, stats arch.AccountStats) AccountSnapshot {
	rt.mu.Lock()
	defer rt.mu.Unlock()

	var uptime int64
	if rt.connected && !rt.lastConnectedAt.IsZero() {
		uptime = int64(time.Since(rt.lastConnectedAt).Seconds())
		if uptime < 0 {
			uptime = 0
		}
	}
	var pairingCopy *PairingState
	if rt.pairing != nil {
		cp := *rt.pairing
		pairingCopy = &cp
	}
	needsReconnect := rt.state == "logged_out" || rt.state == "error" || (rt.state == "reconnecting" && rt.reconnectCount >= 3)

	return AccountSnapshot{
		ID:                 rt.id,
		Label:              rec.Label,
		PhoneHint:          rec.PhoneHint,
		JID:                rec.JID,
		Phone:              rec.Phone,
		PushName:           rec.PushName,
		AutoConnect:        rt.autoConnect,
		State:              rt.state,
		Connected:          rt.connected,
		LoggedIn:           rt.loggedIn,
		NeedsReconnect:     needsReconnect,
		LastConnectedAt:    fmtTimeOrEmpty(rt.lastConnectedAt),
		LastDisconnectedAt: fmtTimeOrEmpty(rt.lastDisconnectedAt),
		LastKeepAliveAt:    fmtTimeOrEmpty(rt.lastKeepAliveAt),
		LastEventAt:        fmtTimeOrEmpty(rt.lastEventAt),
		UptimeSeconds:      uptime,
		ReconnectCount:     rt.reconnectCount,
		KeepAliveFailures:  rt.keepAliveFailures,
		DisconnectReason:   rt.disconnectReason,
		LastError:          rt.lastError,
		Stats:              stats,
		Pairing:            pairingCopy,
	}
}

func (rt *accountRuntime) emitStatus() {
	rec, err := rt.mgr.archive.GetAccount(context.Background(), rt.id)
	if err != nil {
		return
	}
	stats, _ := rt.mgr.archive.GetAccountStats(context.Background(), rt.id)
	snap := rt.snapshot(*rec, stats)
	rt.mgr.broadcast(BridgeEvent{
		Type:      "status_changed",
		AccountID: rt.id,
		Payload:   snap,
	})
}

func (rt *accountRuntime) watchdogCheck(wakeDetected bool) {
	rt.mu.Lock()
	if rt.manualPause || !rt.autoConnect || rt.pairing != nil {
		rt.mu.Unlock()
		return
	}
	if rt.device == nil || rt.device.ID == nil {
		rt.mu.Unlock()
		return
	}
	if rt.state == "logged_out" {
		rt.mu.Unlock()
		return
	}
	cli := rt.client
	connected := rt.connected && cli != nil && cli.IsConnected()
	staleKA := rt.keepAliveFailures >= 2
	alreadyReconnecting := rt.reconnecting
	rt.mu.Unlock()

	if wakeDetected {
		if !connected || staleKA {
			go rt.connectWithRetry("macos_wake")
			return
		}
		// Even if socket claims connected after sleep, verify with a quick ping or refresh if idle > 45s.
		rt.mu.Lock()
		sinceKA := time.Since(rt.lastKeepAliveAt)
		rt.mu.Unlock()
		if sinceKA > 45*time.Second && !alreadyReconnecting {
			go rt.connectWithRetry("macos_wake_refresh")
		}
		return
	}

	if (!connected || staleKA) && !alreadyReconnecting {
		reason := "watchdog_disconnected"
		if staleKA {
			reason = "keepalive_timeout"
		}
		go rt.connectWithRetry(reason)
	}
}

func (rt *accountRuntime) connectWithRetry(reason string) {
	rt.mu.Lock()
	if rt.reconnecting {
		rt.mu.Unlock()
		return
	}
	if rt.manualPause || !rt.autoConnect || rt.state == "logged_out" || rt.pairing != nil {
		rt.mu.Unlock()
		return
	}
	if rt.device == nil || rt.device.ID == nil || rt.client == nil {
		rt.mu.Unlock()
		return
	}
	rt.reconnecting = true
	if rt.state != "connecting" {
		rt.state = "reconnecting"
	}
	rt.mu.Unlock()

	rt.mgr.archive.LogConnEvent(context.Background(), rt.id, "reconnect_start", reason)
	rt.emitStatus()

	defer func() {
		rt.mu.Lock()
		rt.reconnecting = false
		rt.mu.Unlock()
	}()

	backoffs := []time.Duration{
		1 * time.Second,
		2 * time.Second,
		4 * time.Second,
		8 * time.Second,
		15 * time.Second,
		30 * time.Second,
	}

	attempt := 0
	for {
		select {
		case <-rt.mgr.ctx.Done():
			return
		default:
		}

		rt.mu.Lock()
		if rt.manualPause || !rt.autoConnect || rt.state == "logged_out" || rt.pairing != nil || rt.client == nil || rt.device == nil || rt.device.ID == nil {
			rt.mu.Unlock()
			return
		}
		cli := rt.client
		rt.mu.Unlock()

		// Cleanly tear down half-open socket before re-dialing.
		if cli.IsConnected() {
			cli.Disconnect()
			time.Sleep(250 * time.Millisecond)
		}

		err := cli.Connect()
		if err == nil {
			// Wait up to 8 seconds for Connected event to confirm handshake.
			deadline := time.Now().Add(8 * time.Second)
			for time.Now().Before(deadline) {
				rt.mu.Lock()
				ok := rt.connected
				loggedOut := rt.state == "logged_out"
				rt.mu.Unlock()
				if ok || loggedOut {
					return
				}
				time.Sleep(200 * time.Millisecond)
			}
			rt.mu.Lock()
			if rt.connected {
				rt.mu.Unlock()
				return
			}
			rt.mu.Unlock()
		} else {
			rt.mu.Lock()
			rt.lastError = err.Error()
			rt.reconnectCount++
			rt.mu.Unlock()
			log.Printf("[whatsapp:%s] reconnect attempt %d failed (%s): %v", rt.id, attempt+1, reason, err)
			rt.emitStatus()
		}

		idx := attempt
		if idx >= len(backoffs) {
			idx = len(backoffs) - 1
		}
		wait := backoffs[idx] + time.Duration(rand.Intn(600))*time.Millisecond
		attempt++

		timer := time.NewTimer(wait)
		select {
		case <-rt.mgr.ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

func (rt *accountRuntime) forceReconnect(reason string) error {
	rt.mu.Lock()
	if rt.device == nil || rt.device.ID == nil {
		rt.mu.Unlock()
		return fmt.Errorf("account %s is not linked yet; pair via QR or phone code first", rt.id)
	}
	rt.manualPause = false
	rt.autoConnect = true
	rt.keepAliveFailures = 0
	rt.lastError = ""
	rt.disconnectReason = ""
	if rt.client != nil && rt.client.IsConnected() {
		rt.client.Disconnect()
	}
	rt.connected = false
	rt.state = "reconnecting"
	rt.mu.Unlock()

	_ = rt.mgr.archive.UpdateAccountMeta(context.Background(), rt.id, nil, nil, boolPtr(true))
	go rt.connectWithRetry(reason)
	return nil
}

func (rt *accountRuntime) pauseConnection() {
	rt.mu.Lock()
	rt.manualPause = true
	rt.autoConnect = false
	if rt.pairCancel != nil {
		rt.pairCancel()
		rt.pairCancel = nil
	}
	rt.pairing = nil
	if rt.client != nil {
		rt.client.Disconnect()
	}
	rt.connected = false
	rt.state = "paused"
	rt.disconnectReason = "Paused by user"
	rt.mu.Unlock()

	_ = rt.mgr.archive.UpdateAccountMeta(context.Background(), rt.id, nil, nil, boolPtr(false))
	rt.mgr.archive.LogConnEvent(context.Background(), rt.id, "paused", "Paused by user")
	rt.emitStatus()
}

func (rt *accountRuntime) logout(ctx context.Context, wipeArchive bool) error {
	rt.mu.Lock()
	if rt.pairCancel != nil {
		rt.pairCancel()
		rt.pairCancel = nil
	}
	rt.pairing = nil
	cli := rt.client
	hasID := rt.device != nil && rt.device.ID != nil
	rt.mu.Unlock()

	if cli != nil && hasID {
		outCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
		_ = cli.Logout(outCtx)
		cancel()
	}

	rt.mu.Lock()
	err := rt.resetSessionStoreLocked(context.Background())
	rt.connected = false
	rt.loggedIn = false
	rt.state = "unpaired"
	rt.disconnectReason = "Unlinked by user"
	rt.lastError = ""
	rt.keepAliveFailures = 0
	rt.mu.Unlock()

	_ = rt.mgr.archive.ClearAccountIdentity(context.Background(), rt.id)
	if wipeArchive {
		_ = rt.mgr.archive.WipeAccountArchive(context.Background(), rt.id)
	}
	rt.mgr.archive.LogConnEvent(context.Background(), rt.id, "logout", fmt.Sprintf("Unlinked (wipe_archive=%v)", wipeArchive))
	rt.emitStatus()
	return err
}

func (rt *accountRuntime) cancelPairing() {
	rt.mu.Lock()
	if rt.pairCancel != nil {
		rt.pairCancel()
		rt.pairCancel = nil
	}
	rt.pairing = nil
	if rt.client != nil && (rt.device == nil || rt.device.ID == nil) {
		rt.client.Disconnect()
	}
	if rt.device == nil || rt.device.ID == nil {
		rt.state = "unpaired"
	} else if rt.connected {
		rt.state = "connected"
	} else {
		rt.state = "reconnecting"
	}
	rt.mu.Unlock()
	rt.emitStatus()
}

func (rt *accountRuntime) prepareFreshPairingLocked() (context.Context, error) {
	if rt.pairCancel != nil {
		rt.pairCancel()
		rt.pairCancel = nil
	}
	// If already paired or partially logged out, reset the session DB cleanly for a fresh device link.
	if err := rt.resetSessionStoreLocked(context.Background()); err != nil {
		return nil, err
	}
	rt.manualPause = false
	rt.autoConnect = true
	rt.connected = false
	rt.loggedIn = false
	rt.lastError = ""
	rt.disconnectReason = ""
	rt.state = "pairing"

	pairCtx, cancel := context.WithTimeout(rt.mgr.ctx, 180*time.Second)
	rt.pairCancel = cancel
	return pairCtx, nil
}

func (rt *accountRuntime) startQRPairing() error {
	rt.mu.Lock()
	pairCtx, err := rt.prepareFreshPairingLocked()
	if err != nil {
		rt.mu.Unlock()
		return err
	}
	cli := rt.client
	rt.pairing = &PairingState{
		Mode:      "qr",
		StartedAt: time.Now().UTC().Format(time.RFC3339),
		Status:    "waiting",
	}
	rt.mu.Unlock()

	qrChan, err := cli.GetQRChannel(pairCtx)
	if err != nil {
		rt.cancelPairing()
		return fmt.Errorf("get qr channel: %w", err)
	}

	if err := cli.Connect(); err != nil {
		rt.cancelPairing()
		return fmt.Errorf("connect for qr: %w", err)
	}

	rt.mgr.archive.LogConnEvent(context.Background(), rt.id, "pair_qr_started", "QR pairing initiated")
	rt.emitStatus()

	go func() {
		step := 0
		for evt := range qrChan {
			switch evt.Event {
			case "code":
				step++
				rt.mu.Lock()
				if rt.pairing != nil {
					rt.pairing.QRCode = evt.Code
					rt.pairing.Step = step
					rt.pairing.Status = "ready"
					rt.pairing.ExpiresAt = time.Now().Add(evt.Timeout).UTC().Format(time.RFC3339)
				}
				rt.mu.Unlock()
				rt.emitStatus()
			case "success":
				rt.mu.Lock()
				if rt.pairing != nil {
					rt.pairing.Status = "success"
					rt.pairing.QRCode = ""
				}
				rt.mu.Unlock()
				rt.mgr.archive.LogConnEvent(context.Background(), rt.id, "pair_success", "Linked via QR code")
				rt.emitStatus()
				return
			default:
				rt.mu.Lock()
				if rt.pairing != nil {
					rt.pairing.Status = evt.Event
					rt.pairing.QRCode = ""
					if evt.Event == "timeout" {
						rt.pairing.Error = "QR code expired. Click Link via QR to generate a fresh code."
					} else {
						rt.pairing.Error = fmt.Sprintf("Pairing ended: %s", evt.Event)
					}
				}
				if rt.device == nil || rt.device.ID == nil {
					rt.state = "unpaired"
				}
				rt.mu.Unlock()
				rt.emitStatus()
				return
			}
		}
	}()

	return nil
}

func (rt *accountRuntime) startPhonePairing(ctx context.Context, digits string) error {
	rt.mu.Lock()
	pairCtx, err := rt.prepareFreshPairingLocked()
	if err != nil {
		rt.mu.Unlock()
		return err
	}
	cli := rt.client
	rt.pairing = &PairingState{
		Mode:      "phone",
		Phone:     digits,
		StartedAt: time.Now().UTC().Format(time.RFC3339),
		Status:    "waiting",
	}
	rt.mu.Unlock()

	qrChan, err := cli.GetQRChannel(pairCtx)
	if err != nil {
		rt.cancelPairing()
		return fmt.Errorf("get login channel: %w", err)
	}

	if err := cli.Connect(); err != nil {
		rt.cancelPairing()
		return fmt.Errorf("connect for phone pairing: %w", err)
	}

	// Wait for the first QR event so we know the WhatsApp login websocket is completely ready.
	readyTimer := time.NewTimer(12 * time.Second)
	defer readyTimer.Stop()
	select {
	case item, ok := <-qrChan:
		if !ok {
			rt.cancelPairing()
			return fmt.Errorf("login socket closed before pairing code could be requested")
		}
		if item.Event != "code" && item.Event != "success" {
			rt.cancelPairing()
			return fmt.Errorf("login socket returned %s", item.Event)
		}
	case <-readyTimer.C:
		rt.cancelPairing()
		return fmt.Errorf("timed out waiting for WhatsApp login socket")
	case <-ctx.Done():
		rt.cancelPairing()
		return ctx.Err()
	}

	codeCtx, codeCancel := context.WithTimeout(pairCtx, 15*time.Second)
	defer codeCancel()
	pairCode, err := cli.PairPhone(codeCtx, digits, true, whatsmeow.PairClientChrome, "Chrome (macOS)")
	if err != nil {
		rt.cancelPairing()
		return fmt.Errorf("request phone pairing code: %w", err)
	}

	rt.mu.Lock()
	if rt.pairing != nil {
		rt.pairing.PairCode = pairCode
		rt.pairing.Status = "ready"
		rt.pairing.ExpiresAt = time.Now().Add(150 * time.Second).UTC().Format(time.RFC3339)
	}
	rt.mu.Unlock()

	rt.mgr.archive.LogConnEvent(context.Background(), rt.id, "pair_phone_code", fmt.Sprintf("Generated 8-char pairing code for ...%s", last4(digits)))
	rt.emitStatus()

	// Drain remaining QR events until success or timeout so the login socket stays alive for 160s.
	go func() {
		for evt := range qrChan {
			switch evt.Event {
			case "code":
				// Ignore QR refreshes while waiting for user to enter the 8-char code.
			case "success":
				rt.mu.Lock()
				if rt.pairing != nil {
					rt.pairing.Status = "success"
				}
				rt.mu.Unlock()
				rt.mgr.archive.LogConnEvent(context.Background(), rt.id, "pair_success", "Linked via phone pairing code")
				rt.emitStatus()
				return
			default:
				rt.mu.Lock()
				if rt.pairing != nil && rt.pairing.Status != "success" {
					rt.pairing.Status = evt.Event
					if evt.Event == "timeout" {
						rt.pairing.Error = "Pairing code expired after 160s. Generate a new code and enter it promptly on your phone."
					} else {
						rt.pairing.Error = fmt.Sprintf("Pairing ended: %s", evt.Event)
					}
				}
				if rt.device == nil || rt.device.ID == nil {
					rt.state = "unpaired"
				}
				rt.mu.Unlock()
				rt.emitStatus()
				return
			}
		}
	}()

	return nil
}

func (rt *accountRuntime) handleEvent(rawEvt any) {
	ctx := context.Background()
	now := time.Now()

	rt.mu.Lock()
	rt.lastEventAt = now
	rt.mu.Unlock()

	switch v := rawEvt.(type) {
	case *events.PairSuccess:
		jidStr := v.ID.ToNonAD().String()
		lidStr := v.LID.ToNonAD().String()
		phone := v.ID.User
		_ = rt.mgr.archive.UpdateAccountIdentity(ctx, rt.id, jidStr, lidStr, phone, v.BusinessName)
		rt.mu.Lock()
		if rt.pairing != nil {
			rt.pairing.Status = "success"
			rt.pairing.QRCode = ""
			rt.pairing.PairCode = ""
		}
		rt.state = "connecting"
		rt.mu.Unlock()
		rt.emitStatus()

	case *events.Connected:
		rt.mu.Lock()
		rt.connected = true
		rt.loggedIn = true
		rt.state = "connected"
		rt.lastConnectedAt = now
		rt.lastKeepAliveAt = now
		rt.keepAliveFailures = 0
		rt.disconnectReason = ""
		rt.lastError = ""
		rt.pairing = nil
		if rt.pairCancel != nil {
			rt.pairCancel()
			rt.pairCancel = nil
		}
		cli := rt.client
		dev := rt.device
		rt.mu.Unlock()

		if dev != nil && dev.ID != nil {
			_ = rt.mgr.archive.UpdateAccountIdentity(
				ctx,
				rt.id,
				dev.ID.ToNonAD().String(),
				dev.LID.ToNonAD().String(),
				dev.ID.User,
				dev.PushName,
			)
		}
		// Stay strictly passive: never advertise online presence so phone notifications remain unaffected.
		if cli != nil {
			_ = cli.SendPresence(ctx, types.PresenceUnavailable)
		}
		rt.mgr.archive.LogConnEvent(ctx, rt.id, "connected", "WebSocket connected and authenticated")
		rt.emitStatus()

	case *events.Disconnected:
		rt.mu.Lock()
		wasConnected := rt.connected
		rt.connected = false
		rt.lastDisconnectedAt = now
		if rt.state != "logged_out" && rt.state != "paused" && rt.state != "pairing" {
			rt.state = "reconnecting"
			rt.disconnectReason = "Socket disconnected; auto-reconnecting"
		}
		shouldHeal := rt.autoConnect && !rt.manualPause && rt.state != "logged_out" && rt.state != "pairing" && rt.device != nil && rt.device.ID != nil
		rt.mu.Unlock()

		if wasConnected {
			rt.mgr.archive.LogConnEvent(ctx, rt.id, "disconnected", "WebSocket dropped; watchdog healing")
		}
		rt.emitStatus()
		if shouldHeal {
			go rt.connectWithRetry("disconnected_event")
		}

	case *events.KeepAliveTimeout:
		rt.mu.Lock()
		rt.keepAliveFailures = v.ErrorCount
		if !v.LastSuccess.IsZero() {
			rt.lastKeepAliveAt = v.LastSuccess
		}
		shouldHeal := v.ErrorCount >= 2 && rt.autoConnect && !rt.manualPause
		rt.mu.Unlock()

		log.Printf("[whatsapp:%s] keepalive timeout #%d (last ok: %s)", rt.id, v.ErrorCount, v.LastSuccess.Format(time.RFC3339))
		if shouldHeal {
			rt.mgr.archive.LogConnEvent(ctx, rt.id, "keepalive_timeout", fmt.Sprintf("Forced reconnect after %d keepalive timeouts", v.ErrorCount))
			go rt.connectWithRetry("keepalive_timeout")
		}

	case *events.KeepAliveRestored:
		rt.mu.Lock()
		rt.keepAliveFailures = 0
		rt.lastKeepAliveAt = now
		rt.mu.Unlock()

	case *events.StreamReplaced:
		rt.mu.Lock()
		rt.connected = false
		rt.lastDisconnectedAt = now
		rt.disconnectReason = "Stream replaced by another instance"
		rt.state = "reconnecting"
		rt.mu.Unlock()
		rt.mgr.archive.LogConnEvent(ctx, rt.id, "stream_replaced", "Stream replaced; reconnecting after short delay")
		rt.emitStatus()
		go func() {
			time.Sleep(5 * time.Second)
			rt.connectWithRetry("stream_replaced")
		}()

	case *events.StreamError:
		rt.mu.Lock()
		rt.lastError = fmt.Sprintf("Stream error: %s", v.Code)
		rt.mu.Unlock()
		rt.mgr.archive.LogConnEvent(ctx, rt.id, "stream_error", fmt.Sprintf("Code %s", v.Code))

	case *events.ClientOutdated:
		rt.mu.Lock()
		rt.connected = false
		rt.state = "error"
		rt.disconnectReason = "WhatsApp Web protocol version outdated"
		rt.lastError = "WhatsApp server returned 405 ClientOutdated; attempting latest version refresh"
		rt.mu.Unlock()
		rt.mgr.archive.LogConnEvent(ctx, rt.id, "client_outdated", "Server returned 405; fetching latest WA Web version")
		rt.emitStatus()
		go func() {
			vctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
			defer cancel()
			if latestVer, err := whatsmeow.GetLatestVersion(vctx, &http.Client{Timeout: 5 * time.Second}); err == nil && latestVer != nil {
				store.SetWAVersion(*latestVer)
				rt.connectWithRetry("version_refreshed")
			}
		}()

	case *events.LoggedOut:
		reason := v.PermanentDisconnectDescription()
		if reason == "" {
			reason = fmt.Sprintf("Logged out from phone (code %d)", v.Reason)
		}
		rt.mu.Lock()
		rt.connected = false
		rt.loggedIn = false
		rt.state = "logged_out"
		rt.lastDisconnectedAt = now
		rt.disconnectReason = reason
		rt.lastError = reason
		_ = rt.resetSessionStoreLocked(ctx)
		rt.state = "logged_out"
		rt.mu.Unlock()

		_ = rt.mgr.archive.ClearAccountIdentity(ctx, rt.id)
		rt.mgr.archive.LogConnEvent(ctx, rt.id, "logged_out", reason)
		rt.mgr.broadcast(BridgeEvent{
			Type:      "logged_out",
			AccountID: rt.id,
			Detail:    reason,
		})
		rt.emitStatus()

	case *events.TemporaryBan:
		msg := fmt.Sprintf("Temporary ban (code %d, expires %s)", v.Code, v.Expire.String())
		rt.mu.Lock()
		rt.connected = false
		rt.state = "error"
		rt.disconnectReason = msg
		rt.lastError = msg
		rt.mu.Unlock()
		rt.mgr.archive.LogConnEvent(ctx, rt.id, "temporary_ban", msg)
		rt.emitStatus()

	case *events.ConnectFailure:
		desc := v.PermanentDisconnectDescription()
		if desc == "" {
			desc = fmt.Sprintf("Connect failure (%d: %s)", v.Reason, v.Message)
		}
		rt.mu.Lock()
		rt.connected = false
		rt.lastError = desc
		rt.disconnectReason = desc
		rt.mu.Unlock()
		rt.mgr.archive.LogConnEvent(ctx, rt.id, "connect_failure", desc)
		rt.emitStatus()

	case *events.Contact:
		if v.Action != nil {
			jidStr := v.JID.ToNonAD().String()
			phone := ""
			if v.JID.Server == types.DefaultUserServer {
				phone = v.JID.User
			}
			_ = rt.mgr.archive.UpsertContact(ctx, rt.id, jidStr, phone, v.Action.GetFullName(), "", "")
		}

	case *events.PushName:
		jidStr := v.JID.ToNonAD().String()
		phone := ""
		if v.JID.Server == types.DefaultUserServer {
			phone = v.JID.User
		} else if !v.JIDAlt.IsEmpty() && v.JIDAlt.Server == types.DefaultUserServer {
			phone = v.JIDAlt.User
		}
		_ = rt.mgr.archive.UpsertContact(ctx, rt.id, jidStr, phone, "", v.NewPushName, "")

	case *events.GroupInfo:
		if v.Name != nil && strings.TrimSpace(v.Name.Name) != "" {
			_ = rt.mgr.archive.UpsertChat(ctx, arch.UpsertChatInput{
				AccountID: rt.id,
				ChatJID:   v.JID.ToNonAD().String(),
				ChatType:  "group",
				Name:      v.Name.Name,
			})
		}

	case *events.Mute:
		if v.Action != nil {
			var mutedUntil int64
			if v.Action.GetMuted() {
				mutedUntil = v.Action.GetMuteEndTimestamp()
				if mutedUntil == 0 {
					mutedUntil = -1
				}
			}
			_ = rt.mgr.archive.SetChatMute(ctx, rt.id, v.JID.ToNonAD().String(), mutedUntil)
		}

	case *events.Archive:
		if v.Action != nil {
			_ = rt.mgr.archive.SetChatArchive(ctx, rt.id, v.JID.ToNonAD().String(), v.Action.GetArchived())
		}

	case *events.Pin:
		if v.Action != nil {
			_ = rt.mgr.archive.SetChatPin(ctx, rt.id, v.JID.ToNonAD().String(), v.Action.GetPinned())
		}

	case *events.MarkChatAsRead:
		if v.Action != nil {
			unread := 0
			if !v.Action.GetRead() {
				unread = 1
			}
			_ = rt.mgr.archive.SetChatUnread(ctx, rt.id, v.JID.ToNonAD().String(), unread)
		}

	case *events.HistorySync:
		rt.ingestHistorySync(ctx, v)

	case *events.Message:
		rt.ingestLiveMessage(ctx, v, true)
	}
}

func (rt *accountRuntime) ingestHistorySync(ctx context.Context, hs *events.HistorySync) {
	if hs == nil || hs.Data == nil {
		return
	}
	rt.mu.Lock()
	cli := rt.client
	rt.mu.Unlock()
	if cli == nil {
		return
	}

	// Capture pushnames from the history blob first.
	for _, pn := range hs.Data.GetPushnames() {
		if jid, err := types.ParseJID(pn.GetID()); err == nil {
			phone := ""
			if jid.Server == types.DefaultUserServer {
				phone = jid.User
			}
			_ = rt.mgr.archive.UpsertContact(ctx, rt.id, jid.ToNonAD().String(), phone, "", pn.GetPushname(), "")
		}
	}

	convs := hs.Data.GetConversations()
	totalMsgs := 0
	for _, conv := range convs {
		rawID := conv.GetID()
		if rawID == "" || rawID == "status@broadcast" {
			continue
		}
		chatJID, err := types.ParseJID(rawID)
		if err != nil {
			continue
		}
		canonicalJID := chatJID.ToNonAD().String()
		phone := ""
		if chatJID.Server == types.DefaultUserServer {
			phone = chatJID.User
		} else if pnStr := conv.GetPnJID(); pnStr != "" {
			if pnJID, err := types.ParseJID(pnStr); err == nil {
				phone = pnJID.User
			}
		}

		chatType := arch.InferChatType(canonicalJID)
		chatName := strings.TrimSpace(conv.GetName())
		if chatName == "" {
			chatName = strings.TrimSpace(conv.GetDisplayName())
		}
		if chatName == "" && chatType == "dm" {
			chatName = rt.lookupBestName(ctx, chatJID, phone)
		}
		unread := int(conv.GetUnreadCount())
		mutedUntil := int64(conv.GetMuteEndTime())
		archived := conv.GetArchived()
		pinned := conv.GetPinned() > 0
		lastTS := int64(conv.GetLastMsgTimestamp())
		if lastTS == 0 {
			lastTS = int64(conv.GetConversationTimestamp())
		}

		_ = rt.mgr.archive.UpsertChat(ctx, arch.UpsertChatInput{
			AccountID:   rt.id,
			ChatJID:     canonicalJID,
			ChatType:    chatType,
			Name:        chatName,
			Phone:       phone,
			UnreadCount: &unread,
			MutedUntil:  &mutedUntil,
			Archived:    &archived,
			Pinned:      &pinned,
			LastMsgTS:   lastTS,
		})

		for _, hmsg := range conv.GetMessages() {
			webMsg := hmsg.GetMessage()
			if webMsg == nil {
				continue
			}
			evt, err := cli.ParseWebMessage(chatJID, webMsg)
			if err != nil || evt == nil {
				continue
			}
			if rt.ingestLiveMessage(ctx, evt, false) {
				totalMsgs++
			}
		}
	}

	if len(convs) > 0 || totalMsgs > 0 {
		rt.mgr.archive.LogConnEvent(ctx, rt.id, "history_sync", fmt.Sprintf("Synced %d conversations (%d messages)", len(convs), totalMsgs))
		rt.emitStatus()
	}
}

func (rt *accountRuntime) ingestLiveMessage(ctx context.Context, evt *events.Message, live bool) bool {
	if evt == nil {
		return false
	}
	chatJID := evt.Info.Chat.ToNonAD()
	canonicalChat := chatJID.String()
	if canonicalChat == "" || canonicalChat == "status@broadcast" {
		return false
	}

	extracted := ExtractMessageContent(evt.Message)
	if extracted.Skip || strings.TrimSpace(extracted.Body) == "" {
		return false
	}

	senderJID := evt.Info.Sender.ToNonAD()
	senderPhone := ""
	if senderJID.Server == types.DefaultUserServer {
		senderPhone = senderJID.User
	} else if !evt.Info.SenderAlt.IsEmpty() && evt.Info.SenderAlt.Server == types.DefaultUserServer {
		senderPhone = evt.Info.SenderAlt.User
	}
	if evt.Info.PushName != "" && !evt.Info.IsFromMe {
		_ = rt.mgr.archive.UpsertContact(ctx, rt.id, senderJID.String(), senderPhone, "", evt.Info.PushName, "")
	}

	senderName := "Me"
	if !evt.Info.IsFromMe {
		senderName = rt.resolveSenderName(ctx, senderJID, evt.Info.SenderAlt.ToNonAD(), evt.Info.PushName, senderPhone)
	}

	chatType := arch.InferChatType(canonicalChat)
	chatPhone := ""
	if chatJID.Server == types.DefaultUserServer {
		chatPhone = chatJID.User
	} else if !evt.Info.RecipientAlt.IsEmpty() && evt.Info.RecipientAlt.Server == types.DefaultUserServer {
		chatPhone = evt.Info.RecipientAlt.User
	}
	chatName := ""
	if chatType == "dm" {
		if !evt.Info.IsFromMe {
			chatName = rt.resolveSenderName(ctx, chatJID, evt.Info.SenderAlt.ToNonAD(), evt.Info.PushName, chatPhone)
		} else {
			chatName = rt.lookupBestName(ctx, chatJID, chatPhone)
		}
		// If DM sender resolved to a raw numeric ID/LID but chat has a saved contact name, prefer chat name.
		if !evt.Info.IsFromMe && chatName != "" && (senderName == "" || senderName == senderJID.User || senderName == "+"+senderPhone) {
			senderName = chatName
		}
	} else if chatType == "group" {
		chatName = rt.resolveGroupName(ctx, chatJID)
	}

	msgID := string(evt.Info.ID)
	if extracted.TargetMsgID != "" && extracted.IsEdited {
		msgID = extracted.TargetMsgID
	}

	tsUnix := evt.Info.Timestamp.Unix()
	if tsUnix <= 0 {
		tsUnix = time.Now().Unix()
	}

	fromMe := evt.Info.IsFromMe
	_ = rt.mgr.archive.UpsertChat(ctx, arch.UpsertChatInput{
		AccountID:      rt.id,
		ChatJID:        canonicalChat,
		ChatType:       chatType,
		Name:           chatName,
		Phone:          chatPhone,
		LastMsgTS:      tsUnix,
		LastMsgPreview: extracted.Body,
		LastMsgFromMe:  &fromMe,
	})

	inserted, err := rt.mgr.archive.UpsertMessage(ctx, arch.MessageRecord{
		AccountID:        rt.id,
		ChatJID:          canonicalChat,
		MsgID:            msgID,
		SenderJID:        senderJID.String(),
		SenderName:       senderName,
		FromMe:           fromMe,
		MsgType:          extracted.MsgType,
		Body:             extracted.Body,
		QuotedID:         extracted.QuotedID,
		QuotedPreview:    extracted.QuotedPreview,
		TimestampUnix:    tsUnix,
		TimestampISO:     time.Unix(tsUnix, 0).UTC().Format(time.RFC3339),
		IsEdited:         extracted.IsEdited,
		MediaType:        extracted.MediaType,
		AudioDurationSec: int(extracted.AudioSeconds),
		AudioMime:        extracted.AudioMime,
		AudioIsPTT:       extracted.IsVoiceNote,
		AudioIsForwarded: extracted.IsForwarded,
	})
	if err != nil {
		log.Printf("[whatsapp:%s] store msg error: %v", rt.id, err)
		return false
	}

	// Download voice notes / audio messages locally so YourOS can run its 2-stage transcription pipeline.
	if extracted.MsgType == "audio" && extracted.AudioMsg != nil && chatType != "broadcast" && chatType != "newsletter" {
		recentEnough := live || time.Since(time.Unix(tsUnix, 0)) <= 7*24*time.Hour
		if recentEnough {
			policy, _, _ := rt.mgr.archive.GetChatPolicy(ctx, rt.id, canonicalChat)
			if policy != "block" {
				hasAudio, status := rt.mgr.archive.HasAudioOrTranscript(ctx, rt.id, canonicalChat, msgID)
				if !hasAudio && status != "done" {
					audioCopy := proto.Clone(extracted.AudioMsg).(*waE2E.AudioMessage)
					go rt.downloadVoiceNoteAsync(canonicalChat, msgID, tsUnix, int(extracted.AudioSeconds), extracted.AudioMime, audioCopy)
				}
			}
		}
	}

	if live && inserted {
		if !fromMe && extracted.MsgType != "reaction" {
			_ = rt.mgr.archive.IncrementChatUnread(ctx, rt.id, canonicalChat)
		} else if fromMe {
			// When the user replies from their phone, reset unread counter locally.
			_ = rt.mgr.archive.SetChatUnread(ctx, rt.id, canonicalChat, 0)
		}
		if extracted.MsgType != "reaction" && strings.TrimSpace(extracted.Body) != "" {
			policy, _, _ := rt.mgr.archive.GetChatPolicy(ctx, rt.id, canonicalChat)
			if policy != "block" {
				rt.mgr.broadcast(BridgeEvent{
					Type:      "message_received",
					AccountID: rt.id,
					Detail:    chatName,
					Payload: map[string]any{
						"account_id":     rt.id,
						"chat_jid":       canonicalChat,
						"chat_name":      chatName,
						"chat_type":      chatType,
						"msg_id":         msgID,
						"sender_jid":     senderJID.String(),
						"sender_name":    senderName,
						"from_me":        fromMe,
						"msg_type":       extracted.MsgType,
						"body":           extracted.Body,
						"quoted_preview": extracted.QuotedPreview,
						"timestamp_unix": tsUnix,
						"timestamp_iso":  time.Unix(tsUnix, 0).UTC().Format(time.RFC3339),
						"ai_policy":      policy,
					},
				})
			}
		}
		rt.mgr.notifyMessageThrottled(rt.id)
	}
	return inserted
}

func (rt *accountRuntime) downloadVoiceNoteAsync(chatJID, msgID string, tsUnix int64, durationSec int, mime string, audioMsg *waE2E.AudioMessage) {
	if audioMsg == nil {
		return
	}
	select {
	case rt.mgr.audioDlSem <- struct{}{}:
		defer func() { <-rt.mgr.audioDlSem }()
	case <-rt.mgr.ctx.Done():
		return
	}

	rt.mu.Lock()
	cli := rt.client
	rt.mu.Unlock()
	if cli == nil {
		return
	}

	dlCtx, cancel := context.WithTimeout(rt.mgr.ctx, 35*time.Second)
	defer cancel()

	raw, err := cli.Download(dlCtx, audioMsg)
	if err != nil || len(raw) == 0 {
		log.Printf("[whatsapp:%s] voice note download failed (%s): %v", rt.id, msgID, err)
		return
	}

	ext := audioExtFromMime(mime)
	t := time.Unix(tsUnix, 0).UTC()
	if tsUnix <= 0 {
		t = time.Now().UTC()
	}
	dir := filepath.Join(rt.mgr.dataDir, "audio", rt.id, t.Format("2006"), t.Format("01"), t.Format("02"))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		log.Printf("[whatsapp:%s] voice note mkdir failed: %v", rt.id, err)
		return
	}
	safeID := safeFileRe.ReplaceAllString(msgID, "_")
	if len(safeID) > 64 {
		safeID = safeID[:64]
	}
	if safeID == "" {
		safeID = fmt.Sprintf("vn_%d", tsUnix)
	}
	absPath := filepath.Join(dir, safeID+ext)
	tmpPath := absPath + ".tmp"
	if err := os.WriteFile(tmpPath, raw, 0o600); err != nil {
		log.Printf("[whatsapp:%s] voice note write failed: %v", rt.id, err)
		return
	}
	if err := os.Rename(tmpPath, absPath); err != nil {
		_ = os.Remove(tmpPath)
		log.Printf("[whatsapp:%s] voice note rename failed: %v", rt.id, err)
		return
	}

	vn, err := rt.mgr.archive.SetMessageAudio(context.Background(), rt.id, chatJID, msgID, absPath, durationSec, mime, "pending")
	if err != nil || vn == nil {
		log.Printf("[whatsapp:%s] voice note metadata save failed (%s): %v", rt.id, msgID, err)
		return
	}
	log.Printf("[whatsapp:%s] voice note archived (%s, %ds, %d bytes) -> %s", rt.id, msgID, durationSec, len(raw), absPath)

	rt.mgr.broadcast(BridgeEvent{
		Type:      "voice_note_ready",
		AccountID: rt.id,
		Detail:    fmt.Sprintf("%s (%ds)", vn.SenderName, vn.AudioDurationSec),
		Payload:   vn,
	})
}

func audioExtFromMime(mime string) string {
	m := strings.ToLower(strings.TrimSpace(mime))
	switch {
	case strings.Contains(m, "ogg") || strings.Contains(m, "opus"):
		return ".ogg"
	case strings.Contains(m, "mp4") || strings.Contains(m, "m4a") || strings.Contains(m, "aac"):
		return ".m4a"
	case strings.Contains(m, "mpeg") || strings.Contains(m, "mp3"):
		return ".mp3"
	case strings.Contains(m, "wav"):
		return ".wav"
	case strings.Contains(m, "webm"):
		return ".webm"
	default:
		return ".ogg"
	}
}

func (rt *accountRuntime) lookupBestName(ctx context.Context, jid types.JID, phone string) string {
	if n := rt.mgr.archive.ResolveContactName(ctx, rt.id, jid.ToNonAD().String()); n != "" {
		return n
	}
	rt.mu.Lock()
	dev := rt.device
	rt.mu.Unlock()
	if dev != nil && dev.Contacts != nil {
		if info, err := dev.Contacts.GetContact(ctx, jid.ToNonAD()); err == nil && info.Found {
			if n := firstStr(info.FullName, info.BusinessName, info.PushName, info.FirstName); n != "" {
				_ = rt.mgr.archive.UpsertContact(ctx, rt.id, jid.ToNonAD().String(), phone, info.FullName, info.PushName, info.BusinessName)
				return n
			}
		}
	}
	return phone
}

func (rt *accountRuntime) resolveSenderName(ctx context.Context, jid types.JID, altJID types.JID, pushName, phone string) string {
	if n := rt.lookupBestName(ctx, jid, phone); n != "" && n != phone {
		return n
	}
	if !altJID.IsEmpty() {
		if n := rt.lookupBestName(ctx, altJID, phone); n != "" && n != phone {
			return n
		}
	}
	if phone != "" {
		if n := rt.mgr.archive.ResolveContactNameByPhone(ctx, rt.id, phone); n != "" {
			return n
		}
	}
	if strings.TrimSpace(pushName) != "" {
		return strings.TrimSpace(pushName)
	}
	if phone != "" {
		return "+" + phone
	}
	return jid.User
}

func (rt *accountRuntime) resolveGroupName(ctx context.Context, jid types.JID) string {
	rt.mu.Lock()
	cli := rt.client
	connected := rt.connected
	rt.mu.Unlock()
	if !connected || cli == nil {
		return ""
	}
	// Only query WhatsApp for group metadata if we don't already have a name in archive.
	chats, err := rt.mgr.archive.ListChats(ctx, arch.ListChatsFilter{
		AccountID:       rt.id,
		Query:           jid.ToNonAD().String(),
		IncludeMuted:    true,
		IncludeArchived: true,
		IncludeBlocked:  true,
		Limit:           1,
	})
	if err == nil && len(chats) == 1 && chats[0].ChatJID == jid.ToNonAD().String() && chats[0].Name != "" && chats[0].Name != jid.User && chats[0].Name != chats[0].ChatJID {
		return chats[0].Name
	}
	gctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	info, err := cli.GetGroupInfo(gctx, jid.ToNonAD())
	if err == nil && info != nil && strings.TrimSpace(info.Name) != "" {
		return strings.TrimSpace(info.Name)
	}
	return ""
}

func fmtTimeOrEmpty(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func firstStr(vals ...string) string {
	for _, v := range vals {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

func last4(s string) string {
	if len(s) <= 4 {
		return s
	}
	return s[len(s)-4:]
}

func boolPtr(b bool) *bool {
	return &b
}
