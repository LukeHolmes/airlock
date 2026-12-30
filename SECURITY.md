# Security

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.5.x   | Yes       |
| 0.4.x   | Best effort (no longer the focus of hardening work) |
| < 0.4   | No        |

Security fixes land on `main` first, then release tags when maintainers cut a release (see repository changelog / release notes).

## Reporting a vulnerability

**Please do not open public GitHub issues for exploitable security problems.**

Email the maintainer with enough detail to reproduce: affected version/commit, platform, Docker Engine version, and steps. Include minimal proof-of-concept if you have one.

- **Contact:** see GitHub profile **LukeHolmes** for the preferred security contact channel listed on the repository.

We aim to acknowledge reports within a few business days. We will coordinate disclosure timing with you when a fix or mitigation is ready.

## Scope

Airlock runs **untrusted files and URLs** inside **disposable Linux containers**. Reports are in scope when they concern:

- Container breakout or privilege escalation **from a sandbox session** to the host
- Bypass of documented session isolation (caps, seccomp, mounts, network modes)
- Host compromise via Docker socket exposure, path traversal on binds, or orchestrator bugs
- Integrity of signed inspection receipts (forgery, key handling bugs in core)

Out of scope for this repository (tracked elsewhere or maintainer-only): code signing pipeline, AppArmor profiles, Podman runtime, auto-update infrastructure.

## What we do not claim

Airlock does **not** guarantee that opening a malicious file is harmless on your machine. It reduces attack surface with ephemeral containers and hardening flags; residual risk remains (see [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)).