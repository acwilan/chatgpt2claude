# ADR-001: ChatGPT to Claude Project Migration Tool

**Status:** Proposed
**Date:** 2026-03-03

## Context

Users who have built up project-based knowledge in ChatGPT may want to migrate that context to Claude. OpenAI provides a full data export that includes all conversations, organized by "projects" (identified internally as `conversation_template_id` with prefix `g-p-`). Claude supports a Projects API that allows creating projects with custom instructions and knowledge documents.

This is an **open-source CLI tool** that anyone can clone, configure, and run against their own ChatGPT data export. The goal is to:
1. Read a user's ChatGPT data export from the conventional `chatgpt-data-export/` directory
2. Group conversations by project
3. Summarize each project's conversation history into coherent context
4. Create corresponding projects in the user's Claude account with that summarized context

### Prerequisites for Users

1. **Export ChatGPT data** — Request a full data export from [ChatGPT Settings → Data Controls → Export data](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data)
2. **Clone this repository** and place the extracted export into `chatgpt-data-export/` at the project root (this directory is `.gitignore`d to prevent accidental commits of personal data)
3. **Obtain a Claude API key** with access to the Organizations & Projects API
4. **Configure** via environment variables or `config.yaml`

## Data Analysis: ChatGPT Export Format

### Export Structure

```
chatgpt-data-export/                                     # Convention: place export here (.gitignored)
├── conversations-000.json .. conversations-NNN.json   # All conversations (split across files)
├── user.json                                          # Account metadata
├── user_settings.json                                 # Settings / preferences
├── shared_conversations.json                          # Shared links
├── chat.html                                          # HTML viewer
├── sora.json                                          # Sora video generation data
├── user-<id>/                                         # DALL-E / uploaded file artifacts
├── dalle-generations/                                 # DALL-E image metadata
└── <uuid>/image/                                      # Conversation-attached images
```

> **Note:** The number of `conversations-*.json` files and their sizes vary per user. The tool auto-discovers all files matching the `conversations-*.json` glob pattern.

### Conversation Schema (key fields)

| Field | Description |
|---|---|
| `id` / `conversation_id` | Unique conversation identifier |
| `title` | Human-readable conversation title |
| `conversation_template_id` | **Project identifier** (`g-p-*` prefix). `null` for non-project conversations |
| `gizmo_id` | Same as `conversation_template_id` for project conversations |
| `gizmo_type` | Always `"snorlax"` for project conversations |
| `mapping` | Dict of message nodes forming a tree (parent/children pointers) |
| `create_time` / `update_time` | Unix timestamps |
| `default_model_slug` | Model used (e.g. `auto`, `gpt-4o`) |
| `memory_scope` | Typically `"global_enabled"` |
| `is_archived` | Boolean |

### Message Node Schema (inside `mapping`)

Each node contains:
- `message.author.role` — `"system"`, `"user"`, or `"assistant"`
- `message.content.content_type` — `"text"`, `"code"`, `"multimodal_text"`, etc.
- `message.content.parts[]` — Array of content parts (strings or objects for attachments)
- `message.create_time` — Unix timestamp
- `message.metadata.model_slug` — Model that generated the response

### Project Distribution (varies per user)

A typical export may contain hundreds of conversations across multiple JSON files. Conversations belonging to ChatGPT projects are identified by a non-null `conversation_template_id`. The rest are standalone conversations.

### Key Limitation

**Project names and instructions are NOT included in the export.** The export only contains `conversation_template_id` (an opaque ID like `g-p-682653d1d55c8191b08574d31ee947d8`). Project names must be **inferred from conversation titles and content** by the summarizer, or manually overridden via configuration.

## Decision

### Architecture Overview

```mermaid
graph TD
    subgraph CLI["CLI Application (TypeScript / Commander)"]
        Reader["Reader\nParse JSON\nGroup by project"]
        Summarizer["Summarizer\nLLM-based\nsummarization"]
        Client["Claude Client\nCreate projects\nvia Claude API"]
    end

    Export["chatgpt-data-export/*.json"] --> Reader
    Reader --> Summarizer
    Summarizer -->|"Claude API\n(summarize)"| LLM["Anthropic API"]
    LLM --> Summarizer
    Summarizer --> Client
    Client -->|"Projects API\n(create)"| Claude["Claude Projects"]
```

### Component Design

