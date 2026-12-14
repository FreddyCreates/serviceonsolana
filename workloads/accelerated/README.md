# Coffer acceleration and local Compute Studio

Requires Node 22 and Clang/wasm-ld. From repository root:

    node workloads/accelerated/build.mjs
    node workloads/accelerated/benchmark.mjs
    node workloads/accelerated/studio.mjs

Open http://127.0.0.1:8790. The loopback-only server compiles trusted bundled source and serves an explicit asset allowlist. Browser execution is local, bounded to 32 shards of 1M samples, cancellable via worker termination. Scalar fallback when SIMD compilation is unsupported. Downloadable evidence includes inputs, per-shard counts, kernel SHA256 and measured local times. No wallets or transactions. The local evidence is not signed Grid evidence; distributed scheduling and Solana integration remain separate. Each compiled variant has its own artifact hash; do not silently substitute binaries within an approved mission.

The explicit WASM SIMD implementation uses 4 i32 lanes and affine skip-ahead of the existing 32-bit LCG. Each lane follows the original scalar scenario sequence; the vector advances 12 random draws per batch and scalar tail handles non-multiples of 4. The synthetic models and LCG are not statistically calibrated financial or reliability forecasts. All 864 configurations matched independent JavaScript reference and both kernel variants; 9 alternating trials of 16M modeled scenarios per mode also matched. Median scalar/SIMD kernel-only timings on the local x64 host (Node 22.16, Clang 17): portfolio 100.972/24.315 ms (4.15x); inventory 111.527/47.046 ms (2.37x); reliability 83.236/27.201 ms (3.06x). These exclude compilation, worker startup, RPC, and reference checks. Not competitor benchmark results. Studio HTTP asset delivery and worker logic were tested locally via Node; Chromium browser rendering and interactive QA were blocked by environment policy.

Product design references: Akash Console (guided onboarding/resource choices), Ray dashboard (task and hardware observability), Golem (remote workers), Wasmtime (fuel metering) and RISC Zero (proof receipts). Next: persistent job dashboard connected to Grid, hardware discovery, fuel/memory limits, profile-guided native/SIMD dispatch, proof adapter, private artifact storage. No claim of feature parity or superiority.
