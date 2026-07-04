export interface CommitMessage {
  type: string;
  scope: string | null;
  subject: string;
  body: string;
  footer: string;
  raw: string;
}

export interface GenerateOptions {
  diff: string;
  branch?: string;
  recentCommits?: string[];
  issueRefs?: string[];
  format?: 'conventional' | 'angular' | 'custom';
  temperature?: number;
  maxTokens?: number;
  templatePath?: string;
}

export interface Config {
  provider: 'openai' | 'anthropic' | 'ollama';
  apiKey?: string;
  model: string;
  temperature: number;
  maxTokens: number;
  format: 'conventional' | 'angular' | 'custom';
  templatePath?: string;
  diffTruncation: 'smart' | 'none' | number;
  context: {
    includeBranch: boolean;
    includeRecentCommits: number;
    includeIssueRefs: boolean;
  };
  hook: {
    enabled: boolean;
  };
  interactive: boolean;
}

export interface DiffFile {
  path: string;
  status: 'added' | 'deleted' | 'modified' | 'renamed';
  hunks: DiffHunk[];
}

export interface DiffHunk {
  header: string;
  lines: string[];
}

export interface Template {
  name: string;
  content: string;
  isDefault?: boolean;
}
