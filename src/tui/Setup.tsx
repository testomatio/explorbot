import { useKeyboard } from '@opentui/react';
import React, { useMemo, useState } from 'react';
import { type SetupChoice, type SetupStep, protectLoginSecrets } from '../commands/init-command.ts';
import { type ProviderChoice, providerChoices } from '../config.ts';
import { listSites, siteUrlFromInput } from '../global-config.ts';
import { KnowledgeTracker } from '../knowledge-tracker.ts';
import { registerSecret } from '../utils/secrets.ts';
import { theme } from './theme.ts';
import { Dialog, FilterList, type ListItem, TextField } from './overlays/Dialog.tsx';

const STEPS = ['AI provider', 'Site', 'Sign-in'];

export function Setup({ step, onDone, onCancel }: { step: SetupStep; onDone: (choice: SetupChoice) => void; onCancel: () => void }) {
  const [provider, setProvider] = useState<ProviderChoice | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [login, setLogin] = useState<LoginDraft | null>(null);

  useKeyboard((key) => {
    if (key.name !== 'escape') return;
    key.preventDefault();
    if (provider) {
      setProvider(null);
      return;
    }
    if (login) {
      setLogin(null);
      return;
    }
    if (url) {
      setUrl(null);
      return;
    }
    onCancel();
  });

  const choose = (choice: ProviderChoice) => {
    if (choice.hasKey && !step.error) {
      onDone({ provider: choice.provider });
      return;
    }
    setProvider(choice);
  };

  let content = <ProviderStep error={step.error} onChoose={choose} />;
  if (provider) content = <KeyStep provider={provider} onSubmit={(apiKey) => onDone({ provider: provider.provider, apiKey })} />;
  if (step.stage === 'url') content = <UrlStep onSubmit={setUrl} />;
  const finish = (draft: LoginDraft, vars: Record<string, string> = {}) => onDone({ url: url || undefined, auth: draft.text || undefined, saveAuth: draft.save && !!draft.text, vars });
  const submitLogin = (draft: LoginDraft) => {
    const moved = draft.save ? protectLoginSecrets(draft.text) : { text: draft.text, secrets: [] };
    for (const secret of moved.secrets) registerSecret(secret);
    const next = { ...draft, text: moved.text };
    if (!KnowledgeTracker.envVars(next.text).length) {
      finish(next);
      return;
    }
    setLogin(next);
  };
  if (step.stage === 'url' && url) content = <AuthStep url={url} onSubmit={submitLogin} />;
  if (step.stage === 'url' && url && login) content = <VarsStep names={KnowledgeTracker.envVars(login.text)} onSubmit={(vars) => finish(login, vars)} />;

  let current = 0;
  if (step.stage === 'url') current = 1;
  if (step.stage === 'url' && url) current = 2;

  return (
    <box width="100%" height="100%" backgroundColor={theme.bg} flexDirection="column" paddingLeft={2} paddingTop={1}>
      <text>
        <span fg={theme.accent}>◆ explorbot</span>
        <span fg={theme.muted}>{'   '}</span>
        {STEPS.map((label, index) => {
          let fg = theme.muted;
          let mark = `${index + 1}`;
          if (index < current) {
            fg = theme.success;
            mark = '✓';
          }
          if (index === current) fg = theme.accent;
          let separator = '';
          if (index < STEPS.length - 1) separator = '  ›  ';
          return (
            <span key={label} fg={fg}>
              {`${mark} ${label}`}
              <span fg={theme.muted}>{separator}</span>
            </span>
          );
        })}
      </text>
      {content}
    </box>
  );
}

function ProviderStep({ error, onChoose }: { error?: string; onChoose: (choice: ProviderChoice) => void }) {
  const items = useMemo<ListItem[]>(() => {
    const choices = providerChoices().filter((choice) => choice.bundled);
    const ready = choices.filter((choice) => choice.hasKey);
    const rest = choices.filter((choice) => !choice.hasKey);
    return [...ready, ...rest].map((choice) => {
      let status = 'needs key';
      let color = theme.text;
      if (choice.hasKey) {
        status = '● ready';
        color = theme.success;
      }
      return { key: choice.provider, label: choice.provider, detail: `${status.padEnd(12)} ${choice.models.model || ''}`, color, labelWidth: 14, value: choice };
    });
  }, []);

  return (
    <Dialog title="AI provider" footer="enter choose · esc quit" width={90} height={22}>
      {error && <Alert text={error} />}
      <Label text="Which AI should Explorbot use?" hint="Type to filter. Ready = API key already found." />
      <box marginTop={1} flexGrow={1}>
        <FilterList items={items} rows={12} placeholder="provider" onSubmit={(item) => onChoose(item.value as ProviderChoice)} />
      </box>
    </Dialog>
  );
}

