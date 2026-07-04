import { execa } from 'execa';
import { DiffFile, DiffHunk } from './types.js';

export class GitDiffParser {
  private repoPath: string;

  constructor(repoPath: string = process.cwd()) {
    this.repoPath = repoPath;
  }

  async getStagedDiff(): Promise<string> {
    try {
      const { stdout } = await execa('git', ['diff', '--cached'], {
        cwd: this.repoPath,
        reject: true,
      });
      return stdout;
    } catch (error) {
      if (error instanceof Error && 'stderr' in error) {
        const stderr = String((error as Record<string, unknown>).stderr);
        if (stderr.includes('no staged changes')) {
          throw new Error('No staged changes found. Please stage your changes with git add.');
        }
        if (stderr.includes('not a git repository')) {
          throw new Error('Not a git repository. Please run this command from within a git repository.');
        }
      }
      throw new Error('Failed to get staged diff. Make sure you have staged changes.');
    }
  }

  async getStagedFiles(): Promise<DiffFile[]> {
    const diff = await this.getStagedDiff();
    return this.parseDiff(diff);
  }

  async getCurrentBranch(): Promise<string> {
    try {
      const { stdout } = await execa('git', ['branch', '--show-current'], {
        cwd: this.repoPath,
        reject: true,
      });
      return stdout.trim();
    } catch {
      try {
        const { stdout } = await execa('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
          cwd: this.repoPath,
          reject: true,
        });
        return stdout.trim();
      } catch {
        return 'unknown';
      }
    }
  }

  async getRecentCommits(count: number = 3): Promise<string[]> {
    try {
      const { stdout } = await execa('git', ['log', `--format=%s`, `-${count}`], {
        cwd: this.repoPath,
        reject: true,
      });
      return stdout.split('\n').filter(Boolean);
    } catch {
      return [];
    }
  }

  async getIssueRefs(): Promise<string[]> {
    try {
      const { stdout } = await execa('git', ['log', '--format=%B', '-20'], {
        cwd: this.repoPath,
        reject: true,
      });

      const issuePattern = /(?:fixes|closes|resolves|refs?)?\s*#(\d+)/gi;
      const refs = new Set<string>();
      let match;

      while ((match = issuePattern.exec(stdout)) !== null) {
        refs.add(match[1]);
      }

      return Array.from(refs).slice(0, 10);
    } catch {
      return [];
    }
  }

  parseDiff(diffOutput: string): DiffFile[] {
    if (!diffOutput.trim()) {
      return [];
    }

    const files: DiffFile[] = [];
    const filePattern = /^diff --git a\/(.*) b\/(.*)$/gm;
    const headerPattern = /^@@\s*-(\d+)(?:,(\d+))?\s*\+(\d+)(?:,(\d+))?\s*@@(.*)$/;
    const statusPattern = /^new file mode|^deleted file mode|^old mode|^new mode|^similarity index|^rename from|^rename to|^copy from|^copy to/g;

    let currentFile: DiffFile | null = null;
    let currentHunk: DiffHunk | null = null;
    let lineBuffer: string[] = [];

    const lines = diffOutput.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (line.startsWith('diff --git')) {
        if (currentFile && currentHunk) {
          currentFile.hunks.push({ ...currentHunk, lines: [...lineBuffer] });
        }
        if (currentFile) {
          files.push(currentFile);
        }

        const pathMatch = line.match(/^diff --git a\/(.*) b\/(.*)$/);
        if (pathMatch) {
          const oldPath = pathMatch[1];
          const newPath = pathMatch[2];
          let status: DiffFile['status'] = 'modified';

          for (let j = i + 1; j < lines.length && !lines[j].startsWith('@@'); j++) {
            if (lines[j].startsWith('new file mode')) status = 'added';
            else if (lines[j].startsWith('deleted file mode')) status = 'deleted';
            else if (lines[j].startsWith('rename from')) status = 'renamed';
          }

          currentFile = {
            path: oldPath !== '/dev/null' ? oldPath : newPath,
            status,
            hunks: [],
          };
          currentHunk = null;
          lineBuffer = [];
        }
      } else if (line.startsWith('@@') && currentFile) {
        if (currentHunk && lineBuffer.length > 0) {
          currentHunk.lines = [...lineBuffer];
          currentFile.hunks.push({ ...currentHunk });
        }

        const headerMatch = line.match(headerPattern);
        if (headerMatch) {
          currentHunk = {
            header: line,
            lines: [],
          };
          lineBuffer = [];
        }
      } else if (!line.match(statusPattern) && !line.startsWith('index') && !line.startsWith('---') && !line.startsWith('+++')) {
        if (currentHunk) {
          lineBuffer.push(line);
        }
      }
    }

    if (currentFile && currentHunk) {
      if (lineBuffer.length > 0) {
        currentHunk.lines = [...lineBuffer];
      }
      currentFile.hunks.push({ ...currentHunk });
      files.push(currentFile);
    }

    return files;
  }

  formatDiffForLLM(files: DiffFile[]): string {
    return files.map(file => {
      let output = `File: ${file.path} (${file.status})\n`;

      for (const hunk of file.hunks) {
        output += `${hunk.header}\n`;
        output += hunk.lines.join('\n') + '\n';
      }

      return output;
    }).join('\n');
  }
}

export const gitDiffParser = new GitDiffParser();
