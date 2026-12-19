# Computer MCP & Cloud VM Auto-Oracle Patterns (`v2.2`)

## 1. Two-Step Continuous `batch_action` PDCA + Post-Edit Jev Notary Pattern

Because `batch_action.searches` executes **before** `files` and `edits`, run `files`/`edits` + `dsh_exec` Oracle first, then attest the final on-disk `SHA-256` via `code_audit: "jev"` in the Check/Act call:

### Step A — Do + Auto-Oracle Verification (`rollbackOnFailure: true`)
```json
{
  "workspace": "mcp",
  "pdca": {
    "phase": "do",
    "goal": "Implement feature and pass 3-tier Oracle",
    "hypothesis": "Root-cause minimal diff satisfies boundary invariants",
    "qualityStandard": {
      "minScore": 95,
      "requireSyntaxPass": true,
      "requireStructuralPass": true,
      "requireVerificationPass": true
    }
  },
  "files": [
    {
      "path": "oracle_test.py",
      "content": "import os\nos.chdir(os.path.dirname(os.path.abspath(__file__)))\n# Tier 1-3 deterministic assertions...\n"
    }
  ],
  "edits": [
    {
      "path": "src/module.py",
      "old_string": "def legacy_fn(x):\n    return x",
      "new_string": "def legacy_fn(x):\n    return max(0, x)"
    }
  ],
  "rollbackOnFailure": true,
  "enforceQualityGate": true,
  "enforceStructuralGuard": true,
  "dsh_exec": {
    "workspace": "mcp",
    "executable": "python",
    "args": ["-P", "oracle_test.py"],
    "syncWaitMs": 30000
  }
}
```

### Step B — Post-Edit Jev Notary + Visual Gate + Act Closure
```json
{
  "workspace": "mcp",
  "searches": [
    { "code_audit": "jev", "path": "src/module.py" }
  ],
  "pdca": {
    "phase": "act",
    "actDecision": "standardize_and_complete"
  }
}
```
