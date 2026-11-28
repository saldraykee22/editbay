import { useCallback, useEffect, useRef, useState } from 'react';
import { Agent } from '@editbay/harness/agent';
import type { AgentRuntime, AgentTurnInput } from '@editbay/harness/types';
import { applyCommands, describeChanges, type AgentCommand, type EditCommand } from '@editbay/core';
import { effectCatalog } from '@editbay/effects';
import type { ChatEntry } from '../components/ChatPanel';
import type { EditorStore } from './store';
import { providerPreset, hasApiKey, type AppSettings } from './settings';
import { memory, receipts, skills, workspace, IpcProvider } from './workspace';

function isEditCommand(command: AgentCommand): command is EditCommand {
  return command.op !== 'clarify' && command.op !== 'unsupported';
}

function editCommands(commands: AgentCommand[]): EditCommand[] {
  return commands.filter(isEditCommand);
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `m_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export interface AgentUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface AgentController {
  entries: ChatEntry[];
  busy: boolean;
  status: string;
  connected: boolean;
  usage: AgentUsage;
  contextPercent: number;
  send: (text: string) => void;
  stop: () => void;
  applyProposal: (id: string) => void;
  discardProposal: (id: string) => void;
  clear: () => void;
}

/**
 * `AgentTurnInput` gains `signal` in the harness; the intersection keeps this
 * renderer compiling against both the old and the new shape.
 */
type TurnInput = AgentTurnInput & { signal?: AbortSignal };

export function useAgentController({ store, settings }: { store: EditorStore; settings: AppSettings }): AgentController {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [connected, setConnected] = useState(false);
  const [usage, setUsage] = useState<AgentUsage>({ inputTokens: 0, outputTokens: 0 });
  const proposals = useRef(new Map<string, AgentCommand[]>());
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const preset = providerPreset(settings.providerId);
      if (!preset.requiresApiKey) {
        if (alive) setConnected(true);
        return;
      }
      const key = await hasApiKey(settings.providerId);
      if (alive) setConnected(Boolean(key));
    })();
    return () => {
      alive = false;
    };
  }, [settings.providerId]);

  const push = useCallback((entry: ChatEntry) => {
    setEntries((current) => [...current, entry]);
  }, []);

  const send = useCallback(
    (text: string) => {
      const value = text.trim();
      if (!value || busy) return;
      push({ id: newId(), kind: 'user', text: value });
      setBusy(true);
      setStatus('Thinking');

      const runtime: AgentRuntime = {
        project: () => store.project,
        applyCommands: (commands) => store.applyBatch(editCommands(commands)),
        workspace,
        skills,
        memory,
        effects: effectCatalog,
        settings: {
          providerId: settings.providerId,
          model: settings.model,
          autoApply: settings.autoApply,
          temperature: settings.temperature,
          maxTokens: 2048,
          maxSteps: 10,
        },
      };

      const agent = new Agent({
        runtime,
        provider: new IpcProvider({
          providerId: settings.providerId,
          baseUrl: settings.baseUrl,
          onUsage: (turnUsage) => {
            setUsage((prev) => ({
              inputTokens: prev.inputTokens + (turnUsage.inputTokens || 0),
              outputTokens: prev.outputTokens + (turnUsage.outputTokens || 0),
            }));
          },
        }),
        providerConfig: { model: settings.model },
        receipts,
        maxSteps: 10,
      });

      const turn = new AbortController();
      controllerRef.current = turn;

      void (async () => {
        let lastMessage = '';
        try {
          const input: TurnInput = {
            text: value,
            selection: {
              clipId: store.selection.clipId,
              itemId: store.selection.itemId,
              playheadMs: store.playheadMs,
            },
            signal: turn.signal,
          };
          for await (const event of agent.run(input)) {
            if (turn.signal.aborted) break;
            if (event.type === 'status') {
              setStatus(event.text);
            } else if (event.type === 'message') {
              const message = event.text.trim();
              if (!message || message === lastMessage) continue;
              lastMessage = message;
              push({ id: newId(), kind: 'assistant', text: message });
            } else if (event.type === 'tool_end') {
              push({ id: newId(), kind: 'tool', name: event.call.name, ok: event.ok, summary: event.summary });
            } else if (event.type === 'proposal') {
              const before = store.project;
              const preview = applyCommands(before, editCommands(event.commands));
              const changes = preview.ok || preview.results.some((result) => result.ok)
                ? describeChanges(before, preview.project)
                : preview.results
                    .filter((result) => !result.ok)
                    .map((result) => (result.ok ? '' : result.error.message));
              const id = newId();
              proposals.current.set(id, event.commands);
              push({
                id,
                kind: 'proposal',
                summary: event.summary,
                changes: changes.length ? changes : ['No visible change'],
                commands: event.commands,
              });
            } else if (event.type === 'applied') {
              const okCount = event.results.filter((result) => result.ok).length;
              setStatus(`Applied ${okCount} change${okCount === 1 ? '' : 's'}`);
            } else if (event.type === 'error') {
              if (!turn.signal.aborted) push({ id: newId(), kind: 'error', text: event.message });
            }
          }
        } catch (error) {
          if (!turn.signal.aborted) {
            push({ id: newId(), kind: 'error', text: error instanceof Error ? error.message : String(error) });
          }
        } finally {
          if (controllerRef.current === turn) controllerRef.current = null;
          setBusy(false);
          setStatus('');
        }
      })();
    },
    [busy, push, settings, store],
  );

  const stop = useCallback(() => {
    controllerRef.current?.abort();
    setStatus('Stopping…');
  }, []);

  const applyProposal = useCallback(
    (id: string) => {
      const commands = proposals.current.get(id);
      if (!commands) return;
      const before = store.project;
      const batch = store.applyBatch(editCommands(commands));
      const changes = describeChanges(before, batch.project);
      const failed = batch.results.filter((result) => !result.ok);
      setEntries((current) =>
        current.map((entry) =>
          entry.id === id && entry.kind === 'proposal'
            ? {
                ...entry,
                applied: failed.length === 0,
                changes: changes.length ? changes : entry.changes,
                error: failed.length
                  ? failed.map((result) => (result.ok ? '' : result.error.message)).join('; ')
                  : undefined,
              }
            : entry,
        ),
      );
      proposals.current.delete(id);
    },
    [store],
  );

  const discardProposal = useCallback((id: string) => {
    proposals.current.delete(id);
    setEntries((current) => current.map((entry) => (entry.id === id && entry.kind === 'proposal' ? { ...entry, discarded: true } : entry)));
  }, []);

  const clear = useCallback(() => {
    setEntries([]);
    setUsage({ inputTokens: 0, outputTokens: 0 });
    proposals.current.clear();
  }, []);

  // Mirrors the harness history window (24 messages / 60k chars).
  const totalChars = entries.reduce((sum, entry) => {
    if (entry.kind === 'user' || entry.kind === 'assistant' || entry.kind === 'error') return sum + entry.text.length;
    if (entry.kind === 'tool') return sum + entry.summary.length + entry.name.length;
    return sum + entry.summary.length + entry.changes.join('').length;
  }, 0);
  const contextPercent = Math.min(100, Math.round(Math.max(entries.length / 24, totalChars / 60_000) * 100));

  return { entries, busy, status, connected, usage, contextPercent, send, stop, applyProposal, discardProposal, clear };
}
