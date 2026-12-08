#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Resolve on the runner's current host Cargo, respecting the program MSRV.
# The Solana 2.1 embedded Cargo is 1.79, so use the compatible v3 lock format.
cargo generate-lockfile
if grep -q '^version = 4$' Cargo.lock; then
  sed -i '0,/^version = 4$/s//version = 3/' Cargo.lock
fi
cargo tree --locked -p service_stake -i blake3
