package api

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"youros/whatsapp-bridge/internal/bridge"
	arch "youros/whatsapp-bridge/internal/store"
)

type Server struct {
	mgr       *bridge.Manager
	archive   *arch.Archive
	token     string
	startedAt time.Time
	mux       *http.ServeMux
}

func LoadOrCreateToken(tokenPath string) (string, error) {
	if raw, err := os.ReadFile(tokenPath); err == nil {
		if t := strings.TrimSpace(string(raw)); len(t) >= 32 {
			return t, nil
		}
	}
	if err := os.MkdirAll(filepath.Dir(tokenPath), 0o700); err != nil {
		return "", err
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	tok := hex.EncodeToString(buf)
	if err := os.WriteFile(tokenPath, []byte(tok+"\n"), 0o600); err != nil {
		return "", err
	}
	return tok, nil
}

func NewServer(mgr *bridge.Manager, archive *arch.Archive, token string) *Server {
	s := &Server{
		mgr:       mgr,
		archive:   archive,
		token:     token,
		startedAt: time.Now(),
		mux:       http.NewServeMux(),
	}
	s.routes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.serveWithRecovery(w, r)
}

func (s *Server) routes() {
	s.mux.HandleFunc("/health", s.handleHealth)
	s.mux.HandleFunc("/accounts", s.requireAuth(s.handleAccounts))
	s.mux.HandleFunc("/accounts/", s.requireAuth(s.handleAccountAction))
	s.mux.HandleFunc("/chats", s.requireAuth(s.handleChats))
	s.mux.HandleFunc("/chats/policy", s.requireAuth(s.handleChatPolicy))
	s.mux.HandleFunc("/messages", s.requireAuth(s.handleMessages))
	s.mux.HandleFunc("/messages/transcript", s.requireAuth(s.handleMessageTranscript))
	s.mux.HandleFunc("/voice-notes", s.requireAuth(s.handleVoiceNotes))
	s.mux.HandleFunc("/search", s.requireAuth(s.handleSearch))
	s.mux.HandleFunc("/digest", s.requireAuth(s.handleDigest))
	s.mux.HandleFunc("/events/log", s.requireAuth(s.handleConnLog))
	s.mux.HandleFunc("/events", s.requireAuth(s.handleSSE))
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		auth := strings.TrimSpace(r.Header.Get("Authorization"))
		got := ""
		if strings.HasPrefix(auth, "Bearer ") {
			got = strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
		}
		if got == "" {
			got = strings.TrimSpace(r.URL.Query().Get("token"))
		}
		if len(got) != len(s.token) || subtle.ConstantTimeCompare([]byte(got), []byte(s.token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
			return
		}
		next(w, r)
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	snaps, _ := s.mgr.ListAccountSnapshots(r.Context())
	type healthAcc struct {
		ID             string `json:"id"`
		Label          string `json:"label"`
		State          string `json:"state"`
		Connected      bool   `json:"connected"`
		NeedsReconnect bool   `json:"needs_reconnect"`
	}
	accs := make([]healthAcc, 0, len(snaps))
	connectedCount := 0
	for _, a := range snaps {
		if a.Connected {
			connectedCount++
		}
		accs = append(accs, healthAcc{
			ID:             a.ID,
			Label:          a.Label,
			State:          a.State,
			Connected:      a.Connected,
			NeedsReconnect: a.NeedsReconnect,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":              true,
		"read_only":       true,
		"pid":             os.Getpid(),
		"uptime_seconds":  int64(time.Since(s.startedAt).Seconds()),
		"connected_count": connectedCount,
		"accounts":        accs,
	})
}

func (s *Server) handleAccounts(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	snaps, err := s.mgr.ListAccountSnapshots(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	eventsLog, _ := s.archive.RecentConnEvents(r.Context(), "all", 25)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"read_only":      true,
		"pid":            os.Getpid(),
		"uptime_seconds": int64(time.Since(s.startedAt).Seconds()),
		"accounts":       snaps,
		"recent_events":  eventsLog,
	})
}

func (s *Server) handleAccountAction(w http.ResponseWriter, r *http.Request) {
	trimmed := strings.TrimPrefix(r.URL.Path, "/accounts/")
	parts := strings.Split(strings.Trim(trimmed, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "missing account id"})
		return
	}
	accountID := parts[0]
	action := strings.Join(parts[1:], "/")

	switch {
	case action == "" && r.Method == http.MethodPatch:
		var body struct {
			Label       *string `json:"label"`
			PhoneHint   *string `json:"phone_hint"`
			AutoConnect *bool   `json:"auto_connect"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid json"})
			return
		}
		snap, err := s.mgr.UpdateAccount(r.Context(), accountID, body.Label, body.PhoneHint, body.AutoConnect)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "account": snap})

	case action == "pair/qr" && r.Method == http.MethodPost:
		snap, err := s.mgr.StartQRPairing(r.Context(), accountID)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "account": snap})

	case action == "pair/phone" && r.Method == http.MethodPost:
		var body struct {
			Phone string `json:"phone"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid json"})
			return
		}
		snap, err := s.mgr.StartPhonePairing(r.Context(), accountID, body.Phone)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "account": snap})

	case action == "pair/cancel" && r.Method == http.MethodPost:
		snap, err := s.mgr.CancelPairing(r.Context(), accountID)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "account": snap})

	case action == "reconnect" && r.Method == http.MethodPost:
		snap, err := s.mgr.Reconnect(r.Context(), accountID)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "account": snap})

	case action == "disconnect" && r.Method == http.MethodPost:
		snap, err := s.mgr.Disconnect(r.Context(), accountID)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "account": snap})

	case action == "logout" && r.Method == http.MethodPost:
		var body struct {
			WipeArchive bool `json:"wipe_archive"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		snap, err := s.mgr.Logout(r.Context(), accountID, body.WipeArchive)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "account": snap})

	default:
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "unknown account action"})
	}
}

func (s *Server) handleChats(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	q := r.URL.Query()
	chats, err := s.archive.ListChats(r.Context(), arch.ListChatsFilter{
		AccountID:       q.Get("account"),
		Query:           q.Get("q"),
		ChatType:        q.Get("type"),
		Policy:          q.Get("policy"),
		UnreadOnly:      q.Get("unread_only") == "1" || q.Get("unread_only") == "true",
		IncludeMuted:    q.Get("include_muted") == "1" || q.Get("include_muted") == "true",
		IncludeArchived: q.Get("include_archived") == "1" || q.Get("include_archived") == "true",
		IncludeBlocked:  q.Get("include_blocked") == "1" || q.Get("include_blocked") == "true",
		Limit:           parseIntDefault(q.Get("limit"), 60),
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	if chats == nil {
		chats = []arch.ChatRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "count": len(chats), "chats": chats})
}

func (s *Server) handleChatPolicy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch && r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	var body struct {
		AccountID string `json:"account_id"`
		ChatJID   string `json:"chat_jid"`
		AIPolicy  string `json:"ai_policy"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid json"})
		return
	}
	if err := s.archive.SetChatAIPolicy(r.Context(), body.AccountID, body.ChatJID, body.AIPolicy); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleMessages(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	q := r.URL.Query()
	chatJID := strings.TrimSpace(q.Get("chat_jid"))
	if chatJID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "chat_jid is required"})
		return
	}
	msgs, err := s.archive.GetMessages(
		r.Context(),
		q.Get("account"),
		chatJID,
		parseIntDefault(q.Get("limit"), 50),
		parseIntDefault(q.Get("since_hours"), 0),
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	if msgs == nil {
		msgs = []arch.MessageRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "count": len(msgs), "messages": msgs})
}

