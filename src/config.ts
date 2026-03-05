import { z } from "zod";
import { config as loadEnv } from "dotenv";
import { resolve } from "path";

loadEnv();

const configSchema = z.object({
  exportDir: z.string().default("./chatgpt-data-export"),
  outputDir: z.string().default("./output"),
  anthropicApiKey: z.string().optional(),
  anthropicOrgId: z.string().optional(),
  summarizationModel: z.string().default("claude-sonnet-4-20250514"),
  maxTokensPerSummary: z.coerce.number().default(4096),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const raw = {
    exportDir: overrides.exportDir ?? process.env.EXPORT_DIR,
    outputDir: overrides.outputDir ?? process.env.OUTPUT_DIR,
    anthropicApiKey: overrides.anthropicApiKey ?? process.env.ANTHROPIC_API_KEY,
    anthropicOrgId: overrides.anthropicOrgId ?? process.env.ANTHROPIC_ORG_ID,
    summarizationModel:
      overrides.summarizationModel ?? process.env.SUMMARIZATION_MODEL,
    maxTokensPerSummary:
      overrides.maxTokensPerSummary ?? process.env.MAX_TOKENS_PER_SUMMARY,
  };

  // Strip undefined values so zod defaults kick in
  const cleaned = Object.fromEntries(
    Object.entries(raw).filter(([, v]) => v !== undefined)
  );

  const config = configSchema.parse(cleaned);

  // Resolve paths relative to cwd
  config.exportDir = resolve(config.exportDir);
  config.outputDir = resolve(config.outputDir);

  return config;
}
