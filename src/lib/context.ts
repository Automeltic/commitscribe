import { DiffFile } from './types.js';
import { GitDiffParser } from './git-diff.js';

export interface BuildContextOptions {
  diff: string;
  branch?: string;
  recentCommits?: string[];
  issueRefs?: string[];
  maxTokens?: number;
  truncation?: 'smart' | 'none' | number;
}

export interface BuildContextResult {
  prompt: string;
  truncated: boolean;
  originalLength: number;
  truncatedLength: number;
}

const APPROXIMATE_CHARS_PER_TOKEN = 4;

export class ContextBuilder {
  private gitDiffParser: GitDiffParser;

  constructor(gitDiffParser?: GitDiffParser) {
    this.gitDiffParser = gitDiffParser || new GitDiffParser();
  }

  async buildContext(options: BuildContextOptions): Promise<BuildContextResult> {
    const {
      diff,
      branch,
      recentCommits = [],
      issueRefs = [],
      maxTokens = 8000,
      truncation = 'smart',
    } = options;

    let processedDiff = diff;
    let truncated = false;
    const maxChars = maxTokens * APPROXIMATE_CHARS_PER_TOKEN;

    if (truncation === 'smart') {
      processedDiff = this.smartTruncate(diff, maxChars);
      truncated = processedDiff.length < diff.length;
    } else if (typeof truncation === 'number' && truncation > 0) {
      const limitChars = truncation * APPROXIMATE_CHARS_PER_TOKEN;
      if (diff.length > limitChars) {
        processedDiff = this.smartTruncate(diff, limitChars);
        truncated = true;
      }
    }

    let prompt = this.constructPrompt(processedDiff, {
      branch,
      recentCommits,
      issueRefs,
    });

    return {
      prompt,
      truncated,
      originalLength: diff.length,
      truncatedLength: processedDiff.length,
    };
  }

  private smartTruncate(diff: string, maxChars: number): string {
    if (diff.length <= maxChars) {
      return diff;
    }

    const lines = diff.split('\n');
    const headerLines: string[] = [];
    const contentLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('File:') || line.startsWith('diff --git') || line.startsWith('@@')) {
        headerLines.push(line);
      } else {
        contentLines.push(line);
      }
    }

    const headerSection = headerLines.join('\n') + '\n';
    const headerChars = headerSection.length;

    if (headerChars >= maxChars) {
      return headerSection.substring(0, maxChars - 100) + '\n... (truncated)';
    }

    const availableForContent = maxChars - headerChars - 100;
    let result = headerSection;

    let headCount = Math.floor(contentLines.length * 0.4);
    let tailCount = Math.floor(contentLines.length * 0.4);
    let middleSection = contentLines.slice(headCount, headCount + tailCount);

    let currentLength = headerChars + middleSection.join('\n').length;

    if (currentLength > availableForContent) {
      const ratio = availableForContent / currentLength;
      headCount = Math.floor(headCount * ratio);
      tailCount = Math.floor(tailCount * ratio);
      middleSection = contentLines.slice(headCount, headCount + tailCount);
    }

    result += contentLines.slice(0, headCount).join('\n') + '\n';
    result += `\n... ${contentLines.length - headCount - tailCount} lines truncated ...\n\n`;
    result += contentLines.slice(-tailCount).join('\n');

    return result;
  }

  private constructPrompt(
    diff: string,
    context: {
      branch?: string;
      recentCommits?: string[];
      issueRefs?: string[];
    }
  ): string {
    let prompt = `You are an expert at writing conventional commit messages. Analyze the following git diff and generate a commit message.\n\n`;

    if (context.branch) {
      prompt += `Branch: ${context.branch}\n`;
    }

    if (context.recentCommits && context.recentCommits.length > 0) {
      prompt += `\nRecent commits:\n`;
      context.recentCommits.forEach(commit => {
        prompt += `- ${commit}\n`;
      });
      prompt += '\n';
    }

    if (context.issueRefs && context.issueRefs.length > 0) {
      prompt += `\nIssue references found: ${context.issueRefs.join(', ')}\n\n`;
    }

    prompt += `## Git Diff\n\`\`\`\n${diff}\n\`\`\`\n\n`;

    prompt += `## Requirements\n`;
    prompt += `- Write a concise commit title (max 72 characters)\n`;
    prompt += `- Start with a type: feat, fix, docs, style, refactor, test, chore, perf, ci, build, revert\n`;
    prompt += `- Add a scope in parentheses if relevant (e.g., feat(auth): add login)\n`;
    prompt += `- Include a detailed body explaining WHAT and WHY (not HOW)\n`;
    prompt += `- Add footer with issue refs if applicable (e.g., Closes #123)\n`;
    prompt += `- Use conventional commit format: type(scope): subject\n\n`;

    prompt += `## Output Format\n`;
    prompt += `Respond ONLY with a JSON object in this exact format (no markdown, no explanation):\n`;
    prompt += `{\n`;
    prompt += `  "type": "feat|fix|docs|style|refactor|test|chore|perf|ci|build|revert",\n`;
    prompt += `  "scope": "optional-scope-or-null",\n`;
    prompt += `  "subject": "concise title describing the change",\n`;
    prompt += `  "body": "detailed explanation of the change",\n`;
    prompt += `  "footer": "Closes #issue or empty string"\n`;
    prompt += `}\n`;

    return prompt;
  }

  parseLLMResponse(content: string): {
    type: string;
    scope: string | null;
    subject: string;
    body: string;
    footer: string;
  } | null {
    try {
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        return null;
      }

      const parsed = JSON.parse(jsonMatch[0]);

      return {
        type: parsed.type || 'feat',
        scope: parsed.scope || null,
        subject: parsed.subject || '',
        body: parsed.body || '',
        footer: parsed.footer || '',
      };
    } catch {
      return null;
    }
  }
}

export const contextBuilder = new ContextBuilder();
