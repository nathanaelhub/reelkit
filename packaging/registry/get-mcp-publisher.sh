#!/usr/bin/env bash
# Downloads the MCP Registry's publishing tool (mcp-publisher) at a pinned version for this runner, checks it against
# the release's checksums and leaves it at ./mcp-publisher. Used by the ci and registry workflows.
set -euo pipefail
VERSION=1.8.21
case "$(uname -s)" in Linux) os=linux ;; Darwin) os=darwin ;; *) echo "unsupported system $(uname -s)" >&2; exit 1 ;; esac
case "$(uname -m)" in x86_64|amd64) arch=amd64 ;; arm64|aarch64) arch=arm64 ;; *) echo "unsupported cpu $(uname -m)" >&2; exit 1 ;; esac
file="mcp-publisher_${os}_${arch}.tar.gz"
tmp="$(mktemp -d)"
gh release download "v$VERSION" -R modelcontextprotocol/registry -D "$tmp" -p "$file" -p "registry_${VERSION}_checksums.txt"
(cd "$tmp" && grep " $file\$" "registry_${VERSION}_checksums.txt" | shasum -a 256 -c -)
tar -xzf "$tmp/$file" -C . mcp-publisher
rm -rf "$tmp"
./mcp-publisher --help >/dev/null
echo "mcp-publisher $VERSION ($os-$arch) ready"
