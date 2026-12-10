type Payload = Record<string, unknown>;

function record(value: unknown): Payload {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Payload : {};
}

function creditNumber(value: unknown): number | null {
  if (typeof value === "string") {
    const text = value.trim();
    // Credits are whole units. Accept plain integers and unambiguous thousands groups.
    if (!/^\d+$/.test(text) && !/^\d{1,3}(?:,\d{3})+$/.test(text) && !/^\d{1,3}(?:\.\d{3})+$/.test(text)) return null;
    value = Number(text.replace(/[.,]/g, ""));
  }
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** V1 ceksaldo and V2 credits, including a normalized sync response. */
export function extractCreditBalance(payload: unknown): number | null {
  const root = record(payload);
  const status = String(root["status"] ?? "").toLowerCase();
  if (root["success"] === false || ["false", "failed", "error"].includes(status) || Number(root["http_status"] ?? 200) >= 400) return null;
  const data = record(root["data"]);
  for (const value of [root["credit_balance"], data["credits"], data["credit"], root["credits"], root["credit"], root["saldo"], data["saldo"]]) {
    const parsed = creditNumber(value);
    if (parsed !== null) return parsed;
  }
  return null;
}

export function getCreditBalance(provider: unknown): number | undefined {
  const root = record(provider);
  if (root["token_configured"] === false) return undefined;
  const sources = record(root["credit_sources"]);
  return extractCreditBalance(provider) ?? extractCreditBalance(root["credits"]) ??
    extractCreditBalance(sources["official"]) ?? extractCreditBalance(sources["stack"]) ?? undefined;
}

export async function requestMailketingV2Credits(token: string) {
  const response = await fetch("https://api.mailketing.co.id/api/v2/credits", {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  const data = record(await response.json().catch(() => null));
  const balance =
    response.status === 402 && data["success"] === false &&
      String(data["message"] ?? "").trim().toLowerCase() === "insufficient credits"
      ? 0
      : response.ok ? extractCreditBalance(data) : null;
  return {
    success: balance !== null,
    credit_balance: balance,
    http_status: response.status,
    message: balance !== null
      ? "Kredit Mailketing berhasil diperbarui."
      : response.ok ? "Respons API v2 tidak berisi saldo yang dapat dibaca." : `HTTP ${response.status}`,
  };
}
