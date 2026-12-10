const campaignInsertFields = [
  "name",
  "subject",
  "html_content",
  "from_name",
  "from_email",
  "attachments",
  "scheduled_at",
  "audience_summary",
] as const;

/** Copy only campaign fields that the compose screen is allowed to supply. */
export function pickCampaignInsertFields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};

  const source = value as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  for (const field of campaignInsertFields) {
    if (Object.prototype.hasOwnProperty.call(source, field)) {
      fields[field] = source[field];
    }
  }
  return fields;
}