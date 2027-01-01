import { useRef, useState, type RefObject } from 'react';
import { CodeXml, Copy, ClipboardPaste } from 'lucide-react';
import type { Challenge } from '../../types/domain';
import { useLocalization } from '../preferences/localization';
import type { BlocklyEditorHandle } from './BlocklyEditor';
import { stageCode, stageWorkspace } from './stageCode';
import { saveWorkspaceState } from './workspaceFactory';

export function StageCodeDialog({ editor, stage, locked, onLoad }: {
  editor: RefObject<BlocklyEditorHandle | null>;
  stage: Challenge;
  locked: boolean;
  onLoad: () => void;
}) {
  const { t } = useLocalization();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  function open() {
    const api = editor.current;
    const ws = api?.getWorkspace();
    if (!api || !ws || !input.current || locked) return;
    const hasBlocks = ws.getAllBlocks(false).length > 0;
    setReplacing(hasBlocks);
    setCopied(false);
    setError('');
    input.current.value = '';
    try {
      const current = hasBlocks && api.compile();
      if (current && current.mode === 'servo') input.current.value = stageCode(current.compiled.program, stage);
    } catch (reason) {
      setError(String(reason));
    }
    dialog.current?.showModal();
    input.current.select();
  }

  async function clipboard(action: 'copy' | 'paste') {
    const field = input.current!;
    setError('');
    setCopied(false);
    try {
      if (action === 'copy') {
        await navigator.clipboard.writeText(field.value);
        setCopied(true);
      } else {
        const text = await navigator.clipboard.readText();
        if (dialog.current?.open) field.value = text;
      }
    } catch {
      field.select();
      setError(action === 'copy' ? 'Ctrl+C / ⌘C' : 'Ctrl+V / ⌘V');
    }
  }

  function apply() {
    const api = editor.current;
    const ws = api?.getWorkspace();
    if (!api || !ws || locked) return;
    try {
      const next = stageWorkspace(input.current!.value, stage);
      const previous = saveWorkspaceState(ws);
      try {
        api.load(next);
        api.compile();
      } catch (reason) {
        api.load(previous);
        throw reason;
      }
      onLoad();
      dialog.current?.close();
    } catch (reason) {
      setError(String(reason));
    }
  }

  return (
    <div className="stage-code">
      <button type="button" className="control-button" onClick={open} disabled={locked}>
        <CodeXml size={16} />{t('stageCode')}
      </button>
      <dialog ref={dialog} aria-label={t('stageCode')}>
        <h2>{t('stageCode')}</h2>
        <p id="stage-hint">{t('stageHint')}</p>
        <textarea ref={input} aria-label={t('stageCode')} aria-describedby="stage-hint"
          placeholder="X120 Y80 Z90 B95 R2{E85 W200 E50}" spellCheck={false}
          onChange={() => { setCopied(false); setError(''); }} />
        {error && <p role="alert">{error}</p>}
        <div className="consent-dialog__actions">
          <button type="button" className="control-button" onClick={() => void clipboard('copy')}>
            <Copy size={15} />{copied ? '✓' : t('copy')}
          </button>
          <button type="button" className="control-button" onClick={() => void clipboard('paste')}>
            <ClipboardPaste size={15} />{t('paste')}
          </button>
          <button type="button" className="control-button" onClick={() => dialog.current?.close()}>{t('back')}</button>
          <button type="button" className="control-button control-button--primary" onClick={apply}>
            {t(replacing ? 'replaceBlocks' : 'loadBlocks')}
          </button>
        </div>
      </dialog>
    </div>
  );
}
