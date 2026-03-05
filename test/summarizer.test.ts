import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  summarizeProject,
  writeSummaryToDisk,
  loadCachedProjectSummary,
} from "../src/summarizer.js";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import type { Project, ProjectSummary, ConversationSummary } from "../src/types.js";
import type { Config } from "../src/config.js";

// Mock the Anthropic SDK
vi.mock("@anthropic-ai/sdk", () => {
  return {
    default: vi.fn().mockImplementation(() => ({
      messages: {
        create: vi.fn().mockResolvedValue({
          content: [
            {
              type: "text",
              text: '{"inferredName":"Test Project","description":"A test","contextDocument":"# Context"}',
            },
          ],
        }),
      },
    })),
  };
});

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    exportDir: "/tmp/fake",
    outputDir: "/tmp/fake-output",
    anthropicApiKey: "sk-test",
    anthropicOrgId: "org-test",
    summarizationModel: "claude-sonnet-4-20250514",
    maxTokensPerSummary: 4096,
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    templateId: "g-p-test123",
    conversations: [
      {
        id: "conv-1",
        title: "First Conversation",
        messages: [
          { role: "user", content: "Hello", timestamp: 1700000001 },
          { role: "assistant", content: "Hi there", timestamp: 1700000002 },
        ],
        createTime: 1700000000,
      },
      {
        id: "conv-2",
        title: "Second Conversation",
        messages: [
          { role: "user", content: "Another question", timestamp: 1700000010 },
          { role: "assistant", content: "Another answer", timestamp: 1700000011 },
        ],
        createTime: 1700000005,
      },
    ],
    ...overrides,
  };
}

function makeSummary(): ProjectSummary {
  return {
    inferredName: "Test Project",
    description: "A test project",
    contextDocument: "# Context\n\nSome context here.",
    conversationCount: 2,
    templateId: "g-p-test123",
    conversationSummaries: [
      { id: "conv-1", title: "First Conversation", summary: "Summary 1" },
      { id: "conv-2", title: "Second Conversation", summary: "Summary 2" },
    ],
  };
}

describe("loadCachedProjectSummary", () => {
  it("returns null when no cache exists", () => {
    const dir = mkdtempSync(join(tmpdir(), "chatgpt2claude-test-"));
    expect(loadCachedProjectSummary(dir, "g-p-nonexistent")).toBeNull();
  });

  it("returns cached summary when it exists", () => {
    const dir = mkdtempSync(join(tmpdir(), "chatgpt2claude-test-"));
    const projectDir = join(dir, "g-p-test123");
    mkdirSync(projectDir, { recursive: true });
    const summary = makeSummary();
    writeFileSync(
      join(projectDir, "summary.json"),
      JSON.stringify(summary),
      "utf-8"
    );

    const result = loadCachedProjectSummary(dir, "g-p-test123");
    expect(result).not.toBeNull();
    expect(result!.inferredName).toBe("Test Project");
    expect(result!.conversationSummaries).toHaveLength(2);
  });

  it("returns null for corrupt JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "chatgpt2claude-test-"));
    const projectDir = join(dir, "g-p-test123");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, "summary.json"), "NOT JSON", "utf-8");

    expect(loadCachedProjectSummary(dir, "g-p-test123")).toBeNull();
  });
});

describe("summarizeProject idempotency", () => {
  it("skips project if summary.json already exists", async () => {
    const outputDir = mkdtempSync(join(tmpdir(), "chatgpt2claude-test-"));
    const projectDir = join(outputDir, "g-p-test123");
    mkdirSync(projectDir, { recursive: true });
    const summary = makeSummary();
    writeFileSync(
      join(projectDir, "summary.json"),
      JSON.stringify(summary),
      "utf-8"
    );

    const config = makeConfig();
    const project = makeProject();
    let projectCachedCalled = false;

    const result = await summarizeProject(project, config, {
      outputDir,
      onProjectCached: () => {
        projectCachedCalled = true;
      },
    });

    expect(projectCachedCalled).toBe(true);
    expect(result.inferredName).toBe("Test Project");
  });

  it("skips individual conversations that are already cached", async () => {
    const outputDir = mkdtempSync(join(tmpdir(), "chatgpt2claude-test-"));
    const convsDir = join(outputDir, "g-p-test123", "conversations");
    mkdirSync(convsDir, { recursive: true });

    // Cache only the first conversation
    const cachedConv: ConversationSummary = {
      id: "conv-1",
      title: "First Conversation",
      summary: "Cached summary for conv-1",
    };
    writeFileSync(
      join(convsDir, "conv-1.json"),
      JSON.stringify(cachedConv),
      "utf-8"
    );

    const config = makeConfig();
    const project = makeProject();
    const cachedConvs: string[] = [];
    const freshConvs: string[] = [];

    const result = await summarizeProject(project, config, {
      outputDir,
      onConversationCached: (_pid, title) => {
        cachedConvs.push(title);
      },
      onConversationDone: (_pid, title) => {
        freshConvs.push(title);
      },
    });

    // conv-1 should have been loaded from cache, conv-2 should have been summarized fresh
    expect(cachedConvs).toEqual(["First Conversation"]);
    expect(freshConvs).toEqual(["Second Conversation"]);
    expect(result.conversationSummaries).toHaveLength(2);

    // conv-2 should now also be cached on disk
    expect(existsSync(join(convsDir, "conv-2.json"))).toBe(true);
  });

  it("re-summarizes everything with force flag", async () => {
    const outputDir = mkdtempSync(join(tmpdir(), "chatgpt2claude-test-"));
    const projectDir = join(outputDir, "g-p-test123");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(
      join(projectDir, "summary.json"),
      JSON.stringify(makeSummary()),
      "utf-8"
    );

    const config = makeConfig();
    const project = makeProject();
    let projectCachedCalled = false;
    const freshConvs: string[] = [];

    await summarizeProject(project, config, {
      outputDir,
      force: true,
      onProjectCached: () => {
        projectCachedCalled = true;
      },
      onConversationDone: (_pid, title) => {
        freshConvs.push(title);
      },
    });

    expect(projectCachedCalled).toBe(false);
    expect(freshConvs).toHaveLength(2);
  });
});

describe("writeSummaryToDisk", () => {
  it("writes summary.json, context.md, and conversation files", () => {
    const outputDir = mkdtempSync(join(tmpdir(), "chatgpt2claude-test-"));
    const summary = makeSummary();

    const projectDir = writeSummaryToDisk(summary, outputDir);

    expect(existsSync(join(projectDir, "summary.json"))).toBe(true);
    expect(existsSync(join(projectDir, "context.md"))).toBe(true);
    expect(existsSync(join(projectDir, "conversations"))).toBe(true);

    const written: ProjectSummary = JSON.parse(
      readFileSync(join(projectDir, "summary.json"), "utf-8")
    );
    expect(written.inferredName).toBe("Test Project");
    expect(written.conversationSummaries).toHaveLength(2);
  });
});
