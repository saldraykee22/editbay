import { useEffect, useState } from 'react';
import { Button, Chip, Field, Input, Select, Section } from '@editbay/ui';
import { PROVIDERS, hasApiKey, providerPreset, setApiKey, type AppSettings } from '../state/settings';

export function SettingsPanel({
  settings,
  onChange,
}: {
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
}) {
  const preset = providerPreset(settings.providerId);
  const [apiKey, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [keychain, setKeychain] = useState<boolean | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [ffmpeg, setFfmpeg] = useState<{ version: string | null; source: string | null } | null>(null);

  useEffect(() => {
    let alive = true;
    void window.editbay.appInfo().then((info) => {
      if (alive) setFfmpeg({ version: info.ffmpegVersion, source: info.ffmpegSource });
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void hasApiKey(settings.providerId).then((stored) => {
      if (!alive) return;
      setHasKey(stored);
      setKey('');
    });
    return () => {
      alive = false;
    };
  }, [settings.providerId]);

  const update = (patch: Partial<AppSettings>) => onChange({ ...settings, ...patch });

  const saveKey = async () => {
    const trimmed = apiKey.trim();
    const result = await setApiKey(settings.providerId, apiKey);
    setHasKey(Boolean(trimmed));
    setKeychain(trimmed ? result.encrypted : null);
    if (!trimmed) {
      setTestResult('Key removed.');
    } else if (result.encrypted) {
      setTestResult('Key saved to the OS keychain.');
    } else {
      setTestResult(
        'Warning: the OS keychain is unavailable, so the key is stored unencrypted in secrets.json (user-only permissions).',
      );
    }
    setKey('');
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    const response = await window.editbay.llm.chat({
      providerId: settings.providerId,
      model: settings.model,
      baseUrl: settings.baseUrl,
      messages: [
        { role: 'system', content: 'Reply with exactly: ok' },
        { role: 'user', content: 'ping' },
      ],
      maxTokens: 8,
    });
    setTesting(false);
    setTestResult(response.error ? `Failed: ${response.error}` : `Connected · ${response.text.slice(0, 40) || 'ok'}`);
  };

  const connectOpenRouter = async () => {
    setOauthBusy(true);
    const result = await window.editbay.auth.openrouter();
    setOauthBusy(false);
    if (result.ok) {
      setHasKey(true);
      setTestResult('OpenRouter connected. Pick a model below.');
      update({ providerId: 'openrouter', baseUrl: providerPreset('openrouter').baseUrl });
    } else {
      setTestResult(`OpenRouter failed: ${result.error ?? 'unknown error'}`);
    }
  };

  return (
    <div className="scroll-y">
      <Section title="Model">
        <Field label="Provider">
          <Select
            value={settings.providerId}
            onChange={(event) => {
              const next = providerPreset(event.target.value);
              update({ providerId: next.id, baseUrl: next.baseUrl, model: next.defaultModel });
              setTestResult(null);
            }}
          >
            {PROVIDERS.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="hint">{preset.hint}</div>

        <Field label="Model">
          <Input
            value={settings.model}
            list="model-list"
            onChange={(event) => update({ model: event.target.value })}
            placeholder="model id"
          />
          <datalist id="model-list">
            {preset.models.map((model) => (
              <option key={model} value={model} />
            ))}
          </datalist>
        </Field>

        {!settings.providerId.endsWith('-cli') ? (
          <Field label="Base URL">
            <Input value={settings.baseUrl} onChange={(event) => update({ baseUrl: event.target.value })} />
          </Field>
        ) : null}

        {settings.providerId.endsWith('-cli') ? (
          <div className="proposal">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="dot-live" />
              <span style={{ fontSize: 12, fontWeight: 500 }}>Official local CLI bridge</span>
            </div>
            <div className="hint">
              Runs your installed CLI in read-only mode using your existing subscription login. Editbay never reads
              session tokens or cookies.
            </div>
            <div className="row">
              <Button size="sm" variant="primary" onClick={test} disabled={testing} icon="bolt">
                {testing ? 'Testing…' : 'Test CLI connection'}
              </Button>
            </div>
          </div>
        ) : null}

        {settings.providerId === 'openrouter' ? (
          <div className="proposal">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="dot-live" />
              <span style={{ fontSize: 12 }}>OAuth connect — no key to copy</span>
            </div>
            <div className="hint">Opens your browser, then returns here. The key is stored encrypted by the OS.</div>
            <div className="row">
              <Button size="sm" variant="primary" onClick={connectOpenRouter} disabled={oauthBusy} icon="external">
                {oauthBusy ? 'Waiting for browser…' : 'Connect OpenRouter'}
              </Button>
            </div>
          </div>
        ) : null}

        {!settings.providerId.endsWith('-cli') ? (
          <>
            <Field label="API key" hint={hasKey ? 'A key is stored for this provider.' : 'Stored in the OS keychain, never written to project files.'}>
              <Input
                type="password"
                value={apiKey}
                placeholder={hasKey ? '••••••••••••  (stored)' : 'sk-…'}
                onChange={(event) => setKey(event.target.value)}
              />
            </Field>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <Button size="sm" onClick={saveKey} icon="save">
                Save key
              </Button>
              <Button size="sm" variant="ghost" onClick={test} disabled={testing} icon="bolt">
                {testing ? 'Testing…' : 'Test connection'}
              </Button>
              {keychain === false ? <Chip tone="warn">Unencrypted storage</Chip> : null}
            </div>
          </>
        ) : null}
        {testResult ? (
          <div
            className="hint"
            style={{
              color:
                testResult.startsWith('Failed') || testResult.startsWith('Warning')
                  ? 'var(--danger)'
                  : 'var(--accent)',
            }}
          >
            {testResult}
          </div>
        ) : null}
      </Section>

      <div className="hairline" />

      <Section title="Behaviour">
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={settings.autoApply}
            onChange={(event) => update({ autoApply: event.target.checked })}
          />
          <span style={{ fontSize: 12.5 }}>Apply edits immediately</span>
        </label>
        <div className="hint">
          When off, Editbay proposes a change set and waits for your approval. Undo works either way.
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={settings.showSafeArea}
            onChange={(event) => update({ showSafeArea: event.target.checked })}
          />
          <span style={{ fontSize: 12.5 }}>Show title-safe guides</span>
        </label>
      </Section>

      <div className="hairline" />

      <Section title="FFmpeg">
        <div className="hint">
          {ffmpeg?.version
            ? `FFmpeg ${ffmpeg.version} · ${ffmpeg.source ?? 'unknown'} build · LGPL, no GPL codecs — replace it with EDITBAY_FFMPEG.`
            : 'FFmpeg not found — install it on PATH or set EDITBAY_FFMPEG.'}{' '}
          <a href="https://github.com/BtbN/FFmpeg-Builds" target="_blank" rel="noreferrer">
            FFmpeg LGPL source
          </a>
        </div>
      </Section>

      <div className="hairline" />

      <Section title="Privacy">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <Chip tone="accent">Local-first</Chip>
          <Chip>No upload</Chip>
          <Chip>BYOK</Chip>
        </div>
        <div className="hint">
          Video, audio and images never leave this machine. Only the prompt text, asset labels, timeline summary and the
          skills you enable are sent to the model you choose.
        </div>
        <div className="hint">
          Have Claude Pro, ChatGPT Plus or Gemini CLI? Connect them officially without extra API keys via{' '}
          <span className="mono">editbay-mcp</span>.
        </div>
      </Section>
    </div>
  );
}
