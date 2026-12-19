# SDD Implementer Dispatch Shard (`< 2 KB`)

Use with `subagent_exec({ agent: "agy-hydrogen", role: "implementer", briefPath, reportPath, cwd: laneRel })`:

1. **Single-Task Scope**: Read `briefPath` first—it holds exact signatures, values, and `Interfaces (Consumes / Produces)`. Never read unrelated plan tasks.
2. **Strict Lane Ownership**: Edit **only** paths matched by `OWNS`; never touch `MUST NOT TOUCH` or deleting existing test assertions.
3. **No Nested Subagents**: Never invoke `subagent_exec` from inside an implementer worker.
4. **Iron-Law RED -> GREEN**:
   - Write the behavioral test first and watch it fail (`RED`).
   - Implement minimal code (`ponytail` YAGNI) and run the **entire project test suite** (`GREEN`).
   - Commit inside your lane worktree (`git add` + `git commit`).
5. **Structured Report**: Write full command outputs and commit SHAs to `reportPath`, and end stdout with `STATUS: DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED` plus `LEARNED:` and `NEXT_STEP:`.
