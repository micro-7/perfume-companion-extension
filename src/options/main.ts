import { describeError, LlmError } from '../llm/errors';
import { ollamaCheckAccess, ollamaTags, type OllamaModelInfo } from '../llm/ollama';
import { pickOllamaModel } from '../llm/pickModel';
import { compatGenerate, COMPAT_LABEL, type CompatProvider } from '../llm/openaiCompat';
import { ProviderKeyError, QuotaExceededError } from '../llm/errors';
import { getSettings, maskKey, normalizeOllamaUrl, saveSettings } from '../shared/settings';
import { initShops } from './shops';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const origin = `chrome-extension://${chrome.runtime.id}`;
let savedKey = '';
/** Saved keys of the two optional AIs. */
const cloudKeys: Record<CompatProvider, string> = { groq: '', openrouter: '' };
const CLOUD: CompatProvider[] = ['groq', 'openrouter'];
let installed: OllamaModelInfo[] = [];

function setResult(node: HTMLElement, text: string, ok: boolean): void {
  node.textContent = text;
  node.className = ok ? 'ok' : 'err';
}

function showKeyState(): void {
  const hasKey = !!savedKey;
  $('key-saved').hidden = !hasKey;
  $('key-entry').hidden = hasKey;
  $('key-mask').textContent = maskKey(savedKey);
}

function showCloudKeyState(p: CompatProvider): void {
  const has = !!cloudKeys[p];
  $(`${p}-saved`).hidden = !has;
  $(`${p}-entry`).hidden = has;
  $(`${p}-mask`).textContent = maskKey(cloudKeys[p]);
}

const cloudKeyField = (p: CompatProvider) => (p === 'groq' ? 'groqApiKey' : 'openrouterApiKey') as 'groqApiKey' | 'openrouterApiKey';

/** Deletes the key at once (no Save needed). From then on that AI is skipped. */
async function removeCloudKey(p: CompatProvider): Promise<void> {
  await saveSettings({ [cloudKeyField(p)]: '' });
  cloudKeys[p] = '';
  $<HTMLInputElement>(`${p}-key`).value = '';
  showCloudKeyState(p);
  setResult($(`${p}-result`), 'Key removed. This AI will not be used.', true);
}

/** One tiny request with the typed (or saved) key and the model in the box. */
async function testCloud(p: CompatProvider): Promise<void> {
  const result = $(`${p}-result`);
  const apiKey = $<HTMLInputElement>(`${p}-key`).value.trim() || cloudKeys[p];
  const model = $<HTMLInputElement>(`${p}-model`).value.trim();
  if (!apiKey) return setResult(result, 'Paste a key first.', false);
  if (!model) return setResult(result, 'Enter a model first.', false);
  setResult(result, 'Testing…', true);
  try {
    await compatGenerate({
      provider: p,
      apiKey,
      model,
      system: 'Answer with JSON only.',
      prompt: 'Return {"ok": true}.',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      timeoutMs: 20_000,
    });
    setResult(result, 'Works: the key and model were accepted.', true);
  } catch (e) {
    if (e instanceof ProviderKeyError) setResult(result, `${COMPAT_LABEL[p]} rejected the key.`, false);
    else if (e instanceof QuotaExceededError) setResult(result, 'The key is fine, but its free limit is used up right now.', false);
    else setResult(result, e instanceof LlmError ? describeError(e) : 'Could not connect.', false);
  }
}

function fillModelList(selected: string | null): void {
  const select = $<HTMLSelectElement>('ollama-model');
  const auto = pickOllamaModel(installed);
  select.replaceChildren();
  const autoOpt = new Option(auto ? `Auto (picked: ${auto})` : 'Auto (no models found yet)', '');
  select.append(autoOpt);
  for (const m of installed) select.append(new Option(m.name, m.name));
  // Keep a previously chosen model visible even if Ollama is not running right now.
  if (selected && !installed.some((m) => m.name === selected)) select.append(new Option(`${selected} (not found)`, selected));
  select.value = selected ?? '';
  $('ollama-picked').textContent = auto ? `Auto-select would use: ${auto}` : '';
}