#### 1. Reader (`src/reader.ts`)

Responsibilities:
- Load all `conversations-*.json` files from the export directory
- Parse conversations and group them by `conversation_template_id`
- Extract the linear message thread from the tree-structured `mapping` (follow `current_node` back to root)
- Filter to only `user` and `assistant` messages with `text` content type
- Sort conversations within each project by `create_time`

Output: `Map<string, Project>` where:
```typescript
interface Message {
  role: "user" | "assistant";
  content: string;
  timestamp: number;       // unix epoch
}

interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  createTime: number;
}

interface Project {
  templateId: string;
  conversations: Conversation[];
}
```

#### 2. Summarizer (`src/summarizer.ts`)

Responsibilities:
- For each project, generate:
  - **Project name** — inferred from conversation titles and content
  - **Project description** — a 1-2 sentence summary of the project's purpose
  - **Project context document** — a comprehensive summary of knowledge, decisions, preferences, and patterns extracted from all conversations in the project

Strategy:
- **Two-pass summarization:**
  1. **Per-conversation summary** — Summarize each conversation into key takeaways (topics discussed, decisions made, preferences stated, code patterns used)
  2. **Project-level synthesis** — Combine per-conversation summaries into a single coherent project context document

- **LLM selection:** Use Claude API (configurable model, default `claude-sonnet-4-20250514`) for summarization. This avoids needing a separate OpenAI key and keeps the tool self-contained within the Anthropic ecosystem.

- **Token management:** Conversations can be long. For conversations exceeding the context window:
  - Truncate older messages, keeping the most recent exchanges
  - Prioritize user messages (they contain intent and preferences)
  - Chunk long conversations and summarize incrementally

- **Output format per project:**
```typescript
interface ProjectSummary {
  inferredName: string;          // e.g. "BalloonCraft Studio"
  description: string;           // 1-2 sentence purpose
  contextDocument: string;       // Full knowledge summary (markdown)
  conversationCount: number;
  templateId: string;
}
```

#### 3. Claude Client (`src/claude-client.ts`)

Responsibilities:
- Authenticate with Claude API using user-provided API key
- For each `ProjectSummary`:
  1. Create a new Claude project via the API
  2. Set the project's custom instructions from `description`
  3. Upload the `context_document` as a project knowledge document

API endpoints (Anthropic Organizations & Projects API):
- `POST /v1/organizations/{org_id}/projects` — Create project
- `POST /v1/organizations/{org_id}/projects/{project_id}/docs` — Add document

#### 4. CLI (`src/cli.ts`)

Commands:

```
chatgpt2claude scan [--export-dir PATH]
    Scan export directory and list discovered projects with conversation counts.

chatgpt2claude summarize [--export-dir PATH] [--output-dir PATH] [--project-id ID]
    Generate summaries for all (or one) project. Writes JSON + markdown to output-dir.
    Allows review before pushing to Claude.

chatgpt2claude push [--summary-dir PATH] [--api-key KEY] [--org-id ORG_ID] [--dry-run]
    Create Claude projects from generated summaries.

chatgpt2claude migrate [--export-dir PATH] [--api-key KEY] [--org-id ORG_ID]
    Full pipeline: scan → summarize → push (with confirmation prompts).
```

### Configuration

```yaml
# config.yaml (optional — all values have sensible defaults or use env vars)
export_dir: ./chatgpt-data-export          # where the user placed their export
output_dir: ./output                       # intermediate summaries written here
anthropic_api_key: ${ANTHROPIC_API_KEY}    # env var preferred; NEVER commit this
anthropic_org_id: ${ANTHROPIC_ORG_ID}
summarization_model: claude-sonnet-4-20250514
max_tokens_per_summary: 4096
skip_projects: []                          # template IDs to exclude
project_name_overrides: {}                 # manual name mappings, e.g.:
  # g-p-<template_id>: "My Project Name"
```

Users can also rely purely on environment variables and CLI flags without a config file.

### Data Privacy

- `chatgpt-data-export/` is `.gitignore`d — personal data should never be committed
- `output/` is also `.gitignore`d — summaries may contain personal context
- API keys must be provided via environment variables or config file (never hardcoded)
- The tool processes data locally; only the summarization and project-creation steps make API calls to Anthropic

### Output Structure

