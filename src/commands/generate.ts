import { Command } from 'commander';
import chalk from 'chalk';
import inquirer from '@inquirer/prompts';
import { GenerateOptions, CommitMessage } from '../lib/types.js';
import { GitDiffParser } from '../lib/git-diff.js';
import { LLMClient } from '../lib/llm-client.js';
import { TemplateEngine } from '../lib/template.js';
import { configManager } from '../lib/config.js';

export function createGenerateCommand(): Command {
  const command = new Command('generate');
  command
    .description('Generate a commit message from staged changes')
    .option('-d, --diff <text>', 'Provide diff directly instead of reading from git')
    .option('-i, --interactive', 'Show message and allow editing before commit', true)
    .option('-f, --format <type>', 'Output format: conventional, angular, detailed', 'conventional')
    .option('--no-commit', 'Print message only, do not commit')
    .option('--stdin', 'Read diff from stdin')
    .option('--provider <name>', 'LLM provider: openai, anthropic, ollama')
    .option('--model <name>', 'Model name to use')
    .option('--temperature <number>', 'Temperature for generation', parseFloat)
    .option('--max-tokens <number>', 'Maximum tokens to generate', parseInt)
    .action(async (options) => {
      try {
        await configManager.load();
        const config = configManager.getConfig();

        const providerName = options.provider || config.provider;
        const model = options.model || config.model;
        const temperature = options.temperature ?? config.temperature;
        const maxTokens = options.maxTokens || config.maxTokens;
        const format = options.format || config.format;

        let diff: string;
        if (options.diff) {
          diff = options.diff;
        } else if (options.stdin) {
          diff = await readFromStdin();
        } else {
          const gitParser = new GitDiffParser();
          diff = await gitParser.getStagedDiff();
        }

        if (!diff.trim()) {
          console.error(chalk.red('No diff content provided or found.'));
          process.exit(1);
        }

        const gitParser = new GitDiffParser();
        let branch: string | undefined;
        let recentCommits: string[] = [];
        let issueRefs: string[] = [];

        if (config.context.includeBranch) {
          branch = await gitParser.getCurrentBranch();
        }
        if (config.context.includeRecentCommits > 0) {
          recentCommits = await gitParser.getRecentCommits(config.context.includeRecentCommits);
        }
        if (config.context.includeIssueRefs) {
          issueRefs = await gitParser.getIssueRefs();
        }

        console.log(chalk.blue('Analyzing diff and generating commit message...'));

        const llmClient = new LLMClient();
        const generateOptions: GenerateOptions & { providerName?: string; provider?: string; model?: string } = {
          diff,
          branch,
          recentCommits,
          issueRefs,
          providerName,
          model,
          temperature,
          maxTokens,
          format: format as 'conventional' | 'angular' | 'custom',
          templatePath: config.templatePath,
        };

        const llmResponse = await llmClient.generate(generateOptions);

        const commitMessage: CommitMessage = {
          type: llmResponse.type,
          scope: llmResponse.scope,
          subject: llmResponse.subject,
          body: llmResponse.body,
          footer: llmResponse.footer,
          raw: '',
        };

        commitMessage.raw = `${commitMessage.type}${commitMessage.scope ? `(${commitMessage.scope})` : ''}: ${commitMessage.subject}`;

        const templateEngine = new TemplateEngine();
        let formattedMessage = templateEngine.formatMessage(commitMessage, format);

        if (options.interactive && options.noCommit !== false) {
          formattedMessage = await interactiveEdit(formattedMessage, commitMessage, templateEngine, format);
        }

        console.log(chalk.green('\nGenerated commit message:\n'));
        console.log(formattedMessage);

        if (options.noCommit) {
          console.log(chalk.yellow('\n--no-commit flag set. Not committing.'));
        } else {
          await commitChanges(formattedMessage);
        }
      } catch (error) {
        console.error(chalk.red(`\nError: ${error instanceof Error ? error.message : 'Unknown error'}`));
        process.exit(1);
      }
    });

  return command;
}

async function readFromStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('readable', () => {
      let chunk;
      while ((chunk = process.stdin.read()) !== null) {
        data += chunk;
      }
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

async function interactiveEdit(
  formattedMessage: string,
  commitMessage: CommitMessage,
  templateEngine: TemplateEngine,
  format: string
): Promise<string> {
  console.log(chalk.blue('\nInteractive mode: Review and edit your commit message'));

  const shouldEdit = await inquirer.confirm({
    message: 'Would you like to edit the commit message?',
    default: false,
  });

  if (!shouldEdit) {
    return formattedMessage;
  }

  const edits = await inquirer.checkbox({
    message: 'Select fields to edit:',
    choices: [
      { name: `Type: ${commitMessage.type}`, value: 'type', checked: true },
      { name: `Scope: ${commitMessage.scope || '(none)'}`, value: 'scope', checked: false },
      { name: `Subject: ${commitMessage.subject}`, value: 'subject', checked: true },
      { name: 'Body', value: 'body', checked: commitMessage.body ? true : false },
      { name: 'Footer', value: 'footer', checked: commitMessage.footer ? true : false },
    ],
  });

  if (edits.length === 0) {
    return formattedMessage;
  }

  const newMessage = { ...commitMessage };

  for (const field of edits) {
    const value = await inquirer.input({
      message: `Enter new ${field}:`,
      default: String(newMessage[field as keyof CommitMessage] || ''),
    });
    (newMessage as Record<string, unknown>)[field] = value;
  }

  return templateEngine.formatMessage(newMessage as CommitMessage, format);
}

async function commitChanges(message: string): Promise<void> {
  const { execa } = await import('execa');

  try {
    const lines = message.split('\n');
    const firstLine = lines[0];
    const body = lines.slice(1).join('\n').trim();

    if (body) {
      const { stdout } = await execa('git', ['commit', '-F', '-'], {
        stdin: message,
        cwd: process.cwd(),
        reject: true,
      });
      console.log(chalk.green('\nChanges committed successfully!'));
    } else {
      const { stdout } = await execa('git', ['commit', '-m', firstLine], {
        cwd: process.cwd(),
        reject: true,
      });
      console.log(chalk.green('\nChanges committed successfully!'));
    }
  } catch (error) {
    console.error(chalk.red(`\nFailed to commit: ${error instanceof Error ? error.message : 'Unknown error'}`));
    console.log(chalk.yellow('\nYou can manually commit with:'));
    console.log(chalk.cyan(`git commit -m "${message.replace(/\n/g, '\\n')}"`));
    process.exit(1);
  }
}
