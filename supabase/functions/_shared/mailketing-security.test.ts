import { describe, expect, it } from "vitest";
import {
  collectRequestedContactIds,
  isActiveCampaignContact,
  isAdminOnlyAction,
  isSavedActiveSubscriber,
  isVerifiedSendTestTarget,
  prepareActiveCampaignRecipients,
  type ContactForSending,
} from "./mailketing-security";

const activeContact: ContactForSending = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "member@example.com",
  status: "active",
  workspace_sender: "news@example.com",
};

describe("Mailketing outbound safeguards", () => {
  it("allows test mail only to the authenticated user's confirmed email", () => {
    expect(isVerifiedSendTestTarget("Member@Example.com", "2026-01-01", " member@example.com ")).toBe(true);
    expect(isVerifiedSendTestTarget("member@example.com", null, "member@example.com")).toBe(false);
    expect(isVerifiedSendTestTarget("member@example.com", "2026-01-01", "other@example.com")).toBe(false);
  });

  it("makes sender verification an admin-only action", () => {
    expect(isAdminOnlyAction("verify-corporate")).toBe(true);
    expect(isAdminOnlyAction("send-test")).toBe(false);
  });

  it("accepts provider subscribers only when their address belongs to an active saved contact", () => {
    expect(isSavedActiveSubscriber(activeContact, " MEMBER@example.com ")).toBe(true);
    expect(isSavedActiveSubscriber({ ...activeContact, status: "unsubscribed" }, activeContact.email)).toBe(false);
    expect(isSavedActiveSubscriber(activeContact, "not-a-contact@example.com")).toBe(false);
    expect(isSavedActiveSubscriber(null, activeContact.email)).toBe(false);
  });

  it("builds campaign recipients from active contacts in the selected sender workspace", () => {
    const otherWorkspace = {
      ...activeContact,
      id: "22222222-2222-4222-8222-222222222222",
      email: "other@example.com",
      workspace_sender: "other@example.com",
    };
    const result = prepareActiveCampaignRecipients([
      { contact_id: activeContact.id, email: "attacker@example.com" },
      { email: "arbitrary@example.com" },
      { contact_id: otherWorkspace.id },
      { contact_id: "33333333-3333-4333-8333-333333333333" },
    ], [activeContact, otherWorkspace], "news@example.com");

    expect(result.recipients).toEqual([
      { contact_id: activeContact.id, email: activeContact.email, variables: {} },
    ]);
    expect(result.rejectedCount).toBe(3);
    expect(collectRequestedContactIds([{ contact_id: activeContact.id }, { email: "free@example.com" }]))
      .toEqual([activeContact.id]);
  });

  it("blocks queued sends when the contact is missing, inactive, changed, or outside the sender workspace", () => {
    expect(isActiveCampaignContact(activeContact, activeContact.email, "news@example.com")).toBe(true);
    expect(isActiveCampaignContact(null, activeContact.email, "news@example.com")).toBe(false);
    expect(isActiveCampaignContact({ ...activeContact, status: "inactive" }, activeContact.email, "news@example.com")).toBe(false);
    expect(isActiveCampaignContact(activeContact, "different@example.com", "news@example.com")).toBe(false);
    expect(isActiveCampaignContact(activeContact, activeContact.email, "other@example.com")).toBe(false);
  });
});