import { useEffect, useRef, useState } from 'react';
import { Button, Chip, Icon, Spinner } from '@editbay/ui';

export type ChatEntry =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'assistant'; text: string }
  | { id: string; kind: 'error'; text: string }
  | { id: string; kind: 'tool'; name: string; ok: boolean; summary: string }
  | {
      id: string;
      kind: 'proposal';
      summary: string;
      changes: string[];
      commands: unknown[];
      applied?: boolean;
      discarded?: boolean;
      error?: string;
    };

const QUICK_PROMPTS = [
  'Tighten the intro to 2 seconds',
  'Add a warm cinematic grade',
  'Put the brand title at the start',
];

function formatTokens(count: number): string {
  if (count >= 1000) return `${(count / 1000).toFixed(1)}k`;
  return String(count);
}

export function ChatPanel({
  entries,
  busy,
  status,
  connected,
  providerLabel,
  modelLabel,
  autoApply,
  usage,
  contextPercent,
  onSend,
  onStop,
  onApply,
  onDiscard,
  onClear,
  onToggleAutoApply,
  onOpenSettings,
}: {
  entries: ChatEntry[];
  busy: boolean;
  status: string;
  connected: boolean;
  providerLabel: string;
  modelLabel: string;
  autoApply: boolean;
  usage: { inputTokens: number; outputTokens: number };
  contextPercent: number;
  onSend: (text: string) => void;
  onStop: () => void;
  onApply: (id: string) => void;
  onDiscard: (id: string) => void;
  onClear: () => void;
  onToggleAutoApply: () => void;
  onOpenSettings: () => void;
}) {
  const [text, setText] = useState('');
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [entries, busy, status]);

  const submit = () => {
    const value = text.trim();
    if (!value || busy) return;
    setText('');
    onSend(value);
  };

  return (
    <div className="chat">
      <div className="chat-log" ref={logRef}>
        {entries.length === 0 ? (
          <div className="chat-intro">
            <div>
              <div className="chat-intro-title">Edit with Agent</div>
              <div style={{ color: 'var(--text-dim)', fontSize: 12.5 }}>
                Describe the cut, pacing or look. Every edit runs as a validated timeline command with full undo.
              </div>
            </div>
            {!connected ? (
              <div className="proposal">
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <Icon name="key" size={14} />
                  <div style={{ fontSize: 12.5, fontWeight: 500 }}>Connect a model</div>
                </div>
                <div className="hint">OpenRouter OAuth, your own API key, or a local model.</div>
                <div className="row">
                  <Button size="sm" variant="primary" onClick={onOpenSettings} icon="bolt">
                    Connect
                  </Button>
                </div>
              </div>
            ) : null}
            <div style={{ display: 'grid', gap: 6 }}>
              <div className="label">Try asking</div>
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="prompt-card"
                  onClick={() => {
                    setText(prompt);
                    inputRef.current?.focus();
                  }}
                >
                  <span className="prompt-card-arrow" aria-hidden="true">
                    →
                  </span>
                  <span>{prompt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {entries.map((entry) => {
          if (entry.kind === 'user') {
            return (
              <div key={entry.id} className="msg user fade-in">
                <div className="msg-role">You</div>
                <div className="msg-body">{entry.text}</div>
              </div>
            );
          }
          if (entry.kind === 'assistant') {
            return (
              <div key={entry.id} className="msg assistant fade-in">
                <div className="msg-role">Editbay</div>
                <div className="msg-body">{entry.text}</div>
              </div>
            );
          }
          if (entry.kind === 'error') {
            return (
              <div key={entry.id} className="msg error fade-in">
                <div className="msg-role">Error</div>
                <div className="msg-body">{entry.text}</div>
              </div>
            );
          }
          if (entry.kind === 'tool') {
            return (
              <div key={entry.id} className="msg-tool fade-in">
                <span className={entry.ok ? 'ok' : 'fail'}>{entry.ok ? '✓' : '×'}</span>
                <span>{entry.name}</span>
                <span>· {entry.summary}</span>
              </div>
            );
          }
          return (
            <div key={entry.id} className="proposal fade-in">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div className="label">{entry.applied ? 'Applied' : entry.discarded ? 'Discarded' : 'Proposed edit'}</div>
                <Chip tone={entry.applied ? 'accent' : entry.error ? 'danger' : undefined}>
                  {entry.commands.length} command{entry.commands.length === 1 ? '' : 's'}
                </Chip>
              </div>
              {entry.summary ? <div style={{ fontSize: 12.5 }}>{entry.summary}</div> : null}
              <div className="changes">
                {entry.changes.map((change, index) => (
                  <div key={index} style={{ display: 'flex', gap: 6 }}>
                    <span style={{ color: 'var(--accent)' }}>·</span>
                    <span>{change}</span>
                  </div>
                ))}
              </div>
              {entry.error ? <div className="error-text">{entry.error}</div> : null}
              {!entry.applied && !entry.discarded ? (
                <div className="row">
                  <Button size="sm" variant="ghost" onClick={() => onDiscard(entry.id)}>
                    Discard
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => onApply(entry.id)} icon="check">
                    Apply
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}

        {busy ? (
          <div className="msg-tool">
            <Spinner />
            <span>{status || 'Thinking…'}</span>
          </div>
        ) : null}
      </div>

      <div className="composer">
        <div className="agent-meta">
          <span
            className={`meta-stat mono ${contextPercent >= 80 ? 'warn' : ''}`.trim()}
            title="Session context window usage (rolling 24-message / 60k-char budget)"
          >
            ctx {contextPercent}%
          </span>
          {usage.inputTokens + usage.outputTokens > 0 ? (
            <span
              className="meta-stat mono"
              title={`Input: ${usage.inputTokens} · Output: ${usage.outputTokens}`}
            >
              {formatTokens(usage.inputTokens + usage.outputTokens)} tok
            </span>
          ) : null}
          <div style={{ flex: 1 }} />
          <button
            type="button"
            className="meta-btn mono"
            title={autoApply ? 'Auto-apply edits (click to switch to Review mode)' : 'Review edits before applying (click to switch to Auto)'}
            onClick={onToggleAutoApply}
          >
            {autoApply ? 'auto' : 'review'}
          </button>
          {entries.length > 0 ? (
            <button type="button" className="meta-btn mono" title="Clear chat & reset context" onClick={onClear}>
              clear
            </button>
          ) : null}
        </div>
        <div className="composer-box">
          <textarea
            ref={inputRef}
            value={text}
            placeholder={connected ? 'Describe an edit…' : 'Connect a model in Settings to start…'}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
          />
          <div className="composer-row">
            <button
              type="button"
              className={`model-pill ${connected ? '' : 'disconnected'}`.trim()}
              title={`${providerLabel} · ${modelLabel} — click to configure`}
              onClick={onOpenSettings}
            >
              <span className={connected ? 'dot-live' : 'dot-warn'} />
              <span className="model-pill-provider">{providerLabel}</span>
              <span className="model-pill-sep">·</span>
              <span className="model-pill-model">{modelLabel}</span>
            </button>
            <div style={{ flex: 1 }} />
            {busy ? (
              <Button size="sm" variant="ghost" onClick={onStop} icon="x">
                Stop
              </Button>
            ) : null}
            <Button size="sm" variant="primary" onClick={submit} disabled={busy || !text.trim()} icon="send">
              Send
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
