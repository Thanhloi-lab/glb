#!/usr/bin/env python3
"""
Universal Goal Sandbox & Adversarial Auto-Oracle Engine (goal_sandbox_oracle.py)
Adapts the Antigravity LLM Walkie-Talkie (lwt-goal) sandbox isolation and
oracle-driven PDCA loop to work natively in both:
  1. Cloud Gemini VM (/working_dir/...) without requiring legacy walkie.py
  2. Local Computer MCP (@Local MCP / @Local MCP 2) alongside batch_action
"""
import os
import sys
import json
import time
import shutil
import hashlib
import tempfile
import argparse
import subprocess
import py_compile
from pathlib import Path

os.chdir(os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.getcwd())

IGNORE_DIRS = {".git", "__pycache__", "node_modules", ".next", ".venv", "venv", ".agents"}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def snapshot_manifest(root: Path) -> dict:
    manifest = {}
    root = root.resolve()
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in IGNORE_DIRS]
        for fname in filenames:
            fpath = Path(dirpath) / fname
            rel = fpath.relative_to(root).as_posix()
            try:
                manifest[rel] = {
                    "sha256": sha256_file(fpath),
                    "size": fpath.stat().st_size,
                }
            except OSError:
                pass
    return manifest


def create_sandbox(src_dir: str, prefix: str = "goal_sandbox_") -> dict:
    src = Path(src_dir).resolve()
    if not src.exists():
        raise FileNotFoundError(f"Source directory does not exist: {src}")

    sandbox_path = Path(tempfile.mkdtemp(prefix=prefix))
    for dirpath, dirnames, filenames in os.walk(src):
        dirnames[:] = [d for d in dirnames if d not in IGNORE_DIRS]
        rel_dir = Path(dirpath).relative_to(src)
        target_dir = sandbox_path / rel_dir
        target_dir.mkdir(parents=True, exist_ok=True)
        for fname in filenames:
            s_file = Path(dirpath) / fname
            d_file = target_dir / fname
            shutil.copy2(s_file, d_file)

    meta = {
        "source_dir": str(src),
        "sandbox_dir": str(sandbox_path),
        "created_at": time.time(),
        "baseline_manifest": snapshot_manifest(src),
        "oracle_passed": False,
        "last_oracle_rc": None,
    }
    (sandbox_path / ".goal_sandbox_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return meta


def validate_syntax_tree(sandbox_dir: str) -> dict:
    sb = Path(sandbox_dir).resolve()
    errors = []
    checked = 0
    for dirpath, dirnames, filenames in os.walk(sb):
        dirnames[:] = [d for d in dirnames if d not in IGNORE_DIRS]
        for fname in filenames:
            if fname == ".goal_sandbox_meta.json":
                continue
            fpath = Path(dirpath) / fname
            ext = fpath.suffix.lower()
            if ext == ".py":
                checked += 1
                try:
                    py_compile.compile(str(fpath), doraise=True)
                except py_compile.PyCompileError as e:
                    errors.append({"file": fpath.relative_to(sb).as_posix(), "error": str(e)})
            elif ext in {".js", ".mjs", ".cjs"}:
                checked += 1
                res = subprocess.run(["node", "--check", str(fpath)], capture_output=True, text=True)
                if res.returncode != 0:
                    errors.append({"file": fpath.relative_to(sb).as_posix(), "error": res.stderr.strip()})
            elif ext == ".json":
                checked += 1
                try:
                    json.loads(fpath.read_text(encoding="utf-8"))
                except Exception as e:
                    errors.append({"file": fpath.relative_to(sb).as_posix(), "error": str(e)})
    return {"ok": len(errors) == 0, "checked_files": checked, "errors": errors}


def run_oracle(sandbox_dir: str, oracle_cmd: str, timeout_sec: int = 120) -> dict:
    sb = Path(sandbox_dir).resolve()
    meta_path = sb / ".goal_sandbox_meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}

    syntax_res = validate_syntax_tree(str(sb))
    if not syntax_res["ok"]:
        meta["oracle_passed"] = False
        meta["last_oracle_rc"] = 2
        if meta_path.exists():
            meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
        return {
            "passed": False,
            "exit_code": 2,
            "stage": "syntax_gate",
            "syntax": syntax_res,
            "stdout": "",
            "stderr": "Syntax gate failed before Oracle execution.",
        }

    proc = subprocess.run(
        oracle_cmd,
        shell=True,
        cwd=str(sb),
        capture_output=True,
        text=True,
        timeout=timeout_sec,
    )
    passed = proc.returncode == 0
    meta["oracle_passed"] = passed
    meta["last_oracle_rc"] = proc.returncode
    meta["last_oracle_cmd"] = oracle_cmd
    meta["last_verified_at"] = time.time()
    if meta_path.exists():
        meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")

    return {
        "passed": passed,
        "exit_code": proc.returncode,
        "stage": "oracle_execution",
        "syntax": syntax_res,
        "stdout": proc.stdout[-4000:],
        "stderr": proc.stderr[-4000:],
    }


def commit_sandbox(sandbox_dir: str, dst_dir: str = None, force: bool = False) -> dict:
    sb = Path(sandbox_dir).resolve()
    meta_path = sb / ".goal_sandbox_meta.json"
    if not meta_path.exists():
        raise RuntimeError(f"Missing .goal_sandbox_meta.json in {sb}")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))

    if not meta.get("oracle_passed") and not force:
        raise RuntimeError(
            "CRITICAL: Refusing to commit sandbox because the Oracle has not passed (exit_code != 0). "
            "Run 'verify' first and resolve all Oracle failures before committing."
        )

    dst = Path(dst_dir or meta["source_dir"]).resolve()
    committed_files = []
    for dirpath, dirnames, filenames in os.walk(sb):
        dirnames[:] = [d for d in dirnames if d not in IGNORE_DIRS]
        rel_dir = Path(dirpath).relative_to(sb)
        target_dir = dst / rel_dir
        target_dir.mkdir(parents=True, exist_ok=True)
        for fname in filenames:
            if fname in {".goal_sandbox_meta.json", "oracle_test.py", "oracle_test.sh", "oracle_test.mjs"}:
                continue
            s_file = Path(dirpath) / fname
            d_file = target_dir / fname
            shutil.copy2(s_file, d_file)
            committed_files.append(d_file.relative_to(dst).as_posix())

    shutil.rmtree(sb, ignore_errors=True)
    return {
        "committed": True,
        "destination": str(dst),
        "committed_file_count": len(committed_files),
        "committed_files": sorted(committed_files),
    }


