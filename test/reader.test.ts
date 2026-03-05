import { describe, it, expect } from "vitest";
import { loadRawConversations, groupByProject, readExport } from "../src/reader.js";
import { mkdtempSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

function makeTempExport(conversations: unknown[][]): string {
  const dir = mkdtempSync(join(tmpdir(), "chatgpt2claude-test-"));
  conversations.forEach((convs, i) => {
    const filename = `conversations-${String(i).padStart(3, "0")}.json`;
    writeFileSync(join(dir, filename), JSON.stringify(convs), "utf-8");
  });
  return dir;
}

function makeConversation(overrides: Record<string, unknown> = {}) {
  const id = overrides.id ?? "conv-1";
  return {
    id,
    conversation_id: id,
    title: overrides.title ?? "Test Conversation",
    conversation_template_id: overrides.conversation_template_id ?? null,
    gizmo_id: overrides.gizmo_id ?? null,
    gizmo_type: overrides.gizmo_type ?? null,
    create_time: overrides.create_time ?? 1700000000,
    update_time: overrides.update_time ?? null,
    current_node: overrides.current_node ?? "node-3",
    is_archived: overrides.is_archived ?? false,
    mapping: overrides.mapping ?? {
      "node-1": {
        id: "node-1",
        parent: null,
        children: ["node-2"],
        message: null,
      },
      "node-2": {
        id: "node-2",
        parent: "node-1",
        children: ["node-3"],
        message: {
          id: "msg-1",
          author: { role: "user", name: null, metadata: {} },
          content: { content_type: "text", parts: ["Hello, how are you?"] },
          create_time: 1700000001,
          status: "finished_successfully",
          end_turn: null,
          metadata: {},
        },
      },
      "node-3": {
        id: "node-3",
        parent: "node-2",
        children: [],
        message: {
          id: "msg-2",
          author: { role: "assistant", name: null, metadata: {} },
          content: { content_type: "text", parts: ["I'm doing great!"] },
          create_time: 1700000002,
          status: "finished_successfully",
          end_turn: true,
          metadata: {},
        },
      },
    },
  };
}

describe("loadRawConversations", () => {
  it("throws if no conversation files exist", () => {
    const dir = mkdtempSync(join(tmpdir(), "chatgpt2claude-empty-"));
    expect(() => loadRawConversations(dir)).toThrow(
      /No conversations-\*\.json files found/
    );
  });

  it("loads conversations from multiple files", () => {
    const dir = makeTempExport([
      [makeConversation({ id: "c1" }), makeConversation({ id: "c2" })],
      [makeConversation({ id: "c3" })],
    ]);
    const result = loadRawConversations(dir);
    expect(result).toHaveLength(3);
  });
});

describe("groupByProject", () => {
  it("groups conversations by template ID", () => {
    const convs = [
      makeConversation({ id: "c1", conversation_template_id: "g-p-aaa" }),
      makeConversation({ id: "c2", conversation_template_id: "g-p-aaa" }),
      makeConversation({ id: "c3", conversation_template_id: "g-p-bbb" }),
    ] as any[];

    const projects = groupByProject(convs);
    expect(projects.size).toBe(2);
    expect(projects.get("g-p-aaa")!.conversations).toHaveLength(2);
    expect(projects.get("g-p-bbb")!.conversations).toHaveLength(1);
  });

  it("skips standalone conversations (null template ID)", () => {
    const convs = [
      makeConversation({ id: "c1", conversation_template_id: null }),
      makeConversation({ id: "c2", conversation_template_id: "g-p-aaa" }),
    ] as any[];

    const projects = groupByProject(convs);
    expect(projects.size).toBe(1);
    expect(projects.has("g-p-aaa")).toBe(true);
  });

  it("extracts message thread correctly", () => {
    const convs = [
      makeConversation({ id: "c1", conversation_template_id: "g-p-test" }),
    ] as any[];

    const projects = groupByProject(convs);
    const conv = projects.get("g-p-test")!.conversations[0];
    expect(conv.messages).toHaveLength(2);
    expect(conv.messages[0].role).toBe("user");
    expect(conv.messages[0].content).toBe("Hello, how are you?");
    expect(conv.messages[1].role).toBe("assistant");
    expect(conv.messages[1].content).toBe("I'm doing great!");
  });

  it("sorts conversations within a project by create_time", () => {
    const convs = [
      makeConversation({
        id: "c2",
        conversation_template_id: "g-p-aaa",
        create_time: 1700000200,
      }),
      makeConversation({
        id: "c1",
        conversation_template_id: "g-p-aaa",
        create_time: 1700000100,
      }),
    ] as any[];

    const projects = groupByProject(convs);
    const sorted = projects.get("g-p-aaa")!.conversations;
    expect(sorted[0].id).toBe("c1");
    expect(sorted[1].id).toBe("c2");
  });

  it("handles messages with null parts gracefully", () => {
    const conv = makeConversation({
      id: "c1",
      conversation_template_id: "g-p-test",
      mapping: {
        "node-1": {
          id: "node-1",
          parent: null,
          children: ["node-2"],
          message: null,
        },
        "node-2": {
          id: "node-2",
          parent: "node-1",
          children: [],
          message: {
            id: "msg-1",
            author: { role: "assistant", name: null, metadata: {} },
            content: { content_type: "text", parts: null },
            create_time: 1700000001,
            status: "finished_successfully",
            end_turn: true,
            metadata: {},
          },
        },
      },
      current_node: "node-2",
    });

    const projects = groupByProject([conv] as any[]);
    const messages = projects.get("g-p-test")!.conversations[0].messages;
    expect(messages).toHaveLength(0);
  });
});

describe("readExport", () => {
  it("returns correct counts", () => {
    const dir = makeTempExport([
      [
        makeConversation({ id: "c1", conversation_template_id: "g-p-aaa" }),
        makeConversation({ id: "c2", conversation_template_id: null }),
        makeConversation({ id: "c3", conversation_template_id: "g-p-aaa" }),
      ],
    ]);

    const result = readExport(dir);
    expect(result.totalConversations).toBe(3);
    expect(result.projectConversations).toBe(2);
    expect(result.projects.size).toBe(1);
  });
});
