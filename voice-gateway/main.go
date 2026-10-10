package main

import (
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"
)

// ecsLogger writes ECS-compatible ndJSON, as every platform service does.
func ecsLogger() *slog.Logger {
	handler := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) > 0 {
				return a
			}
			switch a.Key {
			case slog.TimeKey:
				a.Key = "@timestamp"
			case slog.LevelKey:
				return slog.String("log.level", strings.ToLower(a.Value.String()))
			case slog.MessageKey:
				a.Key = "message"
			}
			return a
		},
	})
	return slog.New(handler).With("ecs.version", "1.6.0", "service.name", "voice-gateway")
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func loadConfig() (Config, error) {
	origin := os.Getenv("GATEWAY_ORIGIN")
	if origin == "" {
		return Config{}, errors.New("GATEWAY_ORIGIN must be set, e.g. https://mtls.example.org")
	}
	cert, err := tls.LoadX509KeyPair(env("GATEWAY_CERT", "/certs/tls.crt"), env("GATEWAY_KEY", "/certs/tls.key"))
	if err != nil {
		return Config{}, fmt.Errorf("gateway certificate: %w", err)
	}
	bundle, err := os.ReadFile(env("GATEWAY_MURMUR_CA", "/trust/ca-cert.pem"))
	if err != nil {
		return Config{}, fmt.Errorf("Murmur's CA: %w", err)
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(bundle) {
		return Config{}, errors.New("no certificates in Murmur's CA bundle")
	}
	name := os.Getenv("GATEWAY_MURMUR_NAME")
	if name == "" {
		return Config{}, errors.New("GATEWAY_MURMUR_NAME must be set to the name on Murmur's certificate")
	}
	return Config{
		Origin:          origin,
		TraefikIdentity: env("GATEWAY_TRAEFIK_IDENTITY", "traefik.traefik-system.serviceaccount.identity.linkerd.cluster.local"),
		MurmurAddr:      env("GATEWAY_MURMUR_ADDR", "murmur.app-mumble.svc.cluster.local:64738"),
		MurmurTLS: &tls.Config{
			MinVersion:   tls.VersionTLS12,
			ServerName:   name,
			RootCAs:      roots,
			Certificates: []tls.Certificate{cert},
		},
	}, nil
}

func newMux(gateway http.Handler) *http.ServeMux {
	mux := http.NewServeMux()
	mux.Handle("GET /ws", gateway)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	return mux
}

func main() {
	log := ecsLogger()
	cfg, err := loadConfig()
	if err != nil {
		log.Error("cannot start", "error", err.Error())
		os.Exit(1)
	}
	gateway, err := NewGateway(cfg, log)
	if err != nil {
		log.Error("cannot start", "error", err.Error())
		os.Exit(1)
	}
	server := &http.Server{
		Addr:              env("GATEWAY_LISTEN", ":8080"),
		Handler:           newMux(gateway),
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Info("voice gateway listening", "addr", server.Addr, "murmur", cfg.MurmurAddr)
	if err := server.ListenAndServe(); err != nil {
		log.Error("stopped", "error", err.Error())
		os.Exit(1)
	}
}
