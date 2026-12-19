---
domain: "python-isolation"
target_skill: "ponytail"
confidence: 0.93
instinct_count: 8
sources: ["envfacts", "fix_ledger"]
trust: "verified_local_telemetry"
---
# Python Safe-Path & Module Isolation

Auto-clustered from verified Fix Ledger and session recovery telemetry (cluster confidence `0.93`).
- **[0.72 | fix_ledger | 1x]** *Trigger:* `powershell: Absolute executable path required`
  - *Cause:* Observed failure during DiagnosisF task: Absolute executable path required
  - *Action:* verified via python -P -c import zipfile, re from lxml import etree W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}' de
- **[0.72 | fix_ledger | 1x]** *Trigger:* `python: AssertionError: Missing main-text substring: phép thử qPCR duy nhất được công nhận trên VLAT-1.<n> (Canine Parvovirus trên phân chó) mới đạt`
  - *Cause:* Observed failure during DiagnosisF task: AssertionError: Missing main-text substring: phép thử qPCR duy nhất được công nhận trên VLAT-1.1019 (Canine P
  - *Action:* verified via python -P -c import os, sys, io, re, shutil, zipfile, json, xml.etree.ElementTree as ET sys.stdout = io.TextIOWrapper(sys.stdou
- **[0.72 | fix_ledger | 1x]** *Trigger:* `Skylos module shadowing workspace sys.path telemetry`
  - *Cause:* Running python without -E -P allows workspace files (e.g. types.py, ast.py) to hijack stdlib imports during static analysis.
  - *Action:* Invoke Python forensics and Skylos with python -E -P (or -I) and enable_dependency_hallucinations=False.
- **[0.72 | fix_ledger | 1x]** *Trigger:* `python: Protected credential path denied in dsh_exec arguments`
  - *Cause:* Observed failure during DiagnosisF task: Protected credential path denied in dsh_exec arguments
  - *Action:* verified via python -P -c import sys, io, glob, fitz sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8') pdfs = sorted(glob.g
