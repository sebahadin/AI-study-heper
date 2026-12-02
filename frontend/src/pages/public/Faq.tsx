import { questions } from './site';

export function Faq({ compact = false }: { compact?: boolean }) {
  return <div className="public-faq">{(compact ? questions.slice(0, 4) : questions).map(item => <details key={item.question}>
    <summary>{item.question}<span aria-hidden="true">+</span></summary><p>{item.answer}</p>
  </details>)}</div>;
}
