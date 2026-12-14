/**
 * @title Sandbox marker
 * @notice The environment variable the runner sets so the agent can tell it is inside the sandbox.
 * @dev Both processes must use this same name and value. A typo on one side looks like "no sandbox".
 */
export const SANDBOX_ENV = "SANDBOX";
export const SANDBOX_ACTIVE = "1";

/** Prefix on errors that mean a sandbox rule refused the call, not that the call failed on its own. */
export const SANDBOX_REASON = "SANDBOX:";
