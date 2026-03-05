import Anthropic from "@anthropic-ai/sdk";
import { writeFileSync, readFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
import type {
  Project,
  Conversation,
  ProjectSummary,
  ConversationSummary,
} from "./types.js";
import type { Config } from "./config.js";

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .substring(0, 60);
}

/**
 * Format a conversation into a compact text representation for the LLM.
 */
function formatConversation(conv: Conversation, maxChars = 30000): string {
  let text = `## ${conv.title}\n\n`;

  for (const msg of conv.messages) {
    const prefix = msg.role === "user" ? "**User:**" : "**Assistant:**";
    text += `${prefix} ${msg.content}\n\n`;

    if (text.length > maxChars) {
      text += "\n[...conversation truncated for length...]\n";
      break;
    }
  }

  return text;
}

/**
 * Summarize a single conversation using Claude.
 */
async function summarizeConversation(
  client: Anthropic,
  conv: Conversation,
  model: string,
  maxTokens: number
): Promise<ConversationSummary> {
  const formatted = formatConversation(conv);

  const response = await client.messages.create({
    model,
    max_tokens: maxTokens,
    messages: [
      {
        role: "user",
        content: `Summarize the following ChatGPT conversation into key takeaways. Focus on:
- Topics discussed and decisions made
- User preferences, patterns, and requirements stated
- Technical details, code patterns, or configurations mentioned
- Any actionable knowledge that would be useful as project context

Be concise but comprehensive. Output as a markdown section.

---

${formatted}`,
      },
    ],
  });

  const summary =
    response.content[0].type === "text" ? response.content[0].text : "";

  return {
    id: conv.id,
    title: conv.title,
    summary,
  };
}

/**
 * Synthesize all conversation summaries into a project-level summary
 * with inferred name and description.
 */
async function synthesizeProject(
  client: Anthropic,
  templateId: string,
  conversationSummaries: ConversationSummary[],
  conversationTitles: string[],
  model: string,
  maxTokens: number
): Promise<Omit<ProjectSummary, "conversationSummaries">> {
  const summariesText = conversationSummaries
    .map((cs, i) => `### ${i + 1}. ${cs.title}\n\n${cs.summary}`)
    .join("\n\n---\n\n");

  const titlesText = conversationTitles.join(", ");

  const response = await client.messages.create({
    model,
    max_tokens: maxTokens,
    messages: [
      {
        role: "user",
        content: `You are analyzing a group of related ChatGPT conversations that all belong to the same "project". Your job is to:

1. **Infer a short, descriptive project name** based on the conversation topics
2. **Write a 1-2 sentence project description**
3. **Create a comprehensive project context document** that synthesizes all the knowledge from these conversations into a single, well-organized reference

The context document should be structured as markdown and include:
- Project overview and purpose
- Key decisions and preferences
- Technical details (tools, frameworks, patterns used)
- Important context that would help an AI assistant continue working on this project

Conversation titles in this group: ${titlesText}

---

Here are the individual conversation summaries:

${summariesText}

---

Respond in the following JSON format (no markdown code fences):
{
  "inferredName": "Project Name",
  "description": "1-2 sentence description",
  "contextDocument": "Full markdown context document..."
}`,
      },
    ],
  });

  const responseText =
    response.content[0].type === "text" ? response.content[0].text : "{}";

  try {
    const parsed = JSON.parse(responseText);
    return {
      inferredName: parsed.inferredName ?? `Project ${templateId.slice(-8)}`,
      description: parsed.description ?? "",
      contextDocument: parsed.contextDocument ?? "",
      conversationCount: conversationSummaries.length,
      templateId,
    };
  } catch {
    return {
      inferredName: `Project ${templateId.slice(-8)}`,
      description: "Failed to parse project synthesis",
      contextDocument: responseText,
      conversationCount: conversationSummaries.length,
      templateId,
    };
  }
}

export interface SummarizeOptions {
  outputDir?: string;
  force?: boolean;
  onConversationDone?: (
    projectId: string,
    convTitle: string,
    current: number,
    total: number
  ) => void;
  onConversationCached?: (
    projectId: string,
    convTitle: string,
    current: number,
    total: number
  ) => void;
  onProjectDone?: (
    projectId: string,
    inferredName: string,
    current: number,
    total: number
  ) => void;
  onProjectCached?: (
    projectId: string,
    inferredName: string
  ) => void;
}

