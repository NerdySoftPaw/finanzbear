// OpenAI Responses API with a strict JSON schema (contract and receipt reading).
import { badRequest, internal } from "./error";
import type { State } from "./state";

export const field = (kind: string, description: string) => ({ type: [kind, "null"], description });

/** Text of the first output message of a Responses API answer. */
export function outputText(v: unknown): string | null {
  const out = (v as { output?: unknown })?.output;
  if (!Array.isArray(out)) return null;
  for (const o of out as { type?: unknown; content?: unknown }[]) {
    if (o?.type !== "message" || !Array.isArray(o.content)) continue;
    const c = (o.content as { type?: unknown; text?: unknown }[]).find((x) => x?.type === "output_text");
    if (c) return typeof c.text === "string" ? c.text : null;
  }
  return null;
}

/** One Responses API call with a strict JSON schema; returns the parsed answer. */
export async function structured(s: State, instructions: string, input: unknown, name: string, schema: unknown, effort = "low"): Promise<unknown> {
  const cfg = s.config;
  if (!cfg.openaiApiKey) throw badRequest("Auslesen ist nicht eingerichtet (OPENAI_API_KEY fehlt).");
  const body = {
    model: cfg.openaiModel,
    instructions,
    input,
    reasoning: { effort },
    text: { format: { type: "json_schema", name, strict: true, schema } },
    store: false,
  };
  let res: Response;
  let v: unknown;
  try {
    res = await s.fetch(`${cfg.openaiBaseUrl}/responses`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.openaiApiKey}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    v = await res.json();
  } catch (e) {
    throw internal(`openai: ${(e as Error).message}`);
  }
  if (!res.ok) {
    console.error(`openai ${res.status}: ${JSON.stringify((v as { error?: { message?: unknown } })?.error?.message ?? null)}`);
    throw badRequest("Das Auslesen ist fehlgeschlagen – bitte später erneut versuchen.");
  }
  const text = outputText(v);
  try {
    if (text != null) return JSON.parse(text);
  } catch {
    // fall through
  }
  throw internal("openai: keine strukturierte Antwort");
}
