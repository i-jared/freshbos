/**
 * Google Cloud Vertex AI inference client for Cloudflare Workers / workerd / Miniflare.
 *
 * Uses Web Crypto RS256 service-account JWT signing and short-lived OAuth2 access tokens
 * (cached per service account email) so it works identically in workerd, Docker Miniflare,
 * and Node without pulling in Node-only Google auth packages.
 *
 * Default models (global endpoint):
 *   - fast: gemini-helium   (low-latency chat, categorization, receipt vision, NL capture)
 *   - pro:  gemini-4-neon   (deep financial analysis, close audit, CFO brief, variance analysis)
 */
import { createGoogleVertex } from "@ai-sdk/google-vertex/edge";
import { BaseEvaluateAdapter, buildBaseUsage } from "@tanstack/ai";
import type { EvaluateAdapterResult, EvaluateOptions, WireAnswer } from "@tanstack/ai/adapters";
import { generateText } from "ai";

export type VertexModelTier = "fast" | "pro";

export const DEFAULT_VERTEX_LOCATION = "global";
export const DEFAULT_FAST_MODEL = "gemini-helium";
export const DEFAULT_PRO_MODEL = "gemini-4-neon";

export type VertexCredentials = {
  project: string;
  location: string;
  clientEmail: string;
  privateKey: string;
  privateKeyId?: string;
  fastModel: string;
  proModel: string;
};

type TokenCache = {
  token: string;
  expiresAt: number;
  email: string;
};

let envVars: Record<string, string> = {};
let cachedToken: TokenCache | null = null;

/** Passed from Worker/DO startup (same pattern as configureEmailRuntime / configureAiBinding). */
export function configureVertexEnv(vars: Record<string, unknown> | null | undefined): void {
  const next: Record<string, string> = {};
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      if (typeof v === "string" && v.trim()) next[k] = v.trim();
    }
  }
  envVars = next;
  cachedToken = null;
}

/** Test hook: clear cached OAuth2 token between test cases. */
export function resetVertexTokenCache(): void {
  cachedToken = null;
}

export function normalizePrivateKey(raw: string): string {
  return raw.replaceAll(String.raw`\n`, "\n").trim();
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = normalizePrivateKey(pem)
    .replaceAll("-----BEGIN PRIVATE KEY-----", "")
    .replaceAll("-----END PRIVATE KEY-----", "")
    .replaceAll(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/** Parses an optional Google Service Account JSON string (e.g. from Settings → AI). */
export function parseServiceAccountJson(
  raw: string | null | undefined,
): Partial<VertexCredentials> | null {
  const trimmed = raw?.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const project = typeof parsed.project_id === "string" ? parsed.project_id.trim() : "";
    const clientEmail = typeof parsed.client_email === "string" ? parsed.client_email.trim() : "";
    const privateKey = typeof parsed.private_key === "string" ? parsed.private_key.trim() : "";
    const privateKeyId =
      typeof parsed.private_key_id === "string" ? parsed.private_key_id.trim() : undefined;
    if (!project || !clientEmail || !privateKey) return null;
    return { project, clientEmail, privateKey, privateKeyId };
  } catch {
    return null;
  }
}

/** Resolves Vertex credentials from explicit env/override object or configured process env. */
export function resolveVertexCredentials(
  override?: Record<string, unknown> | null,
  serviceAccountJson?: string | null,
): VertexCredentials | null {
  const src: Record<string, string> = { ...envVars };
  if (override) {
    for (const [k, v] of Object.entries(override)) {
      if (typeof v === "string" && v.trim()) src[k] = v.trim();
    }
  }
  const fromJson = parseServiceAccountJson(serviceAccountJson);
  const project = fromJson?.project || src.GOOGLE_VERTEX_PROJECT || "";
  const clientEmail = fromJson?.clientEmail || src.GOOGLE_CLIENT_EMAIL || "";
  const privateKey = fromJson?.privateKey || src.GOOGLE_PRIVATE_KEY || "";
  const privateKeyId = fromJson?.privateKeyId || src.GOOGLE_PRIVATE_KEY_ID || undefined;
  if (!project || !clientEmail || !privateKey) return null;

  return {
    project,
    location: src.GOOGLE_VERTEX_LOCATION || DEFAULT_VERTEX_LOCATION,
    clientEmail,
    privateKey: normalizePrivateKey(privateKey),
    privateKeyId,
    fastModel: src.AI_FAST_MODEL || DEFAULT_FAST_MODEL,
    proModel: src.AI_PRO_MODEL || DEFAULT_PRO_MODEL,
  };
}

export function isVertexConfigured(
  override?: Record<string, unknown> | null,
  serviceAccountJson?: string | null,
): boolean {
  return resolveVertexCredentials(override, serviceAccountJson) !== null;
}

export function vertexProblem(
  override?: Record<string, unknown> | null,
  serviceAccountJson?: string | null,
): string | null {
  if (isVertexConfigured(override, serviceAccountJson)) return null;
  return "Google Cloud Vertex AI is not configured. Mount a service account key (GOOGLE_SA_KEY_FILE / GOOGLE_VERTEX_PROJECT, GOOGLE_CLIENT_EMAIL, GOOGLE_PRIVATE_KEY) or paste a service account JSON key in Settings → AI.";
}

export function getVertexModelId(
  tier: VertexModelTier = "fast",
  override?: Record<string, unknown> | null,
): string {
  const cfg = resolveVertexCredentials(override);
  if (tier === "pro") {
    return (
      cfg?.proModel ||
      (typeof override?.AI_PRO_MODEL === "string" && override.AI_PRO_MODEL.trim()) ||
      envVars.AI_PRO_MODEL ||
      DEFAULT_PRO_MODEL
    );
  }
  return (
    cfg?.fastModel ||
    (typeof override?.AI_FAST_MODEL === "string" && override.AI_FAST_MODEL.trim()) ||
    envVars.AI_FAST_MODEL ||
    DEFAULT_FAST_MODEL
  );
}

export function getVertexSummary(override?: Record<string, unknown> | null) {
  const cfg = resolveVertexCredentials(override);
  return {
    configured: cfg !== null,
    project: cfg?.project ?? null,
    location: cfg?.location ?? DEFAULT_VERTEX_LOCATION,
    fastModel: getVertexModelId("fast", override),
    proModel: getVertexModelId("pro", override),
  };
}

/**
 * Signs a service-account JWT via Web Crypto and exchanges it for a short-lived Google OAuth2
 * access token. Cached per service account email until 90 seconds before expiry.
 */
export async function getGoogleAccessToken(
  cfg: VertexCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.email === cfg.clientEmail && cachedToken.expiresAt > now + 90) {
    return cachedToken.token;
  }

  const header = {
    alg: "RS256",
    typ: "JWT",
    ...(cfg.privateKeyId ? { kid: cfg.privateKeyId } : {}),
  };

  const payload = {
    iss: cfg.clientEmail,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3500,
  };

  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;
  const keyBuffer = pemToArrayBuffer(cfg.privateKey);
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );

  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(
      `Google OAuth2 token exchange failed (${tokenRes.status}): ${errText.slice(0, 300)}`,
    );
  }

  const tokenJson = (await tokenRes.json()) as { access_token: string; expires_in?: number };
  cachedToken = {
    token: tokenJson.access_token,
    expiresAt: now + (tokenJson.expires_in ?? 3500),
    email: cfg.clientEmail,
  };
  return tokenJson.access_token;
}

