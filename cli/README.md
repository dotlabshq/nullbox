# nullbox CLI

Zero-knowledge file sharing from the terminal.

## Install

```bash
# Build from source
cd cli
go build -o nullbox .
sudo mv nullbox /usr/local/bin/

# Or with go install
go install github.com/dotlabshq/nullbox-cli@latest
```

## Usage

```bash
# Configure server
nullbox config server https://your.nullbox.domain

# Upload a file (defaults: 5 downloads, 7 days)
nullbox upload report.pdf

# Custom limits
nullbox upload secret.zip --downloads 1 --days 3

# Password protected
nullbox upload keys.txt --password "my passphrase"

# Unlimited downloads
nullbox upload public.pdf --downloads 0 --days 30

# JSON output (for scripting/CI)
nullbox upload artifact.tar.gz --json
# → {"url":"https://...","fileId":"...","ownerToken":"..."}

# Get file info
nullbox info https://your.nullbox.domain/d/abc123#KEY

# Revoke a file
nullbox revoke <fileId> <ownerToken>
```

## CI/CD Example

```bash
# In GitHub Actions
URL=$(nullbox upload dist.tar.gz --json | jq -r .url)
echo "Download: $URL"
```
