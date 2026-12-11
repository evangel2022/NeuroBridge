# SECURITY

How NeuroBridge Studio handles data, what it talks to over the network, and how
to report a vulnerability.

---

## 1. Reporting a vulnerability

If you find a security issue, please **do not open a public issue**. Report it
privately to the copyright holder:

**Lei Meng** — the maintainer of this repository.

Include: affected version, reproduction steps, and the impact you believe it has.
Expect an initial response within a reasonable period; this is a
single-maintainer Developer Preview, so please be patient.

---

## 2. Supported versions

| Version | Status |
| --- | --- |
| 0.1.0 | Developer Preview — supported |

---

## 3. What the application does with data

### Everything is local

NeuroBridge Studio has **no server, no account system, and no telemetry**. It
does not send EEG data, usage statistics, crash reports or identifiers anywhere.

The EEG processing service is a **separate local process** (`python` running
`py/nb_eeg/service.py`), launched by the desktop app and communicating over
stdin/stdout with line-delimited JSON. It is not a network service: it opens no
sockets and listens on no ports.

### Where data lives on disk

| Location | Contents | Created by |
| --- | --- | --- |
| `<app folder>\.webview2-profile\` | WebView2 browser profile (cache, localStorage) | The app, per installation |
| `<app folder>\data\eegmmidb\` | EEG recordings **you** downloaded | You (`fetch_eegmmidb.py`) |
| `<app folder>\data\models\` | Trained models **you** generated | You (`nb_eeg.experiment`) |
| `%LOCALAPPDATA%\studio.neurobridge.app\` | Legacy shared WebView2 profile location | Windows/WebView2 |

The app writes its WebView2 profile **next to the executable** (`.webview2-profile`)
so that portable and installed copies do not contend for one shared profile.

### UI preferences

Interface preferences (selected band, view options) are stored in the WebView's
`localStorage`. They contain no personal data and no EEG data. Clearing them:

```powershell
# while the app is closed
Remove-Item -Recurse "<app folder>\.webview2-profile"
```

### Complete removal

1. Delete the application folder (this removes the profile and any data you put there).
2. Optionally delete `%LOCALAPPDATA%\studio.neurobridge.app` if it exists from an
   older build.

There is no installer, no registry key, and no background service to unregister.

---

## 4. Network access

The **application itself makes no outbound network requests.** The frontend has no
`fetch`/WebSocket calls to remote origins, and the CSP restricts `connect-src` to
the Tauri IPC channels.

Network access happens only in scripts **you run explicitly**:

| Script | Contacts | Why |
| --- | --- | --- |
| `scripts/fetch_eegmmidb.py` | `physionet.org` | Downloads the public EEG dataset and its SHA-256 list |
| `scripts/inspect-tauri.cjs` | `127.0.0.1` | Reads the local DevTools endpoint during diagnostics |
| CDP verification scripts | `127.0.0.1` | Drive the local app for testing |

The dataset downloader **verifies every file's SHA-256 against the publisher's
`SHA256SUMS.txt` before writing it to disk**, so a corrupted or tampered download
is discarded rather than silently used.

---

## 5. Installation behaviour

The application and its scripts are deliberately conservative:

- **No automatic installation** of Python, drivers, or system components.
- **No elevation / UAC prompts** — nothing runs as administrator.
- **No Windows registry modification** by any script in this repository.
- **No firewall, Defender, or system settings changes.**
- **No scheduled tasks or background services.**
- Python dependencies are installed by *you* with an explicit
  `python -m pip install -r requirements.txt`.

If a script in this repository ever asks for administrator rights or modifies
system configuration, that is a bug — please report it.

---

## 6. Supply chain

| Component | Pinned? | Notes |
| --- | --- | --- |
| npm dependencies | `package-lock.json` | Locked versions; audit with `npm audit` |
| Rust crates | `Cargo.lock` | Locked versions |
| Python dependencies | `requirements.txt` | Version ranges with tested minimums |

All runtime dependencies are permissively licensed (BSD-3-Clause, MIT,
Apache-2.0). A dependency-licence audit is part of the release process —
see `docs/R4-LICENCE-REVIEW.md`.

### Known copyleft in the dependency tree

`lightningcss` (MPL-2.0) appears in the npm tree as a **build-time** CSS
transformer. It is not linked into, or bundled with, the shipped application. See
`THIRD_PARTY_NOTICES.md` §4.

---

## 7. The release binary

- Built from this repository's source with `npm run tauri:build`.
- **Not code-signed.** Windows SmartScreen will warn on first run; verify the
  SHA-256 against `SHA256SUMS.txt` instead of relying on a signature.
- ~10 MB, single executable plus a `dist/` folder and the Python service source.

Verify a download:

```powershell
Get-FileHash .\neurobridge-studio.exe -Algorithm SHA256
# compare with NeuroBridge-0.1.0-win-x64.zip's entry in SHA256SUMS.txt
```

---

## 8. What this software is not

It is **not a medical device** and must not be used for diagnosis or treatment.
It is not hardened against a hostile local user: it processes files you give it
and stores a browser profile on the same disk. Do not use it on shared or
untrusted machines with sensitive data.

See [SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md).