/** Builds an @ai-sdk/google-vertex/edge provider routed to the configured project & location. */
export function createVertexProvider(cfg: VertexCredentials) {
  const host =
    cfg.location === "global"
      ? "aiplatform.googleapis.com"
      : `${cfg.location}-aiplatform.googleapis.com`;

  return createGoogleVertex({
    project: cfg.project,
    location: cfg.location,
    baseURL: `https://${host}/v1beta1/projects/${cfg.project}/locations/${cfg.location}/publishers/google`,
    googleCredentials: {
      clientEmail: cfg.clientEmail,
      privateKey: cfg.privateKey,
      privateKeyId: cfg.privateKeyId,
    },
    headers: async () => ({
      Authorization: `Bearer ${await getGoogleAccessToken(cfg)}`,
    }),
  });
}

export function getVertexModel(
  tierOrModel: VertexModelTier | string = "fast",
  override?: Record<string, unknown> | null,
  serviceAccountJson?: string | null,
) {
  const cfg = resolveVertexCredentials(override, serviceAccountJson);
  if (!cfg) throw new Error(vertexProblem(override, serviceAccountJson)!);
  const modelId =
    tierOrModel === "fast"
      ? cfg.fastModel
      : tierOrModel === "pro"
        ? cfg.proModel
        : tierOrModel.trim() || cfg.fastModel;
  return createVertexProvider(cfg)(modelId);
}

export function getVertexThinkingOptions(tier: VertexModelTier = "fast") {
  return {
    google: {
      thinkingConfig: {
        thinkingLevel: tier === "pro" ? ("medium" as const) : ("low" as const),
      },
    },
  };
}

/** Extracts the outermost JSON object or array from a model text reply. */
export function extractJsonFromText(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const startObj = candidate.indexOf("{");
    const endObj = candidate.lastIndexOf("}");
    if (startObj >= 0 && endObj > startObj) {
      try {
        return JSON.parse(candidate.slice(startObj, endObj + 1));
      } catch {
        // fall through
      }
    }
    const startArr = candidate.indexOf("[");
    const endArr = candidate.lastIndexOf("]");
    if (startArr >= 0 && endArr > startArr) {
      try {
        return JSON.parse(candidate.slice(startArr, endArr + 1));
      } catch {
        // fall through
      }
    }
    return null;
  }
}

/**
 * Generates structured JSON with Vertex AI Gemini 4 (Helium or Neon).
 * Supports text prompts as well as multimodal file parts (images / PDFs).
 */
