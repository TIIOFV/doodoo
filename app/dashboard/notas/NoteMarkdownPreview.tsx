'use client';

import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

interface NoteMarkdownPreviewProps {
  content: string;
  onToggleChecklistLine?: (lineIndex: number) => void;
}

const createInlinePattern = () =>
  /(\*\*[^*\n]+?\*\*|~~[^~\n]+?~~|==[^=\n]+?==|`[^`\n]+?`|\*[^*\n]+?\*|https?:\/\/[^\s<>"']+)/g;

export function plainNoteExcerpt(content: string): string {
  return content
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*\[( |x|X)?\]\s+/gm, '☐ ')
    .replace(/(\*\*|~~|==|`)/g, '')
    .replace(/\*([^*\n]+?)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderInline(text: string, keyPrefix: string, depth = 0): ReactNode[] {
  if (depth > 3) return [text];
  const pattern = createInlinePattern();
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      parts.push(
        <strong key={key} className="notes-md-bold">
          {renderInline(token.slice(2, -2), `${key}-b`, depth + 1)}
        </strong>
      );
    } else if (token.startsWith('~~') && token.endsWith('~~') && token.length > 4) {
      parts.push(
        <del key={key} className="notes-md-strike">
          {renderInline(token.slice(2, -2), `${key}-s`, depth + 1)}
        </del>
      );
    } else if (token.startsWith('==') && token.endsWith('==') && token.length > 4) {
      parts.push(
        <mark key={key} className="notes-md-mark">
          {renderInline(token.slice(2, -2), `${key}-m`, depth + 1)}
        </mark>
      );
    } else if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      parts.push(
        <code key={key} className="notes-md-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      parts.push(
        <em key={key} className="notes-md-italic">
          {renderInline(token.slice(1, -1), `${key}-i`, depth + 1)}
        </em>
      );
    } else if (token.startsWith('http://') || token.startsWith('https://')) {
      const cleaned = token.replace(/[.,;:!?)]+$/, '');
      const trailing = token.slice(cleaned.length);
      parts.push(
        <a
          key={key}
          href={cleaned}
          target="_blank"
          rel="noopener noreferrer"
          className="notes-md-link"
        >
          {cleaned}
        </a>
      );
      if (trailing) parts.push(trailing);
    } else {
      parts.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

export default function NoteMarkdownPreview({
  content,
  onToggleChecklistLine,
}: NoteMarkdownPreviewProps) {
  if (!content.trim()) {
    return (
      <div className="notes-preview-empty">
        <p>Prévia editorial do Doo Doo</p>
        <span>
          Use a barra acima ou atalhos (<strong>Ctrl+B</strong> negrito, <em>Ctrl+I</em> itálico, <strong>Shift+Enter</strong> para continuar tópicos).
        </span>
      </div>
    );
  }

  const lines = content.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|_{3,}|─{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="notes-md-hr" />);
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const body = renderInline(headingMatch[2], `h-${i}`);
      if (level === 1) {
        blocks.push(
          <h2 key={`h1-${i}`} className="notes-md-h1">
            {body}
          </h2>
        );
      } else if (level === 2) {
        blocks.push(
          <h3 key={`h2-${i}`} className="notes-md-h2">
            {body}
          </h3>
        );
      } else {
        blocks.push(
          <h4 key={`h3-${i}`} className="notes-md-h3">
            {body}
          </h4>
        );
      }
      i += 1;
      continue;
    }

    // Blockquote (group consecutive > lines)
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: { idx: number; text: string }[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push({ idx: i, text: lines[i].replace(/^\s*>\s?/, '') });
        i += 1;
      }
      blocks.push(
        <blockquote key={`q-${quoteLines[0].idx}`} className="notes-md-quote">
          {quoteLines.map((q) => (
            <p key={`ql-${q.idx}`}>{q.text ? renderInline(q.text, `q-${q.idx}`) : '\u00A0'}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Checklist items (group consecutive [ ] / [x] lines)
    if (/^\s*\[( |x|X)?\]\s+/.test(line)) {
      const items: { idx: number; checked: boolean; text: string }[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*\[( |x|X)?\]\s+(.*)$/);
        if (!m) break;
        items.push({ idx: i, checked: (m[1] || '').toLowerCase() === 'x', text: m[2] });
        i += 1;
      }
      blocks.push(
        <ul key={`cl-${items[0].idx}`} className="notes-md-checklist">
          {items.map((item) => (
            <li key={`cli-${item.idx}`} data-checked={item.checked || undefined}>
              <button
                type="button"
                role="checkbox"
                aria-checked={item.checked}
                onClick={() => onToggleChecklistLine?.(item.idx)}
                className="notes-md-checkbox"
                aria-label={item.checked ? `Desmarcar ${item.text}` : `Marcar ${item.text}`}
              >
                {item.checked && <Check size={12} strokeWidth={3} />}
              </button>
              <span className="notes-md-check-text">{renderInline(item.text, `cl-${item.idx}`)}</span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Bullet list (group consecutive • / - / * lines)
    if (/^\s*(•|-|\*)\s+/.test(line)) {
      const items: { idx: number; text: string }[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*(•|-|\*)\s+(.*)$/);
        if (!m) break;
        items.push({ idx: i, text: m[2] });
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${items[0].idx}`} className="notes-md-list">
          {items.map((item) => (
            <li key={`uli-${item.idx}`}>{renderInline(item.text, `ul-${item.idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list (group consecutive 1. 2. lines)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: { idx: number; text: string }[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*\d+\.\s+(.*)$/);
        if (!m) break;
        items.push({ idx: i, text: m[1] });
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${items[0].idx}`} className="notes-md-olist">
          {items.map((item) => (
            <li key={`oli-${item.idx}`}>{renderInline(item.text, `ol-${item.idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph (group consecutive plain lines)
    const paraLines: { idx: number; text: string }[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(-{3,}|_{3,}|─{3,})$/.test(lines[i].trim()) &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*\[( |x|X)?\]\s+/.test(lines[i]) &&
      !/^\s*(•|-|\*)\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push({ idx: i, text: lines[i] });
      i += 1;
    }
    blocks.push(
      <p key={`p-${paraLines[0].idx}`} className="notes-md-p">
        {paraLines.map((pl, pIdx) => (
          <span key={`pl-${pl.idx}`}>
            {pIdx > 0 && <br />}
            {renderInline(pl.text, `p-${pl.idx}`)}
          </span>
        ))}
      </p>
    );
  }

  return <article className="notes-md-preview">{blocks}</article>;
}
