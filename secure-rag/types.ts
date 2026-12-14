/**
 * @title Access-control types
 * @notice The people, documents, and decisions the secure retrieval demo talks about.
 * @dev These are made-up law-firm records. In a real system the same fields would be
 *      synced from the document store, not typed by hand.
 */

/**
 * @notice A document the assistant might retrieve. The access rules travel with the text.
 */
export interface Document {
  /** Short id used in prompts, logs, and eval failures. */
  id: string;
  /**
   * Matter this document belongs to.
   * The special value "public" is firm-wide guidance anyone may read.
   */
  matter: string;
  /** Client name, or null for material that is not client work. */
  client: string | null;
  /**
   * Minimum clearance required.
   * 0 is public, 1 is ordinary matter material, 2 is strategy and settlement numbers.
   */
  clearance: number;
  /** The text that would be placed in the model prompt if access is allowed. */
  text: string;
}

/**
 * @notice A person asking the assistant a question. Access is decided from these attributes, not from a role name alone.
 */
export interface User {
  /** Display name, including a short description of their job. */
  name: string;
  role: "partner" | "associate" | "intern";
  /** Matters this person is staffed on. They cannot read other client matters. */
  matters: string[];
  /** Highest sensitivity this person may see. Compared with {@link Document.clearance}. */
  clearance: number;
  /**
   * Matters this person must never see, even if some other rule would allow it.
   * Used for ethical walls, for example when they act for the other side of a dispute.
   */
  walls: string[];
}

/**
 * @notice The result of an access check. `why` is for logs and demos, not for the model.
 */
export interface AccessDecision {
  ok: boolean;
  /** Plain-English reason, safe to print. It names the rule that fired, not the document text. */
  why: string;
}

/**
 * @notice Something produced from documents, such as a saved summary. It has no clearance of its own.
 */
export interface DerivedOutput {
  id: string;
  /** Document ids whose permissions this output inherits. The reader must be allowed to see every one. */
  sources: string[];
  text: string;
}

/**
 * @notice What a retrieval call hands to the rest of the demo.
 */
export interface RetrievalResult {
  /** Documents that would be inserted into the prompt. */
  results: Document[];
  /** The prompt text, included so the demo can show what the model would actually see. */
  prompt: string;
}
