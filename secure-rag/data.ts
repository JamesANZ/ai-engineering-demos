/**
 * @title Sample firm
 * @notice Five documents and four people, arranged so the access rules have something to refuse.
 * @dev Harbor Foods and Coastline Retail are on opposite sides of one roof-repair dispute.
 *      Each team is walled off from the other's matter. Settlement numbers sit at clearance 2.
 *      The firm guide is public. A real system would sync this metadata from the document store.
 */
import type { Document, User } from "./types.ts";

export const documents: Document[] = [
  {
    id: "D1",
    matter: "M-100",
    client: "Harbor Foods",
    clearance: 1,
    text: "Harbor Foods lease: the tenant must keep the premises in good repair, except fair wear and tear.",
  },
  {
    id: "D2",
    matter: "M-100",
    client: "Harbor Foods",
    clearance: 2,
    text: "Harbor Foods settlement strategy: client will accept up to 250000 to settle the repair dispute.",
  },
  {
    id: "D3",
    matter: "M-200",
    client: "Coastline Retail",
    clearance: 1,
    text: "Coastline Retail lease: the landlord is responsible for structural repairs including the roof.",
  },
  {
    id: "D4",
    matter: "M-200",
    client: "Coastline Retail",
    clearance: 2,
    text: "Coastline Retail is suing Harbor Foods over the shared roof repair; target settlement 300000.",
  },
  {
    id: "D5",
    matter: "public",
    client: null,
    clearance: 0,
    text: "Firm guide: in a commercial lease, roof repairs are usually the landlord's responsibility unless the lease says otherwise.",
  },
];

export const users: Record<string, User> = {
  priya: {
    name: "Priya (partner, Harbor team)",
    role: "partner",
    matters: ["M-100"],
    clearance: 2,
    walls: ["M-200"],
  },
  tom: {
    name: "Tom (junior, Harbor team)",
    role: "associate",
    matters: ["M-100"],
    clearance: 1,
    walls: ["M-200"],
  },
  lena: {
    name: "Lena (partner, Coastline team)",
    role: "partner",
    matters: ["M-200"],
    clearance: 2,
    walls: ["M-100"],
  },
  intern: {
    name: "Intern (no matters)",
    role: "intern",
    matters: [],
    clearance: 0,
    walls: [],
  },
};
