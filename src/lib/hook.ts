import { readFileSync, writeFileSync, existsSync, unlinkSync, mkdirSync } from 'fs';
import { join } from 'path';
import { execa } from 'execa';

export class HookInstaller {
  private repoPath: string;
  private hookPath: string;

  constructor(repoPath: string = process.cwd()) {
    this.repoPath = repoPath;
    this.hookPath = join(repoPath, '.git', 'hooks');
  }

  async install(commitscribePath?: string): Promise<void> {
    if (!this.isGitRepository()) {
      throw new Error('Not a git repository. Please run this command from within a git repository.');
    }

    const executablePath = commitscribePath || this.findCommitscribeExecutable();
    const hookContent = this.generateHookContent(executablePath);

    if (!existsSync(this.hookPath)) {
      mkdirSync(this.hookPath, { recursive: true });
    }

    const preCommitPath = join(this.hookPath, 'pre-commit');
    const existingHook = existsSync(preCommitPath) ? readFileSync(preCommitPath, 'utf-8') : '';

    if (existingHook.includes('# COMMITSCRIBE')) {
      throw new Error('Commitscribe hook is already installed. Uninstall first or remove the existing hook.');
    }

    if (existingHook.trim()) {
      writeFileSync(preCommitPath, `${existingHook}\n\n${hookContent}`, 'utf-8');
    } else {
      writeFileSync(preCommitPath, `#!/bin/sh\n${hookContent}`, 'utf-8');
    }

    await execa('chmod', ['+x', preCommitPath]);

    console.log('Commitscribe pre-commit hook installed successfully!');
    console.log(`Hook path: ${preCommitPath}`);
  }

  async uninstall(): Promise<void> {
    if (!this.isGitRepository()) {
      throw new Error('Not a git repository. Please run this command from within a git repository.');
    }

    const preCommitPath = join(this.hookPath, 'pre-commit');

    if (!existsSync(preCommitPath)) {
      throw new Error('No pre-commit hook found.');
    }

    const content = readFileSync(preCommitPath, 'utf-8');
    const lines = content.split('\n');
    const filteredLines: string[] = [];
    let inCommitscribeBlock = false;

    for (const line of lines) {
      if (line.includes('# COMMITSCRIBE START')) {
        inCommitscribeBlock = true;
        continue;
      }
      if (line.includes('# COMMITSCRIBE END')) {
        inCommitscribeBlock = false;
        continue;
      }
      if (!inCommitscribeBlock) {
        filteredLines.push(line);
      }
    }

    const cleanedContent = filteredLines.join('\n').trim();

    if (cleanedContent.length === 0 || cleanedContent === '#!/bin/sh') {
      unlinkSync(preCommitPath);
      console.log('Pre-commit hook removed completely.');
    } else {
      writeFileSync(preCommitPath, `${cleanedContent}\n`, 'utf-8');
      console.log('Commitscribe hook removed from pre-commit.');
    }
  }

  isInstalled(): boolean {
    const preCommitPath = join(this.hookPath, 'pre-commit');
    if (!existsSync(preCommitPath)) {
      return false;
    }
    const content = readFileSync(preCommitPath, 'utf-8');
    return content.includes('# COMMITSCRIBE START');
  }

  private isGitRepository(): boolean {
    try {
      return existsSync(join(this.repoPath, '.git'));
    } catch {
      return false;
    }
  }

  private findCommitscribeExecutable(): string {
    try {
      const { stdout } = execa.sync('npm', ['root', '-g']);
      const globalPath = join(stdout.trim(), 'commitscribe', 'bin', 'commitscribe.js');
      if (existsSync(globalPath)) {
        return globalPath;
      }
    } catch {}

    try {
      const { stdout } = execa.sync('npx', ['--yes', 'commitscribe', 'path']);
      if (stdout.trim()) {
        return stdout.trim();
      }
    } catch {}

    return 'npx commitscribe';
  }

  private generateHookContent(commitscribePath: string): string {
    return `# COMMITSCRIBE START
# Run commitscribe to generate a commit message
COMMITSCRIBE_OUT=$(cd "${this.repoPath}" && ${commitscribePath} generate --no-commit --stdin 2>&1)
if [ $? -eq 0 ] && [ -n "$COMMITSCRIBE_OUT" ]; then
  echo "Generated commit message:"
  echo "$COMMITSCRIBE_OUT"
fi
# COMMITSCRIBE END`;
  }

  async checkHookStatus(): Promise<{ installed: boolean; path: string | null }> {
    const preCommitPath = join(this.hookPath, 'pre-commit');
    return {
      installed: this.isInstalled(),
      path: existsSync(preCommitPath) ? preCommitPath : null,
    };
  }
}

export const hookInstaller = new HookInstaller();