/**
 * Get the path for a cached conversation summary JSON file.
 */
function convSummaryPath(outputDir: string, templateId: string, convId: string): string {
  return join(outputDir, templateId, "conversations", `${convId}.json`);
}

/**
 * Try to load a cached conversation summary from disk.
 */
function loadCachedConvSummary(
  outputDir: string,
  templateId: string,
  convId: string
): ConversationSummary | null {
  const path = convSummaryPath(outputDir, templateId, convId);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as ConversationSummary;
  } catch {
    return null;
  }
}

/**
 * Write a single conversation summary to disk immediately.
 */
function cacheConvSummary(
  outputDir: string,
  templateId: string,
  summary: ConversationSummary
): void {
  const dir = join(outputDir, templateId, "conversations");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    convSummaryPath(outputDir, templateId, summary.id),
    JSON.stringify(summary, null, 2),
    "utf-8"
  );
}

/**
 * Try to load a fully completed ProjectSummary from disk.
 */
export function loadCachedProjectSummary(
  outputDir: string,
  templateId: string
): ProjectSummary | null {
  const path = join(outputDir, templateId, "summary.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as ProjectSummary;
  } catch {
    return null;
  }
}

/**
 * Summarize a single project: per-conversation summaries → project synthesis.
 * Idempotent: skips conversations and projects that are already on disk.
 */
export async function summarizeProject(
  project: Project,
  config: Config,
  opts?: SummarizeOptions
): Promise<ProjectSummary> {
  const outputDir = opts?.outputDir;

  // If the full project summary already exists, return it (unless --force)
  if (outputDir && !opts?.force) {
    const cached = loadCachedProjectSummary(outputDir, project.templateId);
    if (cached) {
      opts?.onProjectCached?.(project.templateId, cached.inferredName);
      return cached;
    }
  }

  const client = new Anthropic({ apiKey: config.anthropicApiKey });
  const conversationSummaries: ConversationSummary[] = [];

  for (let i = 0; i < project.conversations.length; i++) {
    const conv = project.conversations[i];

    // Check for cached conversation summary
    let summary: ConversationSummary | null = null;
    if (outputDir && !opts?.force) {
      summary = loadCachedConvSummary(outputDir, project.templateId, conv.id);
    }

    if (summary) {
      conversationSummaries.push(summary);
      opts?.onConversationCached?.(
        project.templateId,
        conv.title,
        i + 1,
        project.conversations.length
      );
    } else {
      summary = await summarizeConversation(
        client,
        conv,
        config.summarizationModel,
        config.maxTokensPerSummary
      );
      conversationSummaries.push(summary);

      // Write to disk immediately so progress is saved
      if (outputDir) {
        cacheConvSummary(outputDir, project.templateId, summary);
      }

      opts?.onConversationDone?.(
        project.templateId,
        conv.title,
        i + 1,
        project.conversations.length
      );
    }
  }

  const synthesis = await synthesizeProject(
    client,
    project.templateId,
    conversationSummaries,
    project.conversations.map((c) => c.title),
    config.summarizationModel,
    config.maxTokensPerSummary
  );

  return {
    ...synthesis,
    conversationSummaries,
  };
}

/**
 * Write a ProjectSummary to disk in the output directory.
 */
export function writeSummaryToDisk(
  summary: ProjectSummary,
  outputDir: string
): string {
  const projectDir = join(outputDir, summary.templateId);
  const convsDir = join(projectDir, "conversations");
  mkdirSync(convsDir, { recursive: true });

  // Write summary.json
  writeFileSync(
    join(projectDir, "summary.json"),
    JSON.stringify(summary, null, 2),
    "utf-8"
  );

  // Write context.md
  const contextMd = `# ${summary.inferredName}\n\n> ${summary.description}\n\n---\n\n${summary.contextDocument}\n`;
  writeFileSync(join(projectDir, "context.md"), contextMd, "utf-8");

  // Write per-conversation summaries
  summary.conversationSummaries.forEach((cs, i) => {
    const filename = `${String(i + 1).padStart(3, "0")}-${slugify(cs.title)}.md`;
    const content = `# ${cs.title}\n\n${cs.summary}\n`;
    writeFileSync(join(convsDir, filename), content, "utf-8");
  });

  return projectDir;
}
