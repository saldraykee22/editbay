/**
 * Pure prompt builder and response parser for local CLI subscription bridges
 * (Claude Code, Codex CLI, OpenCode CLI).
 *
 * Kept free of Node built-ins so both tests and shared packages can import it
 * safely; the Electron main process owns the actual `child_process.spawn`.
 */
import type { ChatRequest, ChatResponse, ToolCall } from '../types';
import { emptyResponseError } from './base';

export type CliBridgeId = 'claude-cli' | 'codex-cli' | 'opencode-cli';

export interface CliInvocation {
  binary: string;
  args: string[];
  label: string;
  installHint: string;
}

export function isCliBridgeId(id: string): id is CliBridgeId {
  return id === 'claude-cli' || id === 'codex-cli' || id === 'opencode-cli';
}

export function buildCliInvocation(id: CliBridgeId, model?: string): CliInvocation {
  const cleanModel = model?.trim();
  const useModel = cleanModel && cleanModel.toLowerCase() !== 'default' ? cleanModel : undefined;

  if (id === 'claude-cli') {
    return {
      binary: 'claude',
      args: [
        '-p',
        '--output-format',
        'text',
        '--permission-mode',
        'plan',
        ...(useModel ? ['--model', useModel] : []),
      ],
      label: 'Claude Code CLI',
      installHint: 'Install Claude Code (`npm i -g @anthropic-ai/claude-code`) and run `claude` to sign in.',
    };
  }

  if (id === 'codex-cli') {
    return {
      binary: 'codex',
      args: [
        'exec',
        '--sandbox',
        'read-only',
        '--color',
        'never',
        ...(useModel ? ['-m', useModel] : []),
        '-',
      ],
      label: 'Codex CLI',
      installHint: 'Install Codex CLI (`npm i -g @openai/codex`) and run `codex login`.',
    };
  }

  return {
    binary: 'opencode',
    args: ['run', ...(useModel ? ['-m', useModel] : [])],
    label: 'OpenCode CLI',
    installHint: 'Install OpenCode (`npm i -g opencode-ai`) and sign in with your subscription.',
  };
}

/**
 * Serializes a ChatRequest into a single stdin prompt for a stateless CLI turn.
 * When tools are supplied, instructs the CLI to respond with a JSON envelope
 * so Editbay's validated command engine executes every timeline mutation.
 */
export function buildCliPrompt(req: ChatRequest): string {
  const parts: string[] = [];

  for (const msg of req.messages) {
    if (msg.role === 'system') {
      parts.push(`[SYSTEM]\n${msg.content}`);
    } else if (msg.role === 'user') {
      parts.push(`[USER]\n${msg.content}`);
    } else if (msg.role === 'assistant') {
      const calls =
        msg.toolCalls && msg.toolCalls.length > 0
          ? `\nTool calls: ${JSON.stringify(msg.toolCalls.map((c) => ({ name: c.name, arguments: c.arguments })))}`
          : '';
      parts.push(`[ASSISTANT]\n${msg.content}${calls}`);
    } else if (msg.role === 'tool') {
      parts.push(`[TOOL RESULT: ${msg.name ?? 'tool'}]\n${msg.content}`);
    }
  }

  if (req.tools && req.tools.length > 0) {
    const toolList = req.tools
      .map((t) => `- ${t.name}: ${t.description}\n  schema: ${JSON.stringify(t.parameters)}`)
      .join('\n');
    parts.push(
      [
        '[EDITBAY TOOL BRIDGE]',
        'Do NOT run shell commands or modify files directly. You are answering inside Editbay.',
        'Available tools:',
        toolList,
        'If you need to invoke one or more tools, respond ONLY with a JSON object:',
        '{"text":"","toolCalls":[{"name":"apply_commands","arguments":{"commands":[...]}}]}',
        'If you are giving a final answer with no tool calls, reply in plain text.',
      ].join('\n'),
    );
  }

  return parts.join('\n\n');
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(candidate.slice(start, end + 1));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

export function parseCliResponse(rawOutput: string, label = 'CLI Bridge'): ChatResponse {
  const trimmed = rawOutput.trim();
  if (!trimmed) throw emptyResponseError(label);

  const obj = extractJsonObject(trimmed);
  if (obj && Array.isArray(obj['toolCalls'])) {
    const toolCalls: ToolCall[] = [];
    let idx = 1;
    for (const item of obj['toolCalls']) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec['name'] !== 'string' || !rec['name'].trim()) continue;
      const args =
        rec['arguments'] && typeof rec['arguments'] === 'object' && !Array.isArray(rec['arguments'])
          ? (rec['arguments'] as Record<string, unknown>)
          : {};
      toolCalls.push({ id: `cli_${idx++}`, name: rec['name'].trim(), arguments: args });
    }
    const text = typeof obj['text'] === 'string' ? obj['text'] : '';
    if (toolCalls.length > 0 || text.trim() !== '') {
      return { text, toolCalls, finishReason: toolCalls.length > 0 ? 'tool_calls' : 'stop' };
    }
  }

  return { text: trimmed, toolCalls: [], finishReason: 'stop' };
}
