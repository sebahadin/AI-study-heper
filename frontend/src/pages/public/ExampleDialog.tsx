import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';

export function ExampleDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ref.current?.showModal();
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, []);
  return <dialog className="public-dialog" ref={ref} aria-labelledby={id} onClose={onClose} onCancel={event => { event.preventDefault(); ref.current?.close(); }}>
    <header><h2 id={id}>{title}</h2><button type="button" className="icon-button" aria-label="Close dialog" onClick={() => ref.current?.close()}><Icon name="close" /></button></header>{children}
  </dialog>;
}
