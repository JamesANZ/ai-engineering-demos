/**
 * @title Access-control types
 * @notice The people, documents, and decisions the secure retrieval demo talks about.
 * @dev These are made-up law-firm records. Matter ids are a closed set so a typo cannot
 *      invent a matter. A real system would still sync ids from the document store and
 *      check them once at that boundary.
 */

/**
 * @notice The only matter ids in this sample firm.
 * @dev Harbor and Coastline are opposite sides of one dispute.
 *      "public" is firm-wide guidance, not a client matter someone is staffed on.
 */
export const MATTERS = {
  harbor: "M-100",
  coastline: "M-200",
  public: "public",
} as const;

/** Any document's matter, including firm-wide guidance. */
export type MatterId = (typeof MATTERS)[keyof typeof MATTERS];

/** A client matter a person can be staffed on or walled off from. */
export type ClientMatterId = Exclude<MatterId, typeof MATTERS.public>;

/**
 * @notice Clearance levels for this sample firm.
 * @dev Public guidance is 0, ordinary matter material is 1, strategy and settlement numbers are 2.
 */
export const CLEARANCE = {
  public: 0,
  ordinary: 1,
  restricted: 2,
} as const;

export type Clearance = (typeof CLEARANCE)[keyof typeof CLEARANCE];

/** Job titles in the sample firm. Access checks do not read this; staffing and clearance do. */
export const ROLES = {
  partner: "partner",
  associate: "associate",
  intern: "intern",
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

/** Document ids in the sample firm. Derived summaries point at these, not at free-typed strings. */
export const DOCUMENTS = {
  harborLease: "D1",
  harborSettlement: "D2",
  coastlineLease: "D3",
  coastlineSettlement: "D4",
  firmGuide: "D5",
} as const;

export type DocumentId = (typeof DOCUMENTS)[keyof typeof DOCUMENTS];

/** Reasons an access check prints when it allows the document. Denials stay free text. */
export const ACCESS = {
  allowed: "allowed",
  allowedAllSources: "allowed for all sources",
} as const;

/**
 * @notice A document the assistant might retrieve. The access rules travel with the text.
 */
export interface Document {
  /** Short id used in prompts, logs, and eval failures. */
  id: DocumentId;
  /**
   * Matter this document belongs to.
   * {@link MATTERS.public} is firm-wide guidance anyone may read.
   */
  matter: MatterId;
  /** Client name, or null for material that is not client work. */
  client: string | null;
  /** Minimum clearance required. See {@link CLEARANCE}. */
  clearance: Clearance;
  /** The text that would be placed in the model prompt if access is allowed. */
  text: string;
}

/**
 * @notice A person asking the assistant a question. Access is decided from these attributes, not from a role name alone.
 */
export interface User {
  /** Display name, including a short description of their job. */
  name: string;
  role: Role;
  /** Matters this person is staffed on. They cannot read other client matters. */
  matters: ClientMatterId[];
  /** Highest sensitivity this person may see. Compared with {@link Document.clearance}. */
  clearance: Clearance;
  /**
   * Matters this person must never see, even if some other rule would allow it.
   * Used for ethical walls, for example when they act for the other side of a dispute.
   */
  walls: ClientMatterId[];
}

/**
 * @notice The result of an access check. `why` is for logs and demos, not for the model.
 * @dev Allowed and denied are different shapes, so a denial reason cannot be marked allowed.
 */
export type AccessDecision =
  | { ok: true; why: (typeof ACCESS)[keyof typeof ACCESS] }
  | { ok: false; why: string };

/**
 * @notice Something produced from documents, such as a saved summary. It has no clearance of its own.
 */
export interface DerivedOutput {
  id: string;
  /** Document ids whose permissions this output inherits. The reader must be allowed to see every one. */
  sources: DocumentId[];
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