function KeyStep({ provider, onSubmit }: { provider: ProviderChoice; onSubmit: (apiKey: string) => void }) {
  let hint = `Get one at ${provider.keyUrl || 'your provider dashboard'}`;
  if (provider.hasKey) hint = 'Leave empty to keep the current key';
  return (
    <Dialog title={`${provider.provider} API key`} footer="enter continue · esc back" width={80} height={11}>
      <Field label={provider.envKey || 'API key'} hint={hint}>
        <TextField
          placeholder="paste key"
          onSubmit={(value: string) => {
            if (!value.trim() && !provider.hasKey) return;
            onSubmit(value.trim());
          }}
        />
      </Field>
    </Dialog>
  );
}

function UrlStep({ onSubmit }: { onSubmit: (url: string) => void }) {
  const items = useMemo<ListItem[]>(
    () =>
      listSites().map((site) => ({
        key: site.folder,
        label: site.url,
        detail: site.lastRunAt.slice(0, 10),
        labelWidth: '70%',
        value: site.url,
      })),
    []
  );

  return (
    <Dialog title="Site" footer="enter start · esc quit" width={80} height={Math.min(20, items.length + 10)}>
      <Label text="What should Explorbot test?" hint="localhost:3000, app.example.com or a full URL" />
      <box marginTop={1} flexGrow={1}>
        <FilterList items={items} rows={10} placeholder="address or recent site" onSubmit={(item) => onSubmit(item.value as string)} onSubmitText={onSubmit} emptyText="enter opens this address" />
      </box>
    </Dialog>
  );
}

function AuthStep({ url, onSubmit }: { url: string; onSubmit: (draft: LoginDraft) => void }) {
  const [text, setText] = useState('');
  const [save, setSave] = useState(true);
  useKeyboard((key) => {
    if (!key.ctrl || key.name !== 'r') return;
    key.preventDefault();
    setSave(!save);
  });
  const placeholders = KnowledgeTracker.envVars(text);
  const moved = useMemo(() => (save ? protectLoginSecrets(text).names : []), [text, save]);
  const names = [...new Set([...placeholders, ...moved])];
  let mark = '[ ]';
  if (save) mark = '[x]';
  let next = 'Leave empty if no login is needed';
  if (names.length) next = `Next: set ${names.join(', ')}`;
  return (
    <Dialog title="Sign-in" footer="enter continue · tab use example · ctrl+r remember · esc back" width={80} height={14}>
      <Field label={`How does Explorbot sign in to ${URL.parse(siteUrlFromInput(url))?.host || url}?`} hint="Passwords and tokens are moved to ${env.NAME} and asked next">
        <TextField placeholder="login ${env.EMAIL} password ${env.PASSWORD}" suggestion onInput={setText} onSubmit={(value: string) => onSubmit({ text: value.trim(), save })} />
      </Field>
      <box marginTop={1} onMouseUp={() => setSave(!save)}>
        <text>
          <span fg={theme.accent}>{`${mark} `}</span>
          <span fg={theme.text}>Remember for next runs</span>
        </text>
      </box>
      {save && text && !names.length && <text fg={theme.warning}>{'! Saved as typed — name secrets (password: …) to keep them out'}</text>}
      <text fg={theme.accent2} marginTop={1}>
        {next}
      </text>
    </Dialog>
  );
}

function VarsStep({ names, onSubmit }: { names: string[]; onSubmit: (vars: Record<string, string>) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const index = Object.keys(values).length;
  const name = names[index];
  const existing = process.env[name];
  const submit = (value: string) => {
    if (!value && !existing) return;
    const next = { ...values, [name]: value || existing || '' };
    setValues(next);
    if (Object.keys(next).length === names.length) onSubmit(next);
  };
  let hint = 'Stored in ~/.explorbot/.env · hidden in logs';
  if (existing) hint = 'Already set · leave empty to keep it';
  return (
    <Dialog title={`Secret ${index + 1} of ${names.length}`} footer="enter continue · esc back" width={80} height={11}>
      <Field label={name} hint={hint}>
        <TextField key={name} placeholder="value" onSubmit={(value: string) => submit(value.trim())} />
      </Field>
    </Dialog>
  );
}

function Label({ text, hint }: { text: string; hint?: string }) {
  return (
    <box flexDirection="column" flexShrink={0}>
      <text fg={theme.text}>
        <b>{text}</b>
      </text>
      {hint && <text fg={theme.dim}>{hint}</text>}
    </box>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <box flexDirection="column" marginTop={1} flexShrink={0}>
      <text fg={theme.text}>
        <b>{label}</b>
      </text>
      <box border borderStyle="rounded" borderColor={theme.accent} height={3} paddingLeft={1} paddingRight={1}>
        {children}
      </box>
      {hint && <text fg={theme.dim}>{hint}</text>}
    </box>
  );
}

function Alert({ text }: { text: string }) {
  return (
    <box border={['left']} borderColor={theme.error} paddingLeft={1} marginBottom={1} flexShrink={0}>
      <text fg={theme.error} wrapMode="word">
        {text}
      </text>
    </box>
  );
}

interface LoginDraft {
  text: string;
  save: boolean;
}
