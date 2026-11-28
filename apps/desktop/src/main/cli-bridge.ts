/**
 * Electron main-process runner for local CLI subscription bridges.
 *
 * Delegates authentication and subscription billing entirely to the user's
 * installed official CLI (`claude`, `codex`, `opencode`) — Editbay never reads
 * consumer session tokens or cookies. Prompts are piped over stdin to avoid
 * Windows command-line quoting/length issues.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  buildCliInvocation,
  buildCliPrompt,
  parseCliResponse,
  type CliBridgeId,
} from '@editbay/harness';
import type { ChatRequest, ChatResponse } from '@editbay/harness';

const CLI_TIMEOUT_MS = 180_000;

function resolveExecutable(binary: string): { command: string; isCmdShim: boolean } | null {
  if (process.platform === 'win32') {
    const probe = spawnSync('where.exe', [binary], { encoding: 'utf8', windowsHide: true });
    if (probe.status !== 0 || !probe.stdout) return null;
    const candidates = probe.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && existsSync(line));
    // Prefer a real .exe over .cmd/.ps1 shims on Windows.
    const exe = candidates.find((c) => /\.exe$/i.test(c));
    if (exe) return { command: exe, isCmdShim: false };
    const cmd = candidates.find((c) => /\.(cmd|bat)$/i.test(c));
    if (cmd) return { command: cmd, isCmdShim: true };
    return candidates[0] ? { command: candidates[0], isCmdShim: false } : null;
  }

  const probe = spawnSync('which', [binary], { encoding: 'utf8' });
  if (probe.status !== 0 || !probe.stdout) return null;
  const found = probe.stdout.trim().split(/\r?\n/)[0]?.trim();
  return found ? { command: found, isCmdShim: false } : null;
}

export async function runCliBridge(
  id: CliBridgeId,
  req: ChatRequest,
  signal?: AbortSignal,
): Promise<ChatResponse> {
  const invocation = buildCliInvocation(id, req.model);
  const resolved = resolveExecutable(invocation.binary);
  if (!resolved) {
    throw new Error(`${invocation.label} not found on PATH. ${invocation.installHint}`);
  }

  const prompt = buildCliPrompt(req);
  const spawnCmd = resolved.isCmdShim ? process.env['ComSpec'] || 'cmd.exe' : resolved.command;
  const spawnArgs = resolved.isCmdShim
    ? ['/d', '/s', '/c', resolved.command, ...invocation.args]
    : invocation.args;

  const stdout = await new Promise<string>((resolveOut, reject) => {
    const child = spawn(spawnCmd, spawnArgs, {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    });

    let out = '';
    let err = '';
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };

    const onAbort = () => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(() => reject(new Error(`${invocation.label} request cancelled.`)));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(() => reject(new Error(`${invocation.label} timed out after ${CLI_TIMEOUT_MS / 1000}s.`)));
    }, CLI_TIMEOUT_MS);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      err += chunk;
    });
    child.on('error', (error) => {
      finish(() => reject(new Error(`Failed to launch ${invocation.label}: ${error.message}`)));
    });
    child.on('close', (code) => {
      if (code !== 0) {
        const detail = (err || out).trim().slice(-400);
        finish(() =>
          reject(
            new Error(
              `${invocation.label} exited with code ${code}${detail ? `: ${detail}` : ''}`,
            ),
          ),
        );
        return;
      }
      finish(() => resolveOut(out));
    });

    child.stdin.end(prompt, 'utf8');
  });

  return parseCliResponse(stdout, invocation.label);
}
