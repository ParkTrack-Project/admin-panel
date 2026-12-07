import { useId, useLayoutEffect, useState } from 'react';
import { Button, Field, Textarea } from './UiKit';
import { UiIcon } from './UiIcon';
import { useModalDialog } from './useModalDialog';

export default function CalibrationEditor({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [opened, setOpened] = useState(false);
  const dialog = useModalDialog(opened, 'textarea');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string>();
  const errorId = useId();
  useLayoutEffect(() => {
    if (error && opened) dialog.current?.querySelector('textarea')?.focus();
  }, [dialog, error, opened]);
  function open() { setDraft(value); setError(undefined); setOpened(true); }
  function close() { setOpened(false); }
  function accept() {
    try { if (draft.trim()) JSON.parse(draft); }
    catch { setError('Проверьте синтаксис JSON.'); return; }
    onChange(draft); close();
  }
  return <div className="page-stack">
    <Field label="Калибровка (Calib, JSON)"><Textarea name="calib" spellCheck={false} value={value} onChange={event => onChange(event.target.value)} rows={6} className="calibration-json" placeholder='{"image_width": 1920, ...}' /></Field>
    <Button type="button" variant="outline" onClick={open}><UiIcon name="arrow-up-right" /> Развернуть редактор JSON</Button>
    <dialog ref={dialog} className="calibration-dialog" aria-label="Редактор калибровки"
      onCancel={event => { event.preventDefault(); close(); }}>
      <div className="row labeler-zone-heading"><h2>Калибровка камеры (JSON)</h2><Button type="button" variant="ghost" title="Закрыть без применения" aria-label="Закрыть без применения" onClick={close}><UiIcon name="x" /></Button></div>
      <Textarea aria-label="JSON калибровки" className="calibration-json" value={draft} aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined} onChange={event => { setDraft(event.target.value); setError(undefined); }} spellCheck={false} />
      {error && <p className="notice error" id={errorId} role="alert">{error}</p>}
      <div className="row"><Button type="button" variant="ghost" onClick={close}>Отмена</Button><Button type="button" onClick={accept}>Применить</Button></div>
    </dialog>
  </div>;
}
