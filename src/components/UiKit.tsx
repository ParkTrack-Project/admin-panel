import { cloneElement, isValidElement, useId, ComponentProps, useState } from 'react';
import { clsx } from 'clsx';

export function Button(props: ComponentProps<'button'> & {variant?: 'primary'|'outline'|'ghost'|'danger'}) {
  const { className, variant='primary', type='button', ...rest } = props;
  return <button type={type} className={clsx('button', variant, className)} {...rest} />;
}
export function Input(props: ComponentProps<'input'>) {
  const { className, autoComplete = 'off', ...rest } = props;
  return <input className={clsx('input', className)} autoComplete={autoComplete} {...rest} />;
}
export function Select(props: ComponentProps<'select'>) {
  const { className, ...rest } = props;
  return <select className={clsx('select', className)} {...rest} />;
}
export function Textarea(props: ComponentProps<'textarea'>) {
  const { className, ...rest } = props;
  return <textarea className={clsx('input', className)} {...rest} />;
}
export function Field({ label, children, htmlFor, error }: {
  label: string;
  children: React.ReactNode;
  hint?: string;
  htmlFor?: string;
  error?: string;
}) {
  const errorId = useId();
  const control = isValidElement<{ id?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }>(children) ? children : undefined;
  const labelable = control && ([Input, Select, Textarea, 'input', 'textarea', 'select'].some(type => type === control.type));
  const controlId = htmlFor ?? (labelable ? control?.props.id ?? `${errorId}-input` : undefined);
  const input = control && (controlId && labelable || error)
    ? cloneElement(control, { ...(controlId && labelable ? { id: controlId } : {}),
      ...(error ? { 'aria-invalid': true, 'aria-describedby': [control.props['aria-describedby'], errorId].filter(Boolean).join(' ') } : {}) }) : children;
  return (
    <div className="col">
      {controlId ? <label className="small" htmlFor={controlId}>{label}</label> : <div className="small">{label}</div>}
      {input}
      {error && <span className="small admin-field-error" id={errorId} role="alert">{error}</span>}
    </div>
  );
}

export function StatusPill({ tone = 'neutral', children }: {
  tone?: 'neutral' | 'success' | 'warning' | 'error' | 'info';
  children: React.ReactNode;
}) {
  return <span className={`status-pill status-${tone}`}>{children}</span>;
}

export function DataState({ tone, children }: {
  tone: 'loading' | 'empty' | 'error';
  children: React.ReactNode;
}) {
  return (
    <div className={tone === 'error' ? 'notice error' : 'empty-state'} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function FilePicker({
  accept = 'image/*',
  onPick
}: {
  accept?: string;
  onPick: (file: File) => void;
}) {
  const [name, setName] = useState<string>('Файл не выбран');

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setName(f.name);
    // A file remains selected visually even when the user wants to select it again.
    e.currentTarget.value = '';
    onPick(f);
  }

  return (
    <div className="filepicker">
      <label className="button" style={{cursor:'pointer'}}>
        <input
          type="file"
          accept={accept}
          onChange={onChange}
          className="file-input-hidden"
        />
        Выбрать файл
      </label>
      <span className="small" aria-live="polite" title={name}>{name}</span>
    </div>
  );
}
