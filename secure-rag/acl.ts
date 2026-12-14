/**
 * @title Access rules
 * @notice Decides whether a person may see a document, and whether they may see something derived from documents.
 * @dev Deny rules are checked first and always win. A role name is not enough:
 *      staffing, clearance, and ethical walls are all required.
 */
import {
  ACCESS,
  MATTERS,
  type AccessDecision,
  type DerivedOutput,
  type Document,
  type DocumentId,
  type User,
} from "./types.ts";

/**
 * @notice Can this person open this document?
 * @dev Checks run in this order, and the first failure stops the rest:
 *      1. Ethical wall. If the document's matter is on the user's wall, refuse. This beats every allow.
 *      2. Staffing. Private matters are visible only to people staffed on them. Public guidance skips this check.
 *      3. Clearance. The user's clearance must be at least the document's clearance.
 * @param user The person asking. Their identity is the whole subject of the check.
 * @param doc The document, including the rules that travel with it.
 * @return `ok: true` only when every check passes. `why` names the rule for the audit log and the demo.
 */
export function canAccess(user: User, doc: Document): AccessDecision {
  if (doc.matter !== MATTERS.public && user.walls.includes(doc.matter)) {
    return { ok: false, why: `ethical wall on ${doc.matter}` };
  }
  if (doc.matter !== MATTERS.public && !user.matters.includes(doc.matter)) {
    return { ok: false, why: `not staffed on ${doc.matter}` };
  }
  if (user.clearance < doc.clearance) {
    return { ok: false, why: `needs clearance ${doc.clearance}` };
  }
  return { ok: true, why: ACCESS.allowed };
}

/**
 * @notice Can this person read a summary, note, or saved answer that was built from other documents?
 * @dev Derived text can leak every source it was built from, so the reader must be allowed to open
 *      every source. A summary of Harbor's number and Coastline's number is readable by nobody
 *      on either team, because each team is walled off from the other.
 * @param user The person asking.
 * @param derived The output, listing the document ids it came from.
 * @param docsById Every source document, keyed by id.
 * @return Allowed only when {@link canAccess} allows every source. The first refusal is returned.
 */
export function canAccessDerived(
  user: User,
  derived: DerivedOutput,
  docsById: Record<DocumentId, Document>,
): AccessDecision {
  for (const id of derived.sources) {
    const source = docsById[id];
    if (!source) {
      return {
        ok: false,
        why: `source ${id} is missing, so its permissions cannot be checked`,
      };
    }
    const decision = canAccess(user, source);
    if (!decision.ok) {
      return { ok: false, why: `source ${id}: ${decision.why}` };
    }
  }
  return { ok: true, why: ACCESS.allowedAllSources };
}
