package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"
	"time"
)

type internalErrorPayload struct {
	Layer     string         `json:"layer"`
	Service   string         `json:"service"`
	Severity  string         `json:"severity"`
	Category  string         `json:"category"`
	ErrorName string         `json:"error_name"`
	Message   string         `json:"message"`
	Stack     string         `json:"stack"`
	Route     string         `json:"route"`
	Context   map[string]any `json:"context,omitempty"`
}

func loadInternalStreamToken() string {
	candidates := []string{
		os.Getenv("YOUROS_CORTEX_CONFIG"),
	}
	if cwd, err := os.Getwd(); err == nil {
		candidates = append(candidates, filepath.Join(cwd, "data", "realtime_cortex_config.json"))
	}
	if exe, err := os.Executable(); err == nil {
		candidates = append(candidates, filepath.Join(filepath.Dir(exe), "..", "..", "data", "realtime_cortex_config.json"))
	}
	for _, p := range candidates {
		if p == "" {
			continue
		}
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		var cfg struct {
			InternalStreamToken string `json:"internal_stream_token"`
		}
		if json.Unmarshal(raw, &cfg) == nil && strings.TrimSpace(cfg.InternalStreamToken) != "" {
			return strings.TrimSpace(cfg.InternalStreamToken)
		}
	}
	return ""
}

// ReportErrorAsync posts structured Go bridge panics and runtime errors to the Bun Error Tracker loopback endpoint.
func ReportErrorAsync(severity, category, errName, message, stack, route string, ctx map[string]any) {
	go func() {
		token := loadInternalStreamToken()
		if token == "" {
			return
		}
		endpoint := strings.TrimSpace(os.Getenv("YOUROS_ERROR_INGEST_URL"))
		if endpoint == "" {
			endpoint = "http://127.0.0.1:4310/api/internal/error-ingest"
		}
		payload := internalErrorPayload{
			Layer:     "sidecar",
			Service:   "whatsapp-bridge",
			Severity:  severity,
			Category:  category,
			ErrorName: errName,
			Message:   message,
			Stack:     stack,
			Route:     route,
			Context:   ctx,
		}
		body, err := json.Marshal(payload)
		if err != nil {
			return
		}
		req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		client := &http.Client{Timeout: 4 * time.Second}
		resp, err := client.Do(req)
		if err != nil {
			return
		}
		_ = resp.Body.Close()
	}()
}

func (s *Server) serveWithRecovery(w http.ResponseWriter, r *http.Request) {
	defer func() {
		if rec := recover(); rec != nil {
			stack := string(debug.Stack())
			msg := fmt.Sprintf("HTTP handler panic on %s %s: %v", r.Method, r.URL.Path, rec)
			log.Printf("[whatsapp] panic: %s\n%s", msg, stack)
			ReportErrorAsync("fatal", "go_panic", "GoPanic", msg, stack, r.Method+" "+r.URL.Path, map[string]any{
				"remote_addr": r.RemoteAddr,
			})
			writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "internal bridge error"})
		}
	}()
	s.mux.ServeHTTP(w, r)
}
