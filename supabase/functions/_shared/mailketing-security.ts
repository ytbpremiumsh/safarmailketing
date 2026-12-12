const adminOnlyActions = new Set([
  "get-settings",
  "save-settings",
  "retry",
  "process-queue",
  "pause-campaign",
  "resume-campaign",
  "cancel-campaign",
  "list-users",
  "create-user",
  "update-user",
  "verify-corporate",
]);

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ContactForSending = {
  id: string;
  email: string;
  status: string;
  workspace_sender: string;
};

export function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isAdminOnlyAction(action: unknown): boolean {
  return adminOnlyActions.has(String(action ?? ""));
}

export function isVerifiedSendTestTarget(
  accountEmail: unknown,
  emailConfirmedAt: unknown,
  requestedRecipient: unknown,
): boolean {
  const verifiedEmail = normalizeEmail(accountEmail);
  return Boolean(
    emailConfirmedAt &&
      emailPattern.test(verifiedEmail) &&
      normalizeEmail(requestedRecipient) === verifiedEmail,
  );
}

export function collectRequestedContactIds(requested: unknown[]): string[] {
  const ids = new Set<string>();
  for (const value of requested) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const contactId = (value as Record<string, unknown>)["contact_id"];
    if (typeof contactId === "string" && uuidPattern.test(contactId.trim())) {
      ids.add(contactId.trim().toLowerCase());
    }
  }
  return [...ids];
}

export function isActiveCampaignContact(
  contact: ContactForSending | null | undefined,
  expectedEmail?: unknown,
  expectedWorkspaceSender?: unknown,
): contact is ContactForSending {
  if (!contact || contact.status !== "active") return false;
  const email = normalizeEmail(contact.email);
  if (!emailPattern.test(email)) return false;
  if (expectedEmail !== undefined && email !== normalizeEmail(expectedEmail)) return false;
  if (
    expectedWorkspaceSender !== undefined &&
    normalizeEmail(contact.workspace_sender) !== normalizeEmail(expectedWorkspaceSender)
  ) return false;
  return true;
}

export function isSavedActiveSubscriber(
  contact: ContactForSending | null | undefined,
  requestedEmail: unknown,
): contact is ContactForSending {
  return isActiveCampaignContact(contact, requestedEmail);
}

export function prepareActiveCampaignRecipients(
  requested: unknown[],
  contacts: ContactForSending[],
  workspaceSender: unknown,
): { recipients: Array<{ contact_id: string; email: string; variables: Record<string, unknown> }>; rejectedCount: number } {
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const seen = new Set<string>();
  const recipients: Array<{ contact_id: string; email: string; variables: Record<string, unknown> }> = [];
  let rejectedCount = 0;

  for (const value of requested) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      rejectedCount += 1;
      continue;
    }
    const row = value as Record<string, unknown>;
    const rawContactId = row["contact_id"];
    if (typeof rawContactId !== "string" || !uuidPattern.test(rawContactId.trim())) {
      rejectedCount += 1;
      continue;
    }
    const contactId = rawContactId.trim().toLowerCase();
    if (seen.has(contactId)) continue;
    seen.add(contactId);

    const contact = contactsById.get(contactId);
    if (!isActiveCampaignContact(contact, undefined, workspaceSender)) {
      rejectedCount += 1;
      continue;
    }
    const variables = row["variables"];
    recipients.push({
      contact_id: contact.id,
      email: normalizeEmail(contact.email),
      variables: variables && typeof variables === "object" && !Array.isArray(variables)
        ? variables as Record<string, unknown>
        : {},
    });
  }

  return { recipients, rejectedCount };
}