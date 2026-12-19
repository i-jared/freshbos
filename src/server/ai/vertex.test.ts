import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  configureVertexEnv,
  DEFAULT_FAST_MODEL,
  DEFAULT_PRO_MODEL,
  extractJsonFromText,
  getVertexModelId,
  getVertexSummary,
  isVertexConfigured,
  normalizePrivateKey,
  parseServiceAccountJson,
  resetVertexTokenCache,
  resolveVertexCredentials,
  vertexProblem,
} from "./vertex";

afterEach(() => {
  configureVertexEnv(null);
  resetVertexTokenCache();
});

describe("Vertex AI configuration", () => {
  it("reports unconfigured cleanly when no credentials are set", () => {
    expect(isVertexConfigured()).toBe(false);
    expect(vertexProblem()).toMatch(/Vertex AI is not configured/);
    expect(getVertexModelId("fast")).toBe(DEFAULT_FAST_MODEL);
    expect(getVertexModelId("pro")).toBe(DEFAULT_PRO_MODEL);
    expect(getVertexSummary()).toEqual({
      configured: false,
      project: null,
      location: "global",
      fastModel: "gemini-helium",
      proModel: "gemini-4-neon",
    });
  });

  it("resolves credentials from configured Worker env vars", () => {
    configureVertexEnv({
      GOOGLE_VERTEX_PROJECT: "acme-cloud-123",
      GOOGLE_VERTEX_LOCATION: "global",
      GOOGLE_CLIENT_EMAIL: "vertex-bot@example.com",
      GOOGLE_PRIVATE_KEY: String.raw`-----BEGIN PRIVATE KEY-----\nFAKEKEY\n-----END PRIVATE KEY-----`,
      AI_FAST_MODEL: "gemini-helium",
      AI_PRO_MODEL: "gemini-4-neon",
    });

    expect(isVertexConfigured()).toBe(true);
    expect(vertexProblem()).toBeNull();
    const creds = resolveVertexCredentials();
    expect(creds).toMatchObject({
      project: "acme-cloud-123",
      location: "global",
      clientEmail: "vertex-bot@example.com",
      fastModel: "gemini-helium",
      proModel: "gemini-4-neon",
    });
    expect(creds?.privateKey).toContain("\nFAKEKEY\n");
  });

  it("parses service account JSON overrides cleanly", () => {
    const json = JSON.stringify({
      project_id: "override-proj",
      client_email: "sa@example.org",
      private_key: String.raw`-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----`,
      private_key_id: "kid-1",
    });
    const parsed = parseServiceAccountJson(json);
    expect(parsed).toMatchObject({
      project: "override-proj",
      clientEmail: "sa@example.org",
      privateKeyId: "kid-1",
    });
    expect(isVertexConfigured(null, json)).toBe(true);
    expect(parseServiceAccountJson("not-json")).toBeNull();
  });

  it("normalizes escaped newlines in private keys", () => {
    expect(normalizePrivateKey(String.raw`line1\nline2\n`)).toBe("line1\nline2");
  });

  it("extracts JSON from plain text, fenced code blocks, and prose", () => {
    expect(extractJsonFromText('{"ok": true}')).toEqual({ ok: true });
    expect(extractJsonFromText('Here you go:\n```json\n{"total": 42.5}\n```')).toEqual({
      total: 42.5,
    });
    expect(extractJsonFromText("Result: [1, 2, 3] done.")).toEqual([1, 2, 3]);
    expect(extractJsonFromText("no json here")).toBeNull();
  });
});