```
output/                                            # .gitignored
├── projects.json                                  # Index of all discovered projects
├── <template-id>/
│   ├── summary.json                               # ProjectSummary as JSON
│   ├── context.md                                 # Full context document (human-readable)
│   └── conversations/                             # Per-conversation summaries
│       ├── 001-<slugified-title>.md
│       └── ...
└── <template-id>/
    └── ...
```

The `summarize` step writes all output here for **human review** before `push` sends anything to Claude.

## Technology Stack

| Component | Choice | Rationale |
|---|---|---|
| Language | TypeScript (Node.js 20+) | Type safety, excellent JSON handling, familiar to contributors |
| CLI framework | `commander` | Mature, widely-used CLI framework for Node.js |
| LLM client | `@anthropic-ai/sdk` | Official Anthropic TypeScript SDK for summarization + project creation |
| Config | `dotenv` + `zod` | Env var loading with schema validation |
| Output | Markdown + JSON | Human-reviewable before push |
| Build | `tsup` or `tsx` | Fast TypeScript bundling / direct execution |
| Testing | `vitest` | Fast, TypeScript-native test runner |

## Alternatives Considered

### 1. Direct conversation import (no summarization)
**Rejected.** Raw conversations are too verbose and noisy to serve as useful project context. Claude projects benefit from distilled, structured knowledge rather than raw chat logs.

### 2. Use OpenAI API for summarization
**Rejected.** Adds a dependency on an OpenAI API key. Since the target is Claude, using Claude for summarization keeps the tool self-contained and ensures the output style matches Claude's expectations.

### 3. Local LLM for summarization (e.g. Ollama)
**Deferred.** Could be added as an option later for users who want to avoid API costs or keep all processing local.

### 4. Web UI instead of CLI
**Deferred.** CLI-first approach is simpler to build and automate. A web UI could wrap the CLI later.

### 5. Migrate all conversations (not just projects)
**Deferred.** Standalone conversations lack grouping context. Could be added as a future feature where conversations are clustered by topic using embeddings.

### 6. Support other target platforms (e.g. Gemini, Copilot)
**Deferred.** The summarization and reader components are target-agnostic. Only the client module is Claude-specific. Additional targets could be added behind a common interface.

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Claude Projects API may have rate limits | Implement retry with exponential backoff; `--dry-run` mode for testing |
| Project names inferred incorrectly | Allow manual overrides in `config.yaml`; `summarize` step produces reviewable output before `push` |
| Large export causes high API costs | Per-conversation summarization allows incremental processing; `--project-id` flag for selective migration |
| Conversation tree has branches (edits/regenerations) | Follow `current_node` → root path to get the "canonical" thread |
| Claude Projects API schema changes | Pin SDK version; abstract API calls behind client interface |
| Non-text content (images, code execution results) lost | Log warnings for skipped content; future: describe images via vision API |

## Implementation Plan

1. **Phase 1 — Reader + Scan command**
   - Parse export JSON, group by project, extract message threads
   - `scan` command to validate data and preview projects

2. **Phase 2 — Summarizer + Summarize command**
   - Per-conversation summarization
   - Project-level synthesis with name inference
   - Reviewable markdown output

3. **Phase 3 — Claude Client + Push command**
   - Project creation via Claude API
   - Document upload
   - Dry-run support

4. **Phase 4 — Full pipeline + Polish**
   - `migrate` command orchestrating all steps
   - Config file support, error handling, progress bars
   - Tests

## Quick Start (for contributors / users)

```bash
# 1. Clone the repo
git clone https://github.com/acwilan/chatgpt2claude.git
cd chatgpt2claude

# 2. Place your ChatGPT export
#    (extract the zip from OpenAI into this folder)
cp -r ~/Downloads/chatgpt-export/* chatgpt-data-export/

# 3. Install dependencies
npm install

# 4. Configure
cp .env.example .env
# Edit .env with your ANTHROPIC_API_KEY and ANTHROPIC_ORG_ID

# 5. Preview discovered projects
npx chatgpt2claude scan

# 6. Generate summaries (review in output/ before pushing)
npx chatgpt2claude summarize

# 7. Push to Claude (with confirmation prompts)
npx chatgpt2claude push
```

## References

- [ChatGPT Data Export format](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data)
- [Anthropic API — Projects](https://docs.anthropic.com/en/docs/build-with-claude/projects)
- [Anthropic TypeScript SDK](https://github.com/anthropics/anthropic-sdk-typescript)
