import { Command } from "commander";
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import ora from "ora";
import { loadConfig } from "./config.js";
import { readExport } from "./reader.js";
import { summarizeProject, writeSummaryToDisk } from "./summarizer.js";
import type { ProjectIndex } from "./types.js";

const program = new Command();

program
  .name("chatgpt2claude")
  .description(
    "Migrate your ChatGPT project-based conversations to Claude projects"
  )
  .version("0.1.0");

// ── scan ──────────────────────────────────────────────────────────────────────

program
  .command("scan")
  .description(
    "Scan export directory and list discovered projects with conversation counts"
  )
  .option("--export-dir <path>", "Path to ChatGPT data export directory")
  .action(async (opts) => {
    const config = loadConfig({ exportDir: opts.exportDir });

    const spinner = ora("Reading ChatGPT export...").start();

    try {
      const { projects, totalConversations, projectConversations } =
        readExport(config.exportDir);

      spinner.succeed(
        `Found ${totalConversations} conversations (${projectConversations} in projects)`
      );

      console.log(`\nDiscovered ${projects.size} projects:\n`);
      console.log(
        "Template ID".padEnd(44) +
          "Convs".padEnd(8) +
          "Sample Titles"
      );
      console.log("─".repeat(100));

      const sorted = [...projects.entries()].sort(
        (a, b) => b[1].conversations.length - a[1].conversations.length
      );

      for (const [templateId, project] of sorted) {
        const count = String(project.conversations.length).padEnd(8);
        const samples = project.conversations
          .slice(0, 3)
          .map((c) => c.title)
          .join(", ");
        console.log(`${templateId.padEnd(44)}${count}${samples}`);
      }

      console.log(
        `\nRun 'chatgpt2claude summarize' to generate summaries for review.`
      );
    } catch (err) {
      spinner.fail("Failed to read export");
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  });

// ── summarize ─────────────────────────────────────────────────────────────────

program
  .command("summarize")
  .description("Generate summaries for projects using Claude")
  .option("--export-dir <path>", "Path to ChatGPT data export directory")
  .option("--output-dir <path>", "Path to write summaries")
  .option("--project-id <id>", "Only summarize a specific project template ID")
  .option("--force", "Re-summarize even if output already exists")
  .action(async (opts) => {
    const config = loadConfig({
      exportDir: opts.exportDir,
      outputDir: opts.outputDir,
    });

    if (!config.anthropicApiKey) {
      console.error(
        "Error: ANTHROPIC_API_KEY is required for summarization.\n" +
          "Set it in .env or pass via environment variable."
      );
      process.exit(1);
    }

    const spinner = ora("Reading ChatGPT export...").start();
    const { projects, totalConversations, projectConversations } =
      readExport(config.exportDir);
    spinner.succeed(
      `Loaded ${totalConversations} conversations (${projectConversations} in ${projects.size} projects)`
    );

    // Filter to specific project if requested
    let targetProjects = [...projects.entries()];
    if (opts.projectId) {
      targetProjects = targetProjects.filter(
        ([id]) => id === opts.projectId
      );
      if (targetProjects.length === 0) {
        console.error(`Project "${opts.projectId}" not found.`);
        process.exit(1);
      }
    }

    console.log(
      `\nSummarizing ${targetProjects.length} project(s)...\n`
    );

    mkdirSync(config.outputDir, { recursive: true });

    const index: ProjectIndex = {
      generatedAt: new Date().toISOString(),
      totalConversations,
      totalProjects: targetProjects.length,
      projects: [],
    };

    for (let pi = 0; pi < targetProjects.length; pi++) {
      const [templateId, project] = targetProjects[pi];

      const projectSpinner = ora(
        `[${pi + 1}/${targetProjects.length}] Summarizing project ${templateId.slice(-12)}... (${project.conversations.length} conversations)`
      ).start();

      try {
        let cached = false;
        const summary = await summarizeProject(project, config, {
          outputDir: config.outputDir,
          force: opts.force,
          onConversationDone: (_pid, title, current, total) => {
            projectSpinner.text = `[${pi + 1}/${targetProjects.length}] ${templateId.slice(-12)}: conversation ${current}/${total} — ${title}`;
          },
          onConversationCached: (_pid, title, current, total) => {
            projectSpinner.text = `[${pi + 1}/${targetProjects.length}] ${templateId.slice(-12)}: conversation ${current}/${total} — ${title} (cached)`;
          },
          onProjectCached: (_pid, name) => {
            cached = true;
          },
        });

        const outDir = writeSummaryToDisk(summary, config.outputDir);
        if (cached) {
          projectSpinner.succeed(
            `[${pi + 1}/${targetProjects.length}] "${summary.inferredName}" (cached)`
          );
        } else {
          projectSpinner.succeed(
            `[${pi + 1}/${targetProjects.length}] "${summary.inferredName}" → ${outDir}`
          );
        }

        index.projects.push({
          templateId,
          conversationCount: project.conversations.length,
          sampleTitles: project.conversations.slice(0, 5).map((c) => c.title),
          inferredName: summary.inferredName,
        });
      } catch (err) {
        projectSpinner.fail(
          `[${pi + 1}/${targetProjects.length}] Failed: ${templateId}`
        );
        console.error(err instanceof Error ? err.message : err);
      }
    }

    // Write projects index
    writeFileSync(
      join(config.outputDir, "projects.json"),
      JSON.stringify(index, null, 2),
      "utf-8"
    );

    console.log(
      `\nDone! Summaries written to ${config.outputDir}/` +
        `\nReview the generated context.md files, then manually create Claude projects and paste the content.`
    );
  });

// ── push ──────────────────────────────────────────────────────────────────────

program
  .command("push")
  .description("[Coming soon] Create Claude projects from generated summaries")
  .action(async () => {
    console.log(
      "The push command is not yet available.\n\n" +
        "The Claude API does not currently support creating projects programmatically.\n" +
        "To create Claude projects manually:\n\n" +
        "  1. Run 'chatgpt2claude summarize' to generate context documents\n" +
        "  2. Open https://claude.ai and create a new Project\n" +
        "  3. Copy the contents of each output/<project>/context.md into the project knowledge\n\n" +
        "This command will be implemented once the Claude API adds project management support."
    );
  });

// ── migrate ───────────────────────────────────────────────────────────────────

program
  .command("migrate")
  .description("[Coming soon] Full pipeline: scan → summarize → push")
  .action(async () => {
    console.log(
      "The migrate command is not yet available.\n\n" +
        "The Claude API does not currently support creating projects programmatically.\n" +
        "For now, use the individual commands:\n\n" +
        "  1. chatgpt2claude scan        — Preview discovered projects\n" +
        "  2. chatgpt2claude summarize   — Generate context documents\n" +
        "  3. Manually create projects at https://claude.ai using the generated context.md files\n\n" +
        "This command will be implemented once the Claude API adds project management support."
    );
  });

program.parse();
