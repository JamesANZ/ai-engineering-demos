/**
 * @title Hook results
 * @notice The two exit codes Claude Code treats as a decision.
 * @dev 0 lets the action through. 2 blocks it and shows stderr to the agent.
 *      1 is a crash, not a decision, so these hooks do not use it.
 */
export const HOOK_EXIT = {
  allow: 0,
  block: 2,
} as const;
