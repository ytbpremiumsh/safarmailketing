import { describe, expect, it } from "vitest";
import { pickCampaignInsertFields } from "../../supabase/functions/_shared/campaign-input";

describe("campaign insert field allowlist", () => {
  it("keeps compose fields and discards caller-supplied protected fields", () => {
    expect(pickCampaignInsertFields({
      name: "Q4 update",
      subject: "News",
      html_content: "<p>Hello</p>",
      from_name: "Safar Mail",
      from_email: "news@example.com",
      attachments: [],
      scheduled_at: null,
      audience_summary: "Kontak aktif",
      id: "attacker-controlled-id",
      status: "completed",
      total_count: 0,
      sent_count: 999,
      created_by: "attacker-user",
      idempotency_key: "attacker-key",
    })).toEqual({
      name: "Q4 update",
      subject: "News",
      html_content: "<p>Hello</p>",
      from_name: "Safar Mail",
      from_email: "news@example.com",
      attachments: [],
      scheduled_at: null,
      audience_summary: "Kontak aktif",
    });
  });
});