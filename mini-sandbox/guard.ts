/**
 * @title Fetch allowlist
 * @notice Loaded inside the sandboxed process, before the agent's own code, via Node's --import flag.
 * @dev Node's permission model does not filter network calls, so this file replaces global fetch.
 *      It is a teaching shortcut. A process that opens a raw socket, or that shells out to curl,
 *      never calls this function. Real sandboxes enforce egress in the operating system or a proxy.
 *
 * The runner passes the allowlist in SANDBOX_ALLOWED_DOMAINS as a JSON array of hostnames.
 * An entry of "*.example.com" matches that host and any subdomain.
 */
const allowedDomains: string[] = JSON.parse(
  process.env.SANDBOX_ALLOWED_DOMAINS || "[]",
) as string[];
const realFetch = globalThis.fetch.bind(globalThis);

/**
 * @notice True when the host is listed exactly, or matches a "*.example.com" style entry.
 */
function isAllowed(hostname: string): boolean {
  return allowedDomains.some((domain) => {
    if (domain.startsWith("*.")) {
      const suffix = domain.slice(1); // ".example.com"
      return hostname.endsWith(suffix) || hostname === domain.slice(2);
    }
    return hostname === domain;
  });
}

/**
 * @notice The URL a fetch call is trying to reach, whether it was passed a string, a URL, or a Request.
 */
function requestUrl(input: RequestInfo | URL): URL {
  if (typeof input === "string") return new URL(input);
  if (input instanceof URL) return input;
  return new URL(input.url);
}

globalThis.fetch = async (
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> => {
  const url = requestUrl(input);
  if (!isAllowed(url.hostname)) {
    throw new Error(
      `SANDBOX: network access to ${url.hostname} is not on the allowlist`,
    );
  }
  return realFetch(input, init);
};
