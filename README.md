# chatgpt2claude

Migrate your ChatGPT project-based conversations to Claude projects.

This CLI tool reads your ChatGPT data export, groups conversations by project, and summarizes them using Claude into context documents that you can paste into Claude Projects.

## Prerequisites

- **Node.js 20+**
- **ChatGPT data export** — [Request from Settings → Data Controls → Export data](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data)
- **Anthropic API key** — for the summarization step

## Quick Start

```bash
# 1. Clone and install
git clone https://github.com/acwilan/chatgpt2claude.git
cd chatgpt2claude
npm install

# 2. Place your ChatGPT export
#    Extract the zip from OpenAI into this folder
cp -r ~/Downloads/chatgpt-export/* chatgpt-data-export/

# 3. Configure
cp .env.example .env
# Edit .env with your ANTHROPIC_API_KEY

# 4. Preview discovered projects
npx tsx src/cli.ts scan

# 5. Generate summaries
npx tsx src/cli.ts summarize

# 6. Create Claude projects manually
#    Open each output/<project>/context.md and paste into a new Claude Project
```

## Commands

### `scan`

Scan your export and list all discovered projects with conversation counts.

```bash
npx tsx src/cli.ts scan [--export-dir <path>]
```

### `summarize`

Generate LLM-powered summaries for each project. Writes reviewable output to `output/`.

```bash
npx tsx src/cli.ts summarize [--export-dir <path>] [--output-dir <path>] [--project-id <id>]
```

### `push` *(coming soon)*

Automatically create Claude projects from the generated summaries. Currently blocked on the Claude API not supporting project creation. For now, manually create projects at [claude.ai](https://claude.ai) using the generated `context.md` files.

### `migrate` *(coming soon)*

Full pipeline: scan → summarize → push. Will be available once `push` is implemented.

## Configuration

All configuration can be set via environment variables (`.env` file) or CLI flags.

| Variable | Default | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Required for summarize |
| `ANTHROPIC_ORG_ID` | — | Reserved for future use (push) |
| `EXPORT_DIR` | `./chatgpt-data-export` | Path to ChatGPT export |
| `OUTPUT_DIR` | `./output` | Where summaries are written |
| `SUMMARIZATION_MODEL` | `claude-sonnet-4-20250514` | Model for summarization |
| `MAX_TOKENS_PER_SUMMARY` | `4096` | Max tokens per summary response |

## How It Works

```mermaid
graph LR
    A[ChatGPT Export] --> B[Reader]
    B --> C[Summarizer]
    C --> D[context.md files]
    D -.->|manual| E[Claude Projects]
```

1. **Reader** — Parses `conversations-*.json` files, groups by `conversation_template_id`, extracts canonical message threads from the tree structure
2. **Summarizer** — Two-pass LLM summarization: per-conversation summaries → project-level synthesis with inferred name and description
3. **Manual step** — Copy the generated `context.md` files into Claude Projects at [claude.ai](https://claude.ai)

## Output Structure

After running `summarize`, review the output:

```
output/
├── projects.json                    # Index of all discovered projects
├── <template-id>/
│   ├── summary.json                 # Full ProjectSummary as JSON
│   ├── context.md                   # Human-readable context document
│   └── conversations/               # Per-conversation summaries
│       ├── 001-conversation-title.md
│       └── ...
└── ...
```

## Data Privacy

- `chatgpt-data-export/` and `output/` are `.gitignore`d
- API keys are loaded from environment variables — never hardcoded
- All processing is local; only summarization makes API calls

## Development

```bash
npm run dev -- scan              # Run with tsx (no build needed)
npm run build                    # Build with tsup
npm test                         # Run tests
npm run test:watch               # Watch mode
```

## Architecture

See [ADR-001](docs/adr/001-chatgpt-to-claude-project-migration.md) for the full design document.

## License

MIT
