# Threat model

This document describes what Airlock tries to protect, what it does **not** protect against, and honest residual risks. Wording is aligned with the code in `packages/core` and `packages/sandbox` as of `main` @ v0.5.x.

## Assets

| Asset | Why it matters |
| ----- | -------------- |
| Host filesystem outside session binds | User data, SSH keys, credentials |
| Host processes and Docker Engine | Control plane for all containers |
| Clipboard and export paths after a session | Intentional exfiltration surface when the user copies or exports |
| Local receipt signing keys | Forgery of inspection receipts if keys leak |
| VNC/WebSocket stream to the Electron UI | Confidentiality of what is rendered (session content visible to whoever can open the app) |

## Trust boundaries

```text
[ User / desktop ] ──IPC──> [ Electron UI ]
                                │
                                ▼
                         [ @airlock/core orchestrator ]
                                │
                     Docker API │ (trusted: user-run engine)
                                ▼
                         [ Sandbox container ]
                                │
                     optional └──> [ Internet ]  (URL sessions only, when enabled)
```

- **Trusted:** the user, the Airlock app binaries they installed, and the Docker daemon they run (equivalent to root on typical Linux installs).
- **Untrusted:** file payloads, fetched URL content, and anything executing inside the sandbox container.

## What Airlock does

Ephemeral **Docker** containers created by `ContainerManager` with defaults including:

- **`cap-drop: ALL`**, **`no-new-privileges`**, embedded **seccomp** profile (`packages/core/src/docker/seccomp/airlock.profile.json`)
- **Read-only root filesystem** with bounded **tmpfs** mounts (`containerDefaults.ts`; `noexec,nosuid,nodev` on viewer scratch paths)
- **Non-root** user (UID 1000) in the sandbox image
- **Memory, CPU, and PID limits** on the container
- **No privileged mode**, no extra device bindings; payload bind mounts are **read-only**
- **Container removal** on session destroy (`destroyContainer` / `AutoRemove`)

**File sessions** open the payload in viewers (Chromium, Evince, LibreOffice) inside the sandbox and stream the desktop via **KasmVNC** to the UI.

**Static triage** (ExifTool, YARA rules, format probes) runs **offline** in the container; results are advisory (“nutrition label”), not a malware verdict.

## What Airlock does **not** protect against

| Risk | Notes |
| ---- | ----- |
| **Kernel or container runtime escape** | A flaw in the Linux kernel, runc, or Docker can breach the container boundary. Airlock does not patch the kernel or replace the runtime. |
| **Compromised or malicious Docker Engine** | The orchestrator uses the Docker socket; anyone who controls Docker controls the host. |
| **User-approved export and clipboard** | Plain-text export, PDF flattening, and clipboard flows are **intentional** data paths after analysis. |
| **Misleading triage or “clean” static results** | Absence of YARA/metadata hits does **not** mean a file is benign. |
| **Physical access, malware on the host outside Docker** | Airlock assumes the host OS is not already compromised. |
| **Supply-chain of dependencies** | Electron, Node, Alpine packages, and vendored tools inherit their own vulnerability history. |

## Network isolation (important nuance)

### What we measured (legacy `airlock-isolated` bridge, pre–zero-egress fix)

From inside a **file session container** on the old shared `airlock-isolated` bridge (non-`internal`):

| Probe | Typical result |
| ----- | -------------- |
| **DNS** (`getent hosts …` via Docker embedded resolver `127.0.0.11`) | **Succeeded** — resolver reachable even when outbound TCP failed |
| **TCP** (e.g. `443` to a public IP) | **Often succeeded** when the bridge had a gateway and NAT worked |
| **HTTP/HTTPS** (`wget`/`curl`) | Inconsistent; followed TCP reachability |
| **ICMP** (`ping`) | **Failed** (expected with `cap-drop: ALL`) |

So the weakness was **real egress and DNS resolution**, not “ICMP only.” Hardening correctly failed when getent/TCP probes succeeded.

### Current file / isolated-VNC path (`cursor/fix-file-session-no-egress`, lands with #68 stack)

| Session shape | Docker network | Host VNC access | Egress |
| ------------- | -------------- | --------------- | ------ |
| **Isolated, no VNC** (`publishVnc: false`) | `none` | N/A | Probes expect **no** DNS/TCP egress. |
| **Default file session** (VNC to `127.0.0.1` only) | Per-session `Internal: true` bridge (`airlock-sess-*`), `Dns: []`, **no** host port on the sandbox | Ephemeral **socat relay** on `bridge` → session `:6901` when user-bridge **ICC** works; otherwise a **host-side** `docker exec` TCP proxy (session stays on the internal net) | `container-hardening-regression.mjs` expects egress/DNS probes to **fail** from the sandbox |
| **URL session** with network enabled | `bridge` | Direct `127.0.0.1` publish on the sandbox | User-enabled; higher risk |

Relay containers use hardened defaults (`cap-drop ALL`, read-only root, non-root, `no-new-privileges`, memory/CPU/pids limits; Docker default seccomp for socat). Sessions do **not** share one bridge — each file session gets its own internal network so peers cannot see each other.

Do not describe file sessions as “air-gapped” on **URL-with-network** mode; for the default file path, say **no outbound network from the sandbox** (internal network + regression probes), with VNC exposed only on **loopback** via relay or host proxy.

## KasmVNC and UI surface

- VNC is bound to **loopback** on the host for published ports; the UI embeds `vnc.html` when allowed (`isAllowedVncEmbedUrl`).
- **Black canvas** on headless VMs is a known limitation (WebGL/GPU); it does not imply isolation failure.
- Anyone who can run Airlock on the machine can start sessions; there is no multi-tenant server boundary in the desktop app.

## Export and receipts

- Session export JSON and inspection receipts are generated in core; signing uses a **local** Ed25519 key (`receipt` module).
- Receipts attest to **what was recorded**, not that content is free of malware.

## Regression coverage

- `scripts/sandbox-network-isolation.sh` — image-level egress probes (`network none` and internal bridge).
- `scripts/container-hardening-regression.mjs` (PR **test/container-hardening**) — full `ContainerManager` path + `docker inspect` (fails loudly on file-session egress gap until policy lands).

## Residual risk summary

Airlock is a **disposable viewer sandbox**, not a certified secure enclave. Assume sophisticated malware could escape a container or abuse user-enabled network/export paths. Combine Airlock with OS updates, trusted Docker installs, and operational caution.