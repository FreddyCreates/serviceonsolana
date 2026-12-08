#!/usr/bin/env bash
set -euo pipefail
# Ubuntu 24.04 x86_64; official versioned releases matching the repository crates.
mkdir -p "$HOME/.local/bin"
curl --fail --silent --show-error --location https://release.anza.xyz/v2.1.0/install -o "$RUNNER_TEMP/agave-install.sh"
bash "$RUNNER_TEMP/agave-install.sh"
curl --fail --silent --show-error --location https://github.com/otter-sec/anchor/releases/download/v0.31.1/anchor-0.31.1-x86_64-unknown-linux-gnu -o "$HOME/.local/bin/anchor"
chmod 0755 "$HOME/.local/bin/anchor"
export PATH="$HOME/.local/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
anchor --version | grep -F '0.31.1'
solana --version | grep -F '2.1.0'
printf '%s\n' "$HOME/.local/bin" "$HOME/.local/share/solana/install/active_release/bin" >> "$GITHUB_PATH"