async function testOllama(): Promise<void> {
  const result = $('ollama-result');
  setResult(result, 'Testing…', true);
  try {
    const base = { baseUrl: normalizeOllamaUrl($<HTMLInputElement>('ollama-url').value), origin };
    installed = await ollamaTags(base);
    const chosen = $<HTMLSelectElement>('ollama-model').value || null;
    const probe = chosen ?? pickOllamaModel(installed) ?? installed[0]?.name;
    if (probe) await ollamaCheckAccess(base, probe);
    fillModelList(chosen);
    setResult(result, `Connected. ${installed.length} model${installed.length === 1 ? '' : 's'} found.`, true);
  } catch (e) {
    setResult(result, e instanceof LlmError ? describeError(e) : 'Could not connect.', false);
  }
}

async function save(): Promise<void> {
  const typedKey = $<HTMLInputElement>('key-input').value.trim();
  const rpm = Math.max(1, Math.min(60, parseInt($<HTMLInputElement>('gemini-rpm').value, 10) || 10));
  const next = await saveSettings({
    geminiApiKey: typedKey || savedKey,
    geminiModel: $<HTMLInputElement>('gemini-model').value.trim() || 'gemini-flash-lite-latest',
    geminiRpm: rpm,
    groqApiKey: $<HTMLInputElement>('groq-key').value.trim() || cloudKeys.groq,
    groqModel: $<HTMLInputElement>('groq-model').value.trim() || 'openai/gpt-oss-120b',
    openrouterApiKey: $<HTMLInputElement>('openrouter-key').value.trim() || cloudKeys.openrouter,
    openrouterModel: $<HTMLInputElement>('openrouter-model').value.trim() || 'openrouter/free',
    ollamaUrl: normalizeOllamaUrl($<HTMLInputElement>('ollama-url').value) || 'http://localhost:11434',
    ollamaModel: $<HTMLSelectElement>('ollama-model').value || null,
  });
  savedKey = next.geminiApiKey;
  $<HTMLInputElement>('key-input').value = '';
  showKeyState();
  cloudKeys.groq = next.groqApiKey;
  cloudKeys.openrouter = next.openrouterApiKey;
  for (const p of CLOUD) {
    $<HTMLInputElement>(`${p}-key`).value = '';
    showCloudKeyState(p);
  }
  setResult($('save-result'), 'Saved.', true);
}

/** Deletes the saved key at once (no Save needed). Without a key the extension uses the local model. */
async function removeKey(): Promise<void> {
  await saveSettings({ geminiApiKey: '' });
  savedKey = '';
  $<HTMLInputElement>('key-input').value = '';
  showKeyState();
  setResult($('save-result'), 'Key removed. Notes, dupes and prices will use the local model until you add a key again.', true);
}

async function init(): Promise<void> {
  $('origin').textContent = origin;
  $('build').textContent = `Version ${chrome.runtime.getManifest().version}, built ${__BUILD_TIME__}`;
  const s = await getSettings();
  savedKey = s.geminiApiKey;
  $<HTMLInputElement>('gemini-model').value = s.geminiModel;
  $<HTMLInputElement>('gemini-rpm').value = String(s.geminiRpm);
  $<HTMLInputElement>('ollama-url').value = s.ollamaUrl;
  showKeyState();
  cloudKeys.groq = s.groqApiKey;
  cloudKeys.openrouter = s.openrouterApiKey;
  $<HTMLInputElement>('groq-model').value = s.groqModel;
  $<HTMLInputElement>('openrouter-model').value = s.openrouterModel;
  for (const p of CLOUD) {
    showCloudKeyState(p);
    $(`${p}-replace`).addEventListener('click', () => {
      $(`${p}-saved`).hidden = true;
      $(`${p}-entry`).hidden = false;
      $<HTMLInputElement>(`${p}-key`).focus();
    });
    $(`${p}-remove`).addEventListener('click', () => void removeCloudKey(p));
    $(`${p}-test`).addEventListener('click', () => void testCloud(p));
  }
  fillModelList(s.ollamaModel);

  $('key-replace').addEventListener('click', () => {
    $('key-saved').hidden = true;
    $('key-entry').hidden = false;
    $<HTMLInputElement>('key-input').focus();
  });
  $('key-remove').addEventListener('click', () => void removeKey());
  $('ollama-test').addEventListener('click', () => void testOllama());
  $('save').addEventListener('click', () => void save());

  void initShops();

  // Load the installed model list quietly so the dropdown is useful straight away.
  try {
    installed = await ollamaTags({ baseUrl: s.ollamaUrl, origin });
    fillModelList(s.ollamaModel);
  } catch {
    // Ollama may not be running; "Test connection" explains why.
  }
}

void init();
