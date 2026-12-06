import { useRef, useState } from 'react';
import { Button, Field, Textarea } from './UiKit';
import { UiIcon } from './UiIcon';

export default function CalibrationEditor({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string>();
  function open() { setDraft(value); setError(undefined); dialog.current?.showModal(); }
  function accept() {
    try { if (draft.trim()) JSON.parse(draft); }
    catch { setError('Проверьте синтаксис JSON.'); return; }
    onChange(draft); dialog.current?.close();
  }
  return <div className="page-stack">
    <Field label="Калибровка (Calib, JSON)"><Textarea name="calib" spellCheck={false} value={value} onChange={event => onChange(event.target.value)} rows={6} className="calibration-json" placeholder='{"image_width": 1920, ...}' /></Field>
    <Button type="button" variant="outline" onClick={open}><UiIcon name="arrow-up-right" /> Развернуть редактор JSON</Button>
    <dialog ref={dialog} className="calibration-dialog" aria-label="Редактор калибровки">
      <div className="row labeler-zone-heading"><h2>Калибровка камеры (JSON)</h2><Button type="button" variant="ghost" title="Закрыть без применения" aria-label="Закрыть без применения" onClick={() => dialog.current?.close()}><UiIcon name="x" /></Button></div>
      <Textarea aria-label="JSON калибровки" className="calibration-json" value={draft} onChange={event => { setDraft(event.target.value); setError(undefined); }} spellCheck={false} />
      {error && <p className="notice error" role="alert">{error}</p>}
      <div className="row"><Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>Отмена</Button><Button type="button" onClick={accept}>Применить</Button></div>
    </dialog>
  </div>;
}
