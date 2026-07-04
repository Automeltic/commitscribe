import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { execa } from 'execa';
import { GenerateOptions, CommitMessage } from './types.js';
import { ContextBuilder } from './context.js';

export interface LLMResponse {
  type: string;
  scope: string | null;
  subject: string;
  body: string;
  footer: string;
}

export interface LLMProvider {
  name: string;
  generate(options: GenerateOptions): Promise<LLMResponse>;
}

export class OpenAIProvider implements LLMProvider {
  name = 'openai';
  private client: OpenAI;

  constructor(apiKey: string, model: string = 'gpt-4o-mini') {
    this.client = new OpenAI({ apiKey });
    this.model = model;
  }

  async generate(options: GenerateOptions): Promise<LLMResponse> {
    const { contextBuilder } = await import('./context.js');
    const cb = new ContextBuilder();

    const contextResult = await cb.buildContext({
      diff: options.diff,
      branch: options.branch,
      recentCommits: options.recentCommits,
      issueRefs: options.issueRefs,
      maxTokens: options.maxTokens || 8000,
    });

    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: 'system',
          content: 'You are an expert at writing conventional commit messages. Always respond with valid JSON only.',
        },
        {
          role: 'user',
          content: contextResult.prompt,
        },
      ],
      temperature: options.temperature || 0.3,
      max_tokens: options.maxTokens || 500,
    });

    const content = response.choices[0]?.message?.content || '';
    const parsed = cb.parseLLMResponse(content);

    if (!parsed) {
      throw new Error('Failed to parse LLM response');
    }

    return parsed;
  }
}

export class AnthropicProvider implements LLMProvider {
  name = 'anthropic';
  private client: Anthropic;
  private model: string;

  constructor(apiKey: string, model: string = 'claude-3-5-sonnet-20240620') {
    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  async generate(options: GenerateOptions): Promise<LLMResponse> {
    const cb = new ContextBuilder();

    const contextResult = await cb.buildContext({
      diff: options.diff,
      branch: options.branch,
      recentCommits: options.recentCommits,
      issueRefs: options.issueRefs,
      maxTokens: options.maxTokens || 8000,
    });

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: options.maxTokens || 500,
      temperature: options.temperature || 0.3,
      system: 'You are an expert at writing conventional commit messages. Always respond with valid JSON only.',
      messages: [
        {
          role: 'user',
          content: contextResult.prompt,
        },
      ],
    });

    const content = response.content[0].type === 'text' ? response.content[0].text : '';
    const parsed = cb.parseLLMResponse(content);

    if (!parsed) {
      throw new Error('Failed to parse LLM response');
    }

    return parsed;
  }
}

export class OllamaProvider implements LLMProvider {
  name = 'ollama';
  private baseURL: string;
  private model: string;

  constructor(baseURL: string = 'http://localhost:11434', model: string = 'llama3') {
    this.baseURL = baseURL;
    this.model = model;
  }

  async generate(options: GenerateOptions): Promise<LLMResponse> {
    const cb = new ContextBuilder();

    const contextResult = await cb.buildContext({
      diff: options.diff,
      branch: options.branch,
      recentCommits: options.recentCommits,
      issueRefs: options.issueRefs,
      maxTokens: options.maxTokens || 8000,
    });

    try {
      const { stdout } = await execa('curl', [
        '-s',
        this.baseURL + '/api/generate',
        '-d', JSON.stringify({
          model: this.model,
          prompt: contextResult.prompt,
          stream: false,
          options: {
            temperature: options.temperature || 0.3,
            num_predict: options.maxTokens || 500,
          },
        }),
      ], { reject: true });

      const response = JSON.parse(stdout);
      const content = response.response || '';
      const parsed = cb.parseLLMResponse(content);

      if (!parsed) {
        throw new Error('Failed to parse LLM response');
      }

      return parsed;
    } catch (error) {
      throw new Error(`Ollama request failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
}

export class LLMClient {
  private providers: Map<string, LLMProvider> = new Map();

  registerProvider(name: string, provider: LLMProvider): void {
    this.providers.set(name, provider);
  }

  getProvider(name: string): LLMProvider | undefined {
    return this.providers.get(name);
  }

  async generate(options: GenerateOptions & { providerName?: string; apiKey?: string; model?: string; baseURL?: string }): Promise<LLMResponse> {
    const providerName = options.providerName || options.provider || 'openai';
    let provider = this.providers.get(providerName);

    if (!provider) {
      if (providerName === 'openai') {
        const apiKey = options.apiKey || process.env.COMMITSCRIBE_API_KEY || process.env.OPENAI_API_KEY;
        if (!apiKey) {
          throw new Error('OpenAI API key is required. Set COMMITSCRIBE_API_KEY or OPENAI_API_KEY environment variable.');
        }
        provider = new OpenAIProvider(apiKey, options.model || 'gpt-4o-mini');
      } else if (providerName === 'anthropic') {
        const apiKey = options.apiKey || process.env.COMMITSCRIBE_ANTHROPIC_API_KEY;
        if (!apiKey) {
          throw new Error('Anthropic API key is required. Set COMMITSCRIBE_ANTHROPIC_API_KEY environment variable.');
        }
        provider = new AnthropicProvider(apiKey, options.model || 'claude-3-5-sonnet-20240620');
      } else if (providerName === 'ollama') {
        provider = new OllamaProvider(options.baseURL || 'http://localhost:11434', options.model || 'llama3');
      } else {
        throw new Error(`Unknown provider: ${providerName}`);
      }
      this.providers.set(providerName, provider);
    }

    return provider.generate(options);
  }
}

export const llmClient = new LLMClient();