export async function generateVertexJson(opts: {
  prompt: string;
  system?: string;
  tier?: VertexModelTier;
  model?: string;
  file?: { bytes: Uint8Array; mediaType: string };
  envOverride?: Record<string, unknown> | null;
  serviceAccountJson?: string | null;
  maxOutputTokens?: number;
}): Promise<{
  data: unknown;
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}> {
  const cfg = resolveVertexCredentials(opts.envOverride, opts.serviceAccountJson);
  if (!cfg) throw new Error(vertexProblem(opts.envOverride, opts.serviceAccountJson)!);
  const tier: VertexModelTier = opts.tier ?? "fast";
  const modelId = opts.model?.trim() || (tier === "pro" ? cfg.proModel : cfg.fastModel);
  const model = createVertexProvider(cfg)(modelId);

  const userContent: Array<
    { type: "text"; text: string } | { type: "file"; data: Uint8Array; mediaType: string }
  > = [{ type: "text", text: opts.prompt }];
  if (opts.file) {
    userContent.push({
      type: "file",
      data: opts.file.bytes,
      mediaType: opts.file.mediaType,
    });
  }

  const result = await generateText({
    model,
    system: opts.system,
    messages: [{ role: "user", content: userContent }],
    maxOutputTokens: opts.maxOutputTokens ?? 2048,
    providerOptions: getVertexThinkingOptions(tier),
  });

  return {
    data: extractJsonFromText(result.text),
    text: result.text,
    model: modelId,
    inputTokens: result.usage?.inputTokens ?? 0,
    outputTokens: result.usage?.outputTokens ?? 0,
  };
}

/**
 * TanStack AI `BaseEvaluateAdapter` powered by Google Cloud Vertex AI (Gemini 4 Helium / Neon).
 * Lets all of Freshbos's existing `decide()` expense & bank categorization pipelines run directly
 * on the user's Google Cloud account with calibrated confidence probabilities.
 */
export class VertexDecisionAdapter extends BaseEvaluateAdapter<string> {
  readonly name = "vertex";

  constructor(
    model: string,
    private readonly serviceAccountJson: string | null = null,
  ) {
    super(undefined, model);
  }

  async evaluate(options: EvaluateOptions): Promise<EvaluateAdapterResult> {
    const prompt = [
      "You are an expert small-business bookkeeper classifying an accounting record.",
      "Answer every question in `questions` strictly using one of its option keys.",
      "Return ONLY valid JSON with shape:",
      '{"answers": {"<questionId>": {"choice": "<optionKey>", "confidence": 0.0-1.0, "probabilities": {"<optionKey>": 0.0-1.0}}}}',
      "Probabilities across options should sum to approximately 1.0. Be calibrated: only assign >= 0.85 when the category is clear from the merchant, description, and amount.",
      "",
      `State: ${JSON.stringify(options.state)}`,
      `Questions: ${JSON.stringify(options.questions)}`,
    ].join("\n");

    const { data, model, inputTokens, outputTokens } = await generateVertexJson({
      prompt,
      model: options.model,
      tier: options.model === DEFAULT_PRO_MODEL ? "pro" : "fast",
      serviceAccountJson: this.serviceAccountJson,
      maxOutputTokens: 1024,
    });

    const parsed = (data && typeof data === "object" ? data : {}) as {
      answers?: Record<string, Record<string, unknown>>;
    };
    const rawAnswers = parsed.answers ?? {};
    const answers: Record<string, WireAnswer> = {};

    for (const [id, q] of Object.entries(options.questions)) {
      const a = rawAnswers[id] ?? {};
      const criteria =
        "criteria" in q && q.criteria && typeof q.criteria === "object"
          ? (q.criteria as Record<string, string>)
          : {};
      const validKeys = Object.keys(criteria);
      let choice = typeof a.choice === "string" ? a.choice : "";
      if (validKeys.length > 0 && !validKeys.includes(choice)) {
        choice = validKeys.includes("none") ? "none" : validKeys[0];
      }
      const rawConf = Number(a.confidence);
      const confidence = Number.isFinite(rawConf) ? Math.min(1, Math.max(0, rawConf)) : 0.7;
      const probabilities: Record<string, number> = {};
      if (a.probabilities && typeof a.probabilities === "object") {
        for (const [k, v] of Object.entries(a.probabilities as Record<string, unknown>)) {
          const n = Number(v);
          if (Number.isFinite(n) && n >= 0) probabilities[k] = Math.min(1, n);
        }
      }
      if (choice && probabilities[choice] === undefined) {
        probabilities[choice] = confidence;
      }
      answers[id] = {
        type: q.type,
        choice,
        confidence,
        probabilities,
      } as unknown as WireAnswer;
    }

    return {
      model,
      answers,
      usage: buildBaseUsage({
        promptTokens: inputTokens,
        completionTokens: outputTokens,
        totalTokens: inputTokens + outputTokens,
      }),
    };
  }
}
