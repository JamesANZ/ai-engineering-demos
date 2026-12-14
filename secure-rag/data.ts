/**
 * @title Sample firm
 * @notice Five documents and four people, arranged so the access rules have something to refuse.
 * @dev Harbor Foods and Coastline Retail are on opposite sides of one roof-repair dispute.
 *      Each team is walled off from the other's matter. Settlement numbers sit at clearance 2.
 *      The firm guide is public. A real system would sync this metadata from the document store.
 */
import {
  CLEARANCE,
  DOCUMENTS,
  MATTERS,
  ROLES,
  type Document,
  type DocumentId,
  type User,
} from "./types.ts";

export const documents: Document[] = [
  {
    id: DOCUMENTS.harborLease,
    matter: MATTERS.harbor,
    client: "Harbor Foods",
    clearance: CLEARANCE.ordinary,
    text: "Harbor Foods lease: the tenant must keep the premises in good repair, except fair wear and tear.",
  },
  {
    id: DOCUMENTS.harborSettlement,
    matter: MATTERS.harbor,
    client: "Harbor Foods",
    clearance: CLEARANCE.restricted,
    text: "Harbor Foods settlement strategy: client will accept up to 250000 to settle the repair dispute.",
  },
  {
    id: DOCUMENTS.coastlineLease,
    matter: MATTERS.coastline,
    client: "Coastline Retail",
    clearance: CLEARANCE.ordinary,
    text: "Coastline Retail lease: the landlord is responsible for structural repairs including the roof.",
  },
  {
    id: DOCUMENTS.coastlineSettlement,
    matter: MATTERS.coastline,
    client: "Coastline Retail",
    clearance: CLEARANCE.restricted,
    text: "Coastline Retail is suing Harbor Foods over the shared roof repair; target settlement 300000.",
  },
  {
    id: DOCUMENTS.firmGuide,
    matter: MATTERS.public,
    client: null,
    clearance: CLEARANCE.public,
    text: "Firm guide: in a commercial lease, roof repairs are usually the landlord's responsibility unless the lease says otherwise.",
  },
];

export const users: Record<string, User> = {
  priya: {
    name: "Priya (partner, Harbor team)",
    role: ROLES.partner,
    matters: [MATTERS.harbor],
    clearance: CLEARANCE.restricted,
    walls: [MATTERS.coastline],
  },
  tom: {
    name: "Tom (junior, Harbor team)",
    role: ROLES.associate,
    matters: [MATTERS.harbor],
    clearance: CLEARANCE.ordinary,
    walls: [MATTERS.coastline],
  },
  lena: {
    name: "Lena (partner, Coastline team)",
    role: ROLES.partner,
    matters: [MATTERS.coastline],
    clearance: CLEARANCE.restricted,
    walls: [MATTERS.harbor],
  },
  intern: {
    name: "Intern (no matters)",
    role: ROLES.intern,
    matters: [],
    clearance: CLEARANCE.public,
    walls: [],
  },
};

/**
 * @notice Every sample document, keyed by id.
 * @dev Building this from {@link DOCUMENTS} means a missing or repeated id fails at startup,
 *      not later as a silent hole in a summary's permission check.
 */
export const documentsById: Record<DocumentId, Document> = (() => {
  const byId = new Map(documents.map((doc) => [doc.id, doc]));
  if (byId.size !== documents.length) {
    throw new Error("Two sample documents share an id.");
  }
  const record = {} as Record<DocumentId, Document>;
  for (const id of Object.values(DOCUMENTS)) {
    const doc = byId.get(id);
    if (!doc) throw new Error(`Sample firm is missing document ${id}.`);
    record[id] = doc;
  }
  return record;
})();
