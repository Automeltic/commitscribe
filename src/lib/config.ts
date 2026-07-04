import { cosmiconfig } from 'cosmiconfig';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Config } from './types.js';

const CONFIG_MODULE_NAME = 'commitscribe';

const defaultConfig: Config = {
  provider: 'openai',
  apiKey: undefined,
  model: 'gpt-4o-mini',
  temperature: 0.3,
  maxTokens: 500,
  format: 'conventional',
  templatePath: undefined,
  diffTruncation: 'smart',
  context: {
    includeBranch: true,
    includeRecentCommits: 3,
    includeIssueRefs: true,
  },
  hook: {
    enabled: false,
  },
  interactive: true,
};

export class ConfigManager {
  private config: Config;
  private configPath: string | null = null;

  constructor() {
    this.config = { ...defaultConfig };
  }

  async load(projectRoot?: string): Promise<Config> {
    const explorer = cosmiconfig(CONFIG_MODULE_NAME, {
      searchPlaces: [
        'package.json',
        `.${CONFIG_MODULE_NAME}rc`,
        `.${CONFIG_MODULE_NAME}rc.json`,
        `.${CONFIG_MODULE_NAME}rc.yaml`,
        `.${CONFIG_MODULE_NAME}rc.yml`,
        `.${CONFIG_MODULE_NAME}rc.js`,
        `${CONFIG_MODULE_NAME}.config.js`,
      ],
    });

    try {
      const result = await explorer.search(projectRoot);
      if (result) {
        this.configPath = result.filepath;
        this.config = this.mergeConfig(result.config as Partial<Config>);
      }
    } catch {
      // No config file found, use defaults
    }

    this.config = this.applyEnvVariables(this.config);
    return this.config;
  }

  getConfig(): Config {
    return this.config;
  }

  getConfigPath(): string | null {
    return this.configPath;
  }

  get<K extends keyof Config>(key: K): Config[K] {
    return this.config[key];
  }

  set<K extends keyof Config>(key: K, value: Config[K]): void {
    this.config[key] = value;
  }

  getAll(): Config {
    return { ...this.config };
  }

  async init(projectRoot: string): Promise<string> {
    const configPath = join(projectRoot, `.${CONFIG_MODULE_NAME}rc.json`);
    const defaultConfigFile = JSON.stringify({
      provider: 'openai',
      model: 'gpt-4o-mini',
      temperature: 0.3,
      maxTokens: 500,
      format: 'conventional',
      diffTruncation: 'smart',
      context: {
        includeBranch: true,
        includeRecentCommits: 3,
        includeIssueRefs: true,
      },
      hook: {
        enabled: false,
      },
      interactive: true,
    }, null, 2);

    const { writeFileSync } = await import('fs');
    writeFileSync(configPath, defaultConfigFile, 'utf-8');
    this.configPath = configPath;
    return configPath;
  }

  private mergeConfig(fileConfig: Partial<Config>): Config {
    const merged: Config = { ...defaultConfig };

    if (fileConfig.provider) merged.provider = fileConfig.provider;
    if (fileConfig.apiKey !== undefined) merged.apiKey = fileConfig.apiKey;
    if (fileConfig.model) merged.model = fileConfig.model;
    if (fileConfig.temperature !== undefined) merged.temperature = fileConfig.temperature;
    if (fileConfig.maxTokens !== undefined) merged.maxTokens = fileConfig.maxTokens;
    if (fileConfig.format) merged.format = fileConfig.format;
    if (fileConfig.templatePath !== undefined) merged.templatePath = fileConfig.templatePath;
    if (fileConfig.diffTruncation !== undefined) merged.diffTruncation = fileConfig.diffTruncation;
    if (fileConfig.context) {
      merged.context = {
        ...defaultConfig.context,
        ...fileConfig.context,
      };
    }
    if (fileConfig.hook) {
      merged.hook = {
        ...defaultConfig.hook,
        ...fileConfig.hook,
      };
    }
    if (fileConfig.interactive !== undefined) merged.interactive = fileConfig.interactive;

    return merged;
  }

  private applyEnvVariables(config: Config): Config {
    const envVarMap: Record<string, keyof Config> = {
      COMMITSCRIBE_PROVIDER: 'provider',
      COMMITSCRIBE_MODEL: 'model',
      COMMITSCRIBE_TEMPERATURE: 'temperature',
      COMMITSCRIBE_MAX_TOKENS: 'maxTokens',
      COMMITSCRIBE_FORMAT: 'format',
      COMMITSCRIBE_TEMPLATE_PATH: 'templatePath',
      COMMITSCRIBE_DIFF_TRUNCATION: 'diffTruncation',
      COMMITSCRIBE_INTERACTIVE: 'interactive',
    };

    const nestedEnvVarMap: Record<string, { parent: keyof Config; child: string }> = {
      COMMITSCRIBE_INCLUDE_BRANCH: { parent: 'context', child: 'includeBranch' },
      COMMITSCRIBE_INCLUDE_RECENT_COMMITS: { parent: 'context', child: 'includeRecentCommits' },
      COMMITSCRIBE_INCLUDE_ISSUE_REFS: { parent: 'context', child: 'includeIssueRefs' },
      COMMITSCRIBE_HOOK_ENABLED: { parent: 'hook', child: 'enabled' },
    };

    const result = { ...config };

    for (const [envVar, configKey] of Object.entries(envVarMap)) {
      const value = process.env[envVar];
      if (value !== undefined) {
        if (configKey === 'temperature' || configKey === 'maxTokens') {
          (result as Record<string, unknown>)[configKey] = Number(value);
        } else if (configKey === 'interactive') {
          (result as Record<string, unknown>)[configKey] = value === 'true';
        } else {
          (result as Record<string, unknown>)[configKey] = value;
        }
      }
    }

    for (const [envVar, path] of Object.entries(nestedEnvVarMap)) {
      const value = process.env[envVar];
      if (value !== undefined) {
        const parent = result[path.parent] as Record<string, unknown>;
        if (path.child === 'includeRecentCommits') {
          parent[path.child] = Number(value);
        } else if (path.child === 'includeBranch' || path.child === 'includeIssueRefs' || path.child === 'enabled') {
          parent[path.child] = value === 'true';
        } else {
          parent[path.child] = value;
        }
      }
    }

    if (process.env.COMMITSCRIBE_API_KEY) {
      result.apiKey = process.env.COMMITSCRIBE_API_KEY;
    }

    return result;
  }
}

export const configManager = new ConfigManager();
