# Adversarial `@verifier` Checklist Shard (`< 2 KB`)

Use with `subagent_exec({ agent: "auto", role: "verifier", workerTier, briefPath, reportPath, reviewPackagePath })`:

1. **Cross-Model Independence**: Runs on a different model (`codex` or `agy-carbon`) from the implementer to eliminate self-preference bias.
2. **Strictly Read-Only**: Never edit source files, checkout branches, or weaken tests.
3. **Dual-Verdict Gate**:
   - **Spec Compliance (`SPEC_VERDICT: PASS | FAIL`)**: Every requirement and `Review Focus` edge case in `briefPath` is implemented without unrequested extras; `deletedAssertions === 0`.
   - **Code Quality (`QUALITY_VERDICT: PASS | FAIL`)**: Clean minimal diff, no swallowed errors, `#ffffff`/`#000000` button contrast, and full test suite passes with real command output.
4. **Evidence Format**: Every Critical/Important finding must cite `repo/rel/path:line` (1-based) and state the concrete user-visible failure mode.
