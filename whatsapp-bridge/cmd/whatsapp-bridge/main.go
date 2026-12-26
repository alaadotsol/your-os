package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"youros/whatsapp-bridge/internal/api"
	"youros/whatsapp-bridge/internal/bridge"
	"youros/whatsapp-bridge/internal/store"
)

func main() {
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)

	addr := os.Getenv("WHATSAPP_BRIDGE_ADDR")
	if addr == "" {
		addr = "127.0.0.1:4312"
	}

	dataDir := os.Getenv("WHATSAPP_DATA_DIR")
	if dataDir == "" {
		cwd, _ := os.Getwd()
		dataDir = filepath.Join(cwd, "data", "whatsapp")
	}

	archivePath := filepath.Join(dataDir, "archive.db")
	tokenPath := filepath.Join(dataDir, "bridge.token")

	token, err := api.LoadOrCreateToken(tokenPath)
	if err != nil {
		log.Fatalf("[whatsapp] failed to load/create bridge token: %v", err)
	}

	archive, err := store.OpenArchive(archivePath)
	if err != nil {
		log.Fatalf("[whatsapp] failed to open archive db: %v", err)
	}
	defer archive.Close()

	mgr, err := bridge.NewManager(dataDir, archive)
	if err != nil {
		log.Fatalf("[whatsapp] failed to initialize manager: %v", err)
	}

	srv := api.NewServer(mgr, archive, token)
	httpSrv := &http.Server{
		Addr:              addr,
		Handler:           srv,
		ReadHeaderTimeout: 10 * time.Second,
	}

	mgr.Start()

	go func() {
		log.Printf("[whatsapp] local read-only bridge listening on http://%s (data: %s)", addr, dataDir)
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("[whatsapp] http server failed: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	sig := <-sigCh
	log.Printf("[whatsapp] received %s, shutting down cleanly...", sig)

	shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutCtx)
	mgr.Stop()
	log.Printf("[whatsapp] shutdown complete")
}