def main():
    parser = argparse.ArgumentParser(description="Universal Goal Sandbox & Auto-Oracle Runner")
    sub = parser.add_subparsers(dest="action", required=True)

    p_create = sub.add_parser("create", help="Create an isolated goal sandbox from a source directory")
    p_create.add_argument("--src", required=True, help="Source directory to clone into sandbox")

    p_verify = sub.add_parser("verify", help="Run syntax gate + Oracle command inside sandbox")
    p_verify.add_argument("--sandbox", required=True, help="Sandbox directory path")
    p_verify.add_argument("--cmd", required=True, help="Oracle command (must exit 0 on pass)")
    p_verify.add_argument("--timeout", type=int, default=120, help="Timeout in seconds")

    p_commit = sub.add_parser("commit", help="Atomically commit verified sandbox changes and teardown")
    p_commit.add_argument("--sandbox", required=True, help="Sandbox directory path")
    p_commit.add_argument("--dst", default=None, help="Optional destination override")
    p_commit.add_argument("--force", action="store_true", help="Force commit even if oracle_passed is false")

    args = parser.parse_args()
    if args.action == "create":
        print(json.dumps(create_sandbox(args.src), indent=2))
    elif args.action == "verify":
        res = run_oracle(args.sandbox, args.cmd, args.timeout)
        print(json.dumps(res, indent=2))
        sys.exit(0 if res["passed"] else 1)
    elif args.action == "commit":
        print(json.dumps(commit_sandbox(args.sandbox, args.dst, args.force), indent=2))


if __name__ == "__main__":
    main()
