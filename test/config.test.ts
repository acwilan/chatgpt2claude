import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("uses defaults when no overrides or env vars are set", () => {
    delete process.env.EXPORT_DIR;
    delete process.env.OUTPUT_DIR;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.SUMMARIZATION_MODEL;
    delete process.env.MAX_TOKENS_PER_SUMMARY;

    const config = loadConfig();
    expect(config.exportDir).toContain("chatgpt-data-export");
    expect(config.outputDir).toContain("output");
    expect(config.summarizationModel).toBe("claude-sonnet-4-20250514");
    expect(config.maxTokensPerSummary).toBe(4096);
  });

  it("respects environment variables", () => {
    process.env.ANTHROPIC_API_KEY = "sk-test-key";
    process.env.ANTHROPIC_ORG_ID = "org-test";

    const config = loadConfig();
    expect(config.anthropicApiKey).toBe("sk-test-key");
    expect(config.anthropicOrgId).toBe("org-test");
  });

  it("overrides take precedence over env vars", () => {
    process.env.ANTHROPIC_API_KEY = "sk-from-env";

    const config = loadConfig({ anthropicApiKey: "sk-from-override" });
    expect(config.anthropicApiKey).toBe("sk-from-override");
  });

  it("coerces maxTokensPerSummary from string", () => {
    process.env.MAX_TOKENS_PER_SUMMARY = "8192";

    const config = loadConfig();
    expect(config.maxTokensPerSummary).toBe(8192);
  });
});
