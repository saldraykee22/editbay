import { describe, expect, it } from 'vitest';
import { buildCliInvocation, buildCliPrompt, isCliBridgeId, parseCliResponse } from './cli';

describe('local CLI bridge helpers', () => {
  it('identifies supported CLI bridge ids', () => {
    expect(isCliBridgeId('claude-cli')).toBe(true);
    expect(isCliBridgeId('codex-cli')).toBe(true);
    expect(isCliBridgeId('opencode-cli')).toBe(true);
    expect(isCliBridgeId('openrouter')).toBe(false);
  });

  it('builds safe read-only invocations for each CLI', () => {
    expect(buildCliInvocation('claude-cli', 'sonnet')).toMatchObject({
      binary: 'claude',
      args: ['-p', '--output-format', 'text', '--permission-mode', 'plan', '--model', 'sonnet'],
    });
    expect(buildCliInvocation('codex-cli', 'default')).toMatchObject({
      binary: 'codex',
      args: ['exec', '--sandbox', 'read-only', '--color', 'never', '-'],
    });
    expect(buildCliInvocation('opencode-cli', 'opencode-go/deepseek-v4.1-flash')).toMatchObject({
      binary: 'opencode',
      args: ['run', '-m', 'opencode-go/deepseek-v4.1-flash'],
    });
  });

  it('parses fenced JSON toolCalls into ChatResponse', () => {
    const raw = '```json\n{"text":"","toolCalls":[{"name":"apply_commands","arguments":{"commands":[{"op":"add_text","text":"Hi","startMs":0,"durationMs":2000}]}}]}\n```';
    const parsed = parseCliResponse(raw);
    expect(parsed.toolCalls).toHaveLength(1);
    expect(parsed.toolCalls[0]).toMatchObject({
      id: 'cli_1',
      name: 'apply_commands',
      arguments: { commands: [{ op: 'add_text', text: 'Hi', startMs: 0, durationMs: 2000 }] },
    });
  });

  it('falls back to plain text when output is not a toolCall envelope', () => {
    const parsed = parseCliResponse('ok');
    expect(parsed).toEqual({ text: 'ok', toolCalls: [], finishReason: 'stop' });
  });

  it('includes tool bridge instructions when tools are provided', () => {
    const prompt = buildCliPrompt({
      model: 'default',
      messages: [{ role: 'user', content: 'trim intro' }],
      tools: [{ name: 'apply_commands', description: 'Apply timeline edits', parameters: { type: 'object' } }],
    });
    expect(prompt).toContain('[EDITBAY TOOL BRIDGE]');
    expect(prompt).toContain('apply_commands');
  });
});
