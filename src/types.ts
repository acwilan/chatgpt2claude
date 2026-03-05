export interface RawConversation {
  id: string;
  conversation_id: string;
  title: string;
  conversation_template_id: string | null;
  gizmo_id: string | null;
  gizmo_type: string | null;
  create_time: number;
  update_time: number | null;
  current_node: string;
  is_archived: boolean;
  mapping: Record<string, RawMappingNode>;
}

export interface RawMappingNode {
  id: string;
  parent: string | null;
  children: string[];
  message: RawMessage | null;
}

export interface RawMessage {
  id: string;
  author: {
    role: string;
    name: string | null;
    metadata: Record<string, unknown>;
  };
  content: {
    content_type: string;
    parts: unknown[];
  };
  create_time: number | null;
  status: string;
  end_turn: boolean | null;
  metadata: Record<string, unknown>;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
  timestamp: number;
}

export interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  createTime: number;
}

export interface Project {
  templateId: string;
  conversations: Conversation[];
}

export interface ProjectSummary {
  inferredName: string;
  description: string;
  contextDocument: string;
  conversationCount: number;
  templateId: string;
  conversationSummaries: ConversationSummary[];
}

export interface ConversationSummary {
  id: string;
  title: string;
  summary: string;
}

export interface ProjectIndex {
  generatedAt: string;
  totalConversations: number;
  totalProjects: number;
  projects: ProjectIndexEntry[];
}

export interface ProjectIndexEntry {
  templateId: string;
  conversationCount: number;
  sampleTitles: string[];
  inferredName?: string;
}
