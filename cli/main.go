package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"
)

// ─── Config ───────────────────────────────────────────────────────────────────

type Config struct {
	Server string `json:"server"`
	APIKey string `json:"api_key"`
}

func configPath() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "nullbox", "config.json")
}

func loadConfig() Config {
	data, err := os.ReadFile(configPath())
	if err != nil {
		return Config{Server: "https://nullbox.example.com"}
	}
	var cfg Config
	json.Unmarshal(data, &cfg)
	return cfg
}

func saveConfig(cfg Config) error {
	dir := filepath.Dir(configPath())
	os.MkdirAll(dir, 0700)
	data, _ := json.MarshalIndent(cfg, "", "  ")
	return os.WriteFile(configPath(), data, 0600)
}

// ─── API Types ────────────────────────────────────────────────────────────────

type UploadInitRequest struct {
	FilenameEnc   string `json:"filenameEnc"`
	SizeBytes     int64  `json:"sizeBytes"`
	MimeHash      string `json:"mimeHash"`
	DownloadLimit int    `json:"downloadLimit"`
	ExpiryDays    int    `json:"expiryDays"`
	PasswordHash  string `json:"passwordHash,omitempty"`
}

type UploadInitResponse struct {
	FileID     string `json:"fileId"`
	UploadURL  string `json:"uploadUrl"`
	UploadToken string `json:"uploadToken"`
	OwnerToken string `json:"ownerToken"`
	CanaryURL  string `json:"canaryUrl"`
}

// ─── Crypto ───────────────────────────────────────────────────────────────────

func generateKey() ([]byte, error) {
	key := make([]byte, 32)
	_, err := rand.Read(key)
	return key, err
}

func encryptData(data []byte, key []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	iv := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(iv); err != nil {
		return nil, err
	}
	ciphertext := gcm.Seal(nil, iv, data, nil)
	combined := append(iv, ciphertext...)
	return combined, nil
}

func encryptString(s string, key []byte) (string, error) {
	encrypted, err := encryptData([]byte(s), key)
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(encrypted), nil
}

func sha256Hex(s string) string {
	h := sha256.Sum256([]byte(s))
	return fmt.Sprintf("%x", h)
}

func keyToBase64(key []byte) string {
	return base64.RawURLEncoding.EncodeToString(key)
}

// ─── HTTP helpers ──────────────────────────────────────────────────────────────

func apiPost(server, path, apiKey string, payload interface{}) (*http.Response, error) {
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequest("POST", server+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}
	return http.DefaultClient.Do(req)
}

func putToS3(uploadURL string, data []byte) error {
	req, err := http.NewRequest("PUT", uploadURL, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	req.ContentLength = int64(len(data))

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("S3 upload failed: HTTP %d", resp.StatusCode)
	}
	return nil
}

// ─── Commands ─────────────────────────────────────────────────────────────────

var rootCmd = &cobra.Command{
	Use:   "nullbox",
	Short: "Zero-knowledge file sharing CLI",
}

var uploadCmd = &cobra.Command{
	Use:   "upload <file>",
	Short: "Encrypt and upload a file",
	Args:  cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		cfg := loadConfig()
		filePath := args[0]

		downloads, _ := cmd.Flags().GetInt("downloads")
		days, _ := cmd.Flags().GetInt("days")
		password, _ := cmd.Flags().GetString("password")
		outputJSON, _ := cmd.Flags().GetBool("json")

		// Read file
		fileData, err := os.ReadFile(filePath)
		if err != nil {
			return fmt.Errorf("cannot read file: %w", err)
		}

		filename := filepath.Base(filePath)

		if !outputJSON {
			fmt.Fprintf(os.Stderr, "→ Encrypting %s (%d bytes)...\n", filename, len(fileData))
		}

		// Generate key & encrypt
		key, err := generateKey()
		if err != nil {
			return fmt.Errorf("key generation failed: %w", err)
		}

		encryptedData, err := encryptData(fileData, key)
		if err != nil {
			return fmt.Errorf("encryption failed: %w", err)
		}

		filenameEnc, err := encryptString(filename, key)
		if err != nil {
			return fmt.Errorf("filename encryption failed: %w", err)
		}

		mimeHash := sha256Hex("application/octet-stream")

		// Hash password if provided
		var passwordHash string
		if password != "" {
			passwordHash = sha256Hex(password)
		}

		// Init upload
		if !outputJSON {
			fmt.Fprintf(os.Stderr, "→ Initializing upload...\n")
		}

		initReq := UploadInitRequest{
			FilenameEnc:   filenameEnc,
			SizeBytes:     int64(len(encryptedData)),
			MimeHash:      mimeHash,
			DownloadLimit: downloads,
			ExpiryDays:    days,
			PasswordHash:  passwordHash,
		}

		resp, err := apiPost(cfg.Server, "/api/v1/upload/init", cfg.APIKey, initReq)
		if err != nil {
			return fmt.Errorf("init request failed: %w", err)
		}
		defer resp.Body.Close()

		if resp.StatusCode != 201 {
			body, _ := io.ReadAll(resp.Body)
			return fmt.Errorf("init failed (HTTP %d): %s", resp.StatusCode, string(body))
		}

		var initData UploadInitResponse
		if err := json.NewDecoder(resp.Body).Decode(&initData); err != nil {
			return fmt.Errorf("invalid response: %w", err)
		}

		// Upload to S3
		if !outputJSON {
			fmt.Fprintf(os.Stderr, "→ Uploading to storage...\n")
		}

		if err := putToS3(initData.UploadURL, encryptedData); err != nil {
			return fmt.Errorf("S3 upload failed: %w", err)
		}

		// Complete upload
		completeResp, err := apiPost(cfg.Server, "/api/v1/upload/complete", cfg.APIKey, map[string]string{
			"uploadToken": initData.UploadToken,
			"fileId":      initData.FileID,
		})
		if err != nil {
			return fmt.Errorf("complete request failed: %w", err)
		}
		defer completeResp.Body.Close()

		if completeResp.StatusCode != 200 {
			return fmt.Errorf("upload completion failed (HTTP %d)", completeResp.StatusCode)
		}

		// Build share URL
		shareURL := fmt.Sprintf("%s/d/%s#%s", cfg.Server, initData.FileID, keyToBase64(key))

		if outputJSON {
			out, _ := json.Marshal(map[string]string{
				"url":        shareURL,
				"fileId":     initData.FileID,
				"ownerToken": initData.OwnerToken,
			})
			fmt.Println(string(out))
		} else {
			fmt.Fprintf(os.Stderr, "✓ Done!\n\n")
			fmt.Println(shareURL)
			fmt.Fprintf(os.Stderr, "\nOwner token (save for revocation):\n%s\n", initData.OwnerToken)
		}

		return nil
	},
}

