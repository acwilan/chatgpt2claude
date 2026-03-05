import { existsSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import type { Config } from "./config.js";
import type { ProjectSummary } from "./types.js";

interface ClaudeProject {
  id: string;
  name: string;
}

interface ClaudeDocument {
  id: string;
  name: string;
}

/**
 * Create a Claude project via the Anthropic API.
 */
async function createProject(
  config: Config,
  name: string,
  description: string
): Promise<ClaudeProject> {
  const url = `https://api.anthropic.com/v1/organizations/${config.anthropicOrgId}/projects`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.anthropicApiKey!,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      name,
      description,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Failed to create project "${name}": ${response.status} ${response.statusText}\n${body}`
    );
  }

  return (await response.json()) as ClaudeProject;
}

/**
 * Upload a document to a Claude project.
 */
async function addDocument(
  config: Config,
  projectId: string,
  name: string,
  content: string
): Promise<ClaudeDocument> {
  const url = `https://api.anthropic.com/v1/organizations/${config.anthropicOrgId}/projects/${projectId}/docs`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.anthropicApiKey!,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      name,
      content,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Failed to add document "${name}" to project ${projectId}: ${response.status} ${response.statusText}\n${body}`
    );
  }

  return (await response.json()) as ClaudeDocument;
}

export interface PushResult {
  projectId: string;
  projectName: string;
  documentId: string;
  templateId: string;
}

export interface PushOptions {
  dryRun?: boolean;
  outputDir?: string;
  force?: boolean;
  onProjectPushed?: (result: PushResult, current: number, total: number) => void;
}

/**
 * Load a cached push result from disk.
 */
export function loadCachedPushResult(
  outputDir: string,
  templateId: string
): PushResult | null {
  const path = join(outputDir, templateId, "push-result.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as PushResult;
  } catch {
    return null;
  }
}

/**
 * Save a push result to disk for idempotency.
 */
function cachePushResult(
  outputDir: string,
  result: PushResult
): void {
  const path = join(outputDir, result.templateId, "push-result.json");
  writeFileSync(path, JSON.stringify(result, null, 2), "utf-8");
}

/**
 * Push a single ProjectSummary to Claude as a project + document.
 * Idempotent: skips if push-result.json already exists (unless force is set).
 */
export async function pushProject(
  summary: ProjectSummary,
  config: Config,
  opts?: PushOptions
): Promise<PushResult | null> {
  // Check for cached push result
  if (opts?.outputDir && !opts?.force && !opts?.dryRun) {
    const cached = loadCachedPushResult(opts.outputDir, summary.templateId);
    if (cached) return cached;
  }

  if (opts?.dryRun) {
    return {
      projectId: `dry-run-${summary.templateId.slice(-8)}`,
      projectName: summary.inferredName,
      documentId: "dry-run-doc",
      templateId: summary.templateId,
    };
  }

  if (!config.anthropicApiKey) {
    throw new Error("ANTHROPIC_API_KEY is required to push projects to Claude");
  }
  if (!config.anthropicOrgId) {
    throw new Error("ANTHROPIC_ORG_ID is required to push projects to Claude");
  }

  const project = await createProject(
    config,
    summary.inferredName,
    summary.description
  );

  const doc = await addDocument(
    config,
    project.id,
    `${summary.inferredName} - Context`,
    summary.contextDocument
  );

  const result: PushResult = {
    projectId: project.id,
    projectName: project.name,
    documentId: doc.id,
    templateId: summary.templateId,
  };

  // Cache the result so re-runs skip this project
  if (opts?.outputDir) {
    cachePushResult(opts.outputDir, result);
  }

  return result;
}