func (s *Server) handleVoiceNotes(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	q := r.URL.Query()
	notes, err := s.archive.ListVoiceNotes(
		r.Context(),
		q.Get("status"),
		q.Get("account"),
		parseIntDefault(q.Get("limit"), 40),
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	if notes == nil {
		notes = []arch.VoiceNoteRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "count": len(notes), "voice_notes": notes})
}

func (s *Server) handleMessageTranscript(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodPatch {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	var body struct {
		AccountID          string `json:"account_id"`
		ChatJID            string `json:"chat_jid"`
		MsgID              string `json:"msg_id"`
		Status             string `json:"status"`
		TranscriptEn       string `json:"transcript_en"`
		TranscriptVerbatim string `json:"transcript_verbatim"`
		RecordingID        string `json:"recording_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid json"})
		return
	}
	vn, err := s.archive.UpdateMessageTranscript(
		r.Context(),
		strings.TrimSpace(body.AccountID),
		strings.TrimSpace(body.ChatJID),
		strings.TrimSpace(body.MsgID),
		strings.TrimSpace(body.Status),
		body.TranscriptEn,
		body.TranscriptVerbatim,
		strings.TrimSpace(body.RecordingID),
	)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	if body.Status == "done" {
		s.mgr.BroadcastEvent(bridge.BridgeEvent{
			Type:      "voice_note_transcribed",
			AccountID: vn.AccountID,
			Detail:    fmt.Sprintf("%s (%ds)", vn.SenderName, vn.AudioDurationSec),
			Payload:   vn,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "voice_note": vn})
}

func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	q := r.URL.Query()
	msgs, err := s.archive.SearchMessages(
		r.Context(),
		q.Get("q"),
		q.Get("account"),
		q.Get("chat_jid"),
		parseIntDefault(q.Get("limit"), 30),
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	if msgs == nil {
		msgs = []arch.MessageRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "count": len(msgs), "messages": msgs})
}

func (s *Server) handleDigest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	q := r.URL.Query()
	digest, err := s.archive.GetDigest(
		r.Context(),
		q.Get("account"),
		parseIntDefault(q.Get("since_hours"), 24),
		q.Get("unread_only") == "1" || q.Get("unread_only") == "true",
		q.Get("include_muted") == "1" || q.Get("include_muted") == "true",
		parseIntDefault(q.Get("max_chats"), 25),
		parseIntDefault(q.Get("messages_per_chat"), 10),
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	if digest == nil {
		digest = []arch.DigestChat{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "chat_count": len(digest), "digest": digest})
}

func (s *Server) handleConnLog(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	eventsLog, err := s.archive.RecentConnEvents(r.Context(), q.Get("account"), parseIntDefault(q.Get("limit"), 30))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	if eventsLog == nil {
		eventsLog = []arch.ConnEventRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "events": eventsLog})
}

func (s *Server) handleSSE(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	ch, unsub := s.mgr.Subscribe()
	defer unsub()

	// Send initial snapshot immediately.
	snaps, _ := s.mgr.ListAccountSnapshots(context.Background())
	helloBytes, _ := json.Marshal(map[string]any{
		"type":      "hello",
		"accounts":  snaps,
		"timestamp": time.Now().UTC().Format(time.RFC3339),
	})
	fmt.Fprintf(w, "retry: 1500\nevent: whatsapp\ndata: %s\n\n", helloBytes)
	flusher.Flush()

	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			fmt.Fprint(w, ": ping\n\n")
			flusher.Flush()
		case ev := <-ch:
			b, err := json.Marshal(ev)
			if err != nil {
				continue
			}
			fmt.Fprintf(w, "event: whatsapp\ndata: %s\n\n", b)
			flusher.Flush()
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func parseIntDefault(raw string, def int) int {
	if raw == "" {
		return def
	}
	n, err := strconv.Atoi(raw)
	if err != nil {
		return def
	}
	return n
}
