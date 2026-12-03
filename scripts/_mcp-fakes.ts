/**
 * Shared fakes for the Claude connector tests (not a test file itself).
 * Every dep records its call and the actor it ran as; nothing touches a DB.
 */
import type { McpDeps, ToolOutput } from "../src/lib/mcp/tools";
import { getRequestActor, type RequestActor } from "../src/lib/request-actor";

export const ACTOR: RequestActor = {
  userId: "00000000-0000-4000-8000-000000000001",
  email: "iva@example.com",
  displayName: "Ива",
  role: "worker",
  via: "claude",
  tokenId: "abc123",
};

export type Call = { dep: keyof McpDeps; args: unknown; actorId: string | null };

export function makeFakeDeps(calls: Call[] = []): McpDeps {
  const rec =
    (dep: keyof McpDeps) =>
    async (args?: unknown): Promise<ToolOutput> => {
      const actorId = getRequestActor()?.userId ?? null;
      calls.push({ dep, args, actorId });
      return { text: `${dep} ok`, data: { dep, actorId } };
    };
  return {
    competitorPrices: rec("competitorPrices"),
    findProduct: rec("findProduct"),
    approvalOverview: rec("approvalOverview"),
    reviewRows: rec("reviewRows"),
    zaRedakcia: rec("zaRedakcia"),
    blogList: rec("blogList"),
    blogRead: rec("blogRead"),
    socialPlan: rec("socialPlan"),
    newsDigest: rec("newsDigest"),
    creditsBalance: rec("creditsBalance"),
    jobStatus: rec("jobStatus"),
    photoCandidates: rec("photoCandidates"),
    generateImages: rec("generateImages"),
    generateDescription: rec("generateDescription"),
    markRows: rec("markRows"),
    blogCreateDraft: rec("blogCreateDraft"),
    blogReviseDraft: rec("blogReviseDraft"),
    blogEditText: rec("blogEditText"),
    socialDraftFromSlot: rec("socialDraftFromSlot"),
    createChangeRequest: rec("createChangeRequest"),
  };
}
