---
name: computer-control
description: "Lightweight Windows PC control, printer & print-queue management, zero-token file transfer (copy/move/Taildrop/HTTP download), disk/temp system optimization, power plans, services, scheduled tasks, and desktop UI automation via wincli."
---
# Windows Computer Control Skill (`v1.0` — Control-Lite Ready)

Use `dsh_exec` with `executable: "wincli"` (and explicit `workspace`) for zero-GPU, zero-Docker Windows computer management.

## 1. Printer Management & Printing
- **List printers & default**: `args: ["printer-list"]`
- **Set default printer**: `args: ["printer-default", "--name", "HP LaserJet"]`
- **Inspect or clear print queue**:
  - List jobs: `args: ["printer-queue"]` or `args: ["printer-queue", "--printer", "HP LaserJet"]`
  - Cancel one job: `args: ["printer-queue", "--printer", "HP LaserJet", "--cancel", "--job-id", "4"]`
  - Clear all stuck jobs: `args: ["printer-queue", "--printer", "HP LaserJet", "--clear"]`
- **Print any file** (`.txt`/`.md`/`.csv` via native `Out-Printer`; `.pdf`/`.png`/`.jpg`/`.docx`/`.xlsx` via shell `Print`/`PrintTo`):
  - `args: ["print", "--path", "C:\\Docs\\invoice.pdf", "--printer", "HP LaserJet", "--copies", "1"]`
- **Reset stuck Print Spooler**: `args: ["spooler-reset", "--purge"]`

## 2. Zero-Token File Transfer & Disk Operations
Prefer streaming disk/network commands over base64 `file-download`/`file-upload` for large files:
- **Local / USB / SMB copy or move**:
  - `args: ["file-copy", "--src", "C:\\Source\\report.pdf", "--dst", "D:\\Backup\\report.pdf"]`
  - `args: ["file-move", "--src", "C:\\Downloads\\setup.msi", "--dst", "C:\\Installers\\setup.msi", "--overwrite"]`
- **Streaming checksum**: `args: ["file-hash", "--path", "C:\\ISO\\win11.iso"]`
- **Direct HTTP/LAN download to disk**: `args: ["http-download", "--url", "https://example.com/file.zip", "--out", "C:\\Downloads\\file.zip"]` (pass `"--allow-local"` for trusted LAN/Tailscale peers)
- **Tailscale Taildrop peer transfer**:
  - List online Tailnet devices: `args: ["taildrop", "--action", "targets"]`
  - Send file to another PC/phone: `args: ["taildrop", "--action", "send", "--path", "C:\\Docs\\scan.pdf", "--target", "peer-pc"]`
  - Receive incoming Taildrop files: `args: ["taildrop", "--action", "receive", "--out", "C:\\Users\\Public\\Downloads"]`

## 3. System Optimization, Health & Automation
- **Health & Disk Audit**: `args: ["sysinfo"]`, `args: ["storage-report"]`, `args: ["ps", "--sort", "mem", "--limit", "20"]`
- **Safe Temp & Recycle Bin Cleanup**:
  - Preview first: `args: ["temp-clean", "--dry-run"]`
  - Execute cleanup: `args: ["temp-clean", "--min-age-minutes", "30", "--recycle-bin"]`
- **Startup, Services, Tasks & Power**:
  - Audit logon bloat: `args: ["startup-list"]`
  - Power scheme: `args: ["power-plan"]` or `args: ["power-plan", "--set", "high"]` (`balanced` | `high` | `saver`)
  - Services & Tasks: `service-list`, `service-start`, `service-stop`, `task-list`, `task-create`, `task-delete`, `dns-flush`
- **Desktop UI Automation**: Prefer `agent-desktop` when installed; otherwise use `annotated-snapshot`, `ocr`, `windows`, `focus-window`, `click`, `type`, `shortcut`, `app`.