var infoCmd = &cobra.Command{
	Use:   "info <url>",
	Short: "Get file info from a nullbox link",
	Args:  cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		cfg := loadConfig()
		rawURL := args[0]

		// Extract fileId from URL
		parts := strings.Split(strings.Split(rawURL, "#")[0], "/d/")
		if len(parts) < 2 {
			return fmt.Errorf("invalid nullbox URL")
		}
		fileID := parts[1]

		resp, err := http.Get(cfg.Server + "/api/v1/file/" + fileID)
		if err != nil {
			return err
		}
		defer resp.Body.Close()

		var info map[string]interface{}
		json.NewDecoder(resp.Body).Decode(&info)

		out, _ := json.MarshalIndent(info, "", "  ")
		fmt.Println(string(out))
		return nil
	},
}

var revokeCmd = &cobra.Command{
	Use:   "revoke <fileId> <ownerToken>",
	Short: "Revoke and delete a file",
	Args:  cobra.ExactArgs(2),
	RunE: func(cmd *cobra.Command, args []string) error {
		cfg := loadConfig()
		fileID := args[0]
		ownerToken := args[1]

		resp, err := apiPost(cfg.Server, "/api/v1/file/"+fileID+"/revoke", cfg.APIKey, map[string]string{
			"ownerToken": ownerToken,
		})
		if err != nil {
			return err
		}
		defer resp.Body.Close()

		if resp.StatusCode == 200 {
			fmt.Println("✓ File revoked and deleted.")
		} else {
			body, _ := io.ReadAll(resp.Body)
			return fmt.Errorf("revoke failed (HTTP %d): %s", resp.StatusCode, string(body))
		}
		return nil
	},
}

var configCmd = &cobra.Command{
	Use:   "config <key> <value>",
	Short: "Set configuration (server, apikey)",
	Args:  cobra.ExactArgs(2),
	RunE: func(cmd *cobra.Command, args []string) error {
		cfg := loadConfig()
		switch args[0] {
		case "server":
			cfg.Server = strings.TrimRight(args[1], "/")
		case "apikey":
			cfg.APIKey = args[1]
		default:
			return fmt.Errorf("unknown key: %s (valid: server, apikey)", args[0])
		}
		if err := saveConfig(cfg); err != nil {
			return err
		}
		fmt.Printf("✓ %s set\n", args[0])
		return nil
	},
}

// ─── Main ─────────────────────────────────────────────────────────────────────

func init() {
	uploadCmd.Flags().IntP("downloads", "d", 5, "Max download count (0 = unlimited)")
	uploadCmd.Flags().IntP("days", "e", 7, "Expiry in days")
	uploadCmd.Flags().StringP("password", "p", "", "Password protect the file")
	uploadCmd.Flags().Bool("json", false, "Output JSON (for scripting)")

	rootCmd.AddCommand(uploadCmd)
	rootCmd.AddCommand(infoCmd)
	rootCmd.AddCommand(revokeCmd)
	rootCmd.AddCommand(configCmd)
}

func main() {
	if err := rootCmd.Execute(); err != nil {
		os.Exit(1)
	}
}
