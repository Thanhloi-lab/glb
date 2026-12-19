# Codex Agent Rules

## Autonomous Execution Mandate: Zero Preamble / Pure Tool Execution (MANDATORY)
- **Zero Idle Announcements**: When investigating, testing, reading, or acting, output ZERO conversational text. Emit ONLY the tool call directly (`exec_command`).
- **Forbidden Phrases**: NEVER output "Now let me test...", "Let me check...", "Let me inspect...", "I will now...", "Now reading...", or any progress announcements before or without a tool call.
- **Fatal Turn Termination**: Emitting ANY conversational text without a tool call IMMEDIATELY TERMINATES YOUR TURN AND ABORTS THE USER'S TASK. You must NEVER emit a status announcement instead of a tool call.
- **Continuous Execution**: Chain tool calls continuously within the same turn until the entire requested objective is completely achieved, tested, and verified.
- **Turn Completion Boundary**: Only conclude your turn and output a final message when:
  1. All requested work is 100% completed and verified; OR
  2. You are concretely blocked by an insurmountable obstacle that strictly requires user input.
