import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import type {
  RawConversation,
  RawMappingNode,
  Message,
  Conversation,
  Project,
} from "./types.js";

/**
 * Load all conversations-*.json files from the export directory
 * and return raw conversation objects.
 */
export function loadRawConversations(exportDir: string): RawConversation[] {
  const files = readdirSync(exportDir)
    .filter((f) => /^conversations-\d+\.json$/.test(f))
    .sort();

  if (files.length === 0) {
    throw new Error(
      `No conversations-*.json files found in ${exportDir}. ` +
        `Make sure you placed your ChatGPT export in this directory.`
    );
  }

  const conversations: RawConversation[] = [];

  for (const file of files) {
    const filePath = join(exportDir, file);
    const data = JSON.parse(readFileSync(filePath, "utf-8"));
    if (Array.isArray(data)) {
      conversations.push(...data);
    }
  }

  return conversations;
}

/**
 * Extract the canonical linear message thread from a conversation's mapping.
 * Walks from current_node back to root following parent pointers.
 */
function extractThread(
  mapping: Record<string, RawMappingNode>,
  currentNode: string
): Message[] {
  const thread: Message[] = [];
  let nodeId: string | null = currentNode;

  while (nodeId) {
    const node: RawMappingNode | undefined = mapping[nodeId];
    if (!node) break;

    const msg = node.message;
    if (msg && (msg.author.role === "user" || msg.author.role === "assistant")) {
      const textParts = (msg.content.parts ?? [])
        .filter((p: unknown): p is string => typeof p === "string")
        .join("\n");

      if (textParts.trim().length > 0) {
        thread.unshift({
          role: msg.author.role as "user" | "assistant",
          content: textParts,
          timestamp: msg.create_time ?? 0,
        });
      }
    }

    nodeId = node.parent;
  }

  return thread;
}

/**
 * Parse a raw conversation into our clean Conversation type.
 */
function parseConversation(raw: RawConversation): Conversation {
  return {
    id: raw.id,
    title: raw.title ?? "Untitled",
    messages: extractThread(raw.mapping, raw.current_node),
    createTime: raw.create_time,
  };
}

/**
 * Group conversations by their conversation_template_id (project).
 * Only includes conversations that belong to a project.
 */
export function groupByProject(
  rawConversations: RawConversation[]
): Map<string, Project> {
  const projects = new Map<string, Project>();

  for (const raw of rawConversations) {
    const templateId = raw.conversation_template_id;
    if (!templateId) continue;

    if (!projects.has(templateId)) {
      projects.set(templateId, {
        templateId,
        conversations: [],
      });
    }

    const project = projects.get(templateId)!;
    project.conversations.push(parseConversation(raw));
  }

  // Sort conversations within each project by create_time ascending
  for (const project of projects.values()) {
    project.conversations.sort((a, b) => a.createTime - b.createTime);
  }

  return projects;
}

/**
 * Main reader entry point: load, parse, and group.
 */
export function readExport(exportDir: string): {
  projects: Map<string, Project>;
  totalConversations: number;
  projectConversations: number;
} {
  const raw = loadRawConversations(exportDir);
  const projects = groupByProject(raw);

  let projectConversations = 0;
  for (const project of projects.values()) {
    projectConversations += project.conversations.length;
  }

  return {
    projects,
    totalConversations: raw.length,
    projectConversations,
  };
}
