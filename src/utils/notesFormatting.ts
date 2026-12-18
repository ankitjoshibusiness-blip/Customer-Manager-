const BLOCK_TAGS = new Set([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'pre',
  'ul',
  'ol',
  'li',
]);

const ALLOWED_TAGS = new Set([
  'p',
  'div',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'pre',
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ins',
  's',
  'strike',
  'del',
  'code',
  'span',
  'sub',
  'sup',
  'mark',
  'ul',
  'ol',
  'li',
  'label',
  'input',
]);

const STRIP_WITH_CONTENT_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'noscript',
  'template',
  'textarea',
]);

const VOID_TAGS = new Set(['br', 'hr', 'input']);

const ALIGN_VALUES = new Set(['left', 'center', 'right', 'justify', 'start', 'end']);
const FONT_SIZE_KEYWORDS = new Set(['small', 'medium', 'large', 'x-large', 'xx-large']);
const FONT_SIZE_NUM_MAP: Record<string, string> = {
  '1': '12px',
  '2': '13px',
  '3': '14px',
  '4': '16px',
  '5': '18px',
  '6': '22px',
  '7': '26px',
};

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

export function isRichNotesHtml(value: string | undefined): boolean {
  if (!value) return false;
  return /<\/?(?:p|div|br|hr|h[1-6]|blockquote|pre|b|strong|i|em|u|ins|s|strike|del|code|span|sub|sup|mark|ul|ol|li|label|input|font|script|style)\b[^>]*>/i.test(
    value
  );
}

function isSafeColorValue(val: string): boolean {
  const v = val.trim();
  if (!v) return false;
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return true;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.test(v)) {
    return true;
  }
  if (/^[a-z]{2,20}$/i.test(v)) return true;
  return false;
}

function isSafeSizeValue(val: string, allowKeywords: boolean): boolean {
  const v = val.trim().toLowerCase();
  if (!v) return false;
  if (allowKeywords && FONT_SIZE_KEYWORDS.has(v)) return true;
  if (/^\d{1,4}(?:\.\d{1,2})?(?:px|rem|em|%)$/.test(v)) return true;
  return false;
}

function sanitizeInlineStyle(rawStyle: string, extraStyles: Record<string, string> = {}): string {
  const kept = new Map<string, string>();
  const lowerBlacklist = /url\s*\(|expression\s*\(|javascript:|vbscript:|data:/i;

  if (rawStyle) {
    const declarations = rawStyle.split(';');
    for (const decl of declarations) {
      const colonIdx = decl.indexOf(':');
      if (colonIdx === -1) continue;
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      const val = decl.slice(colonIdx + 1).trim();
      if (!val || lowerBlacklist.test(val)) continue;

      if (prop === 'text-align' && ALIGN_VALUES.has(val.toLowerCase())) {
        kept.set('text-align', val.toLowerCase());
      } else if (prop === 'color' && isSafeColorValue(val)) {
        kept.set('color', val);
      } else if (prop === 'background-color' && isSafeColorValue(val)) {
        kept.set('background-color', val);
      } else if (prop === 'font-size' && isSafeSizeValue(val, true)) {
        kept.set('font-size', val);
      } else if ((prop === 'margin-left' || prop === 'padding-left') && isSafeSizeValue(val, false)) {
        kept.set(prop, val);
      } else if (prop === 'text-decoration' && /^(?:none|underline|line-through)$/i.test(val)) {
        kept.set('text-decoration', val.toLowerCase());
      } else if (prop === 'font-weight' && /^(?:normal|bold|bolder|lighter|[1-9]00)$/i.test(val)) {
        kept.set('font-weight', val.toLowerCase());
      } else if (prop === 'font-style' && /^(?:normal|italic|oblique)$/i.test(val)) {
        kept.set('font-style', val.toLowerCase());
      }
    }
  }

  for (const [k, v] of Object.entries(extraStyles)) {
    if (v && !kept.has(k)) {
      kept.set(k, v);
    }
  }

  if (kept.size === 0) return '';
  return Array.from(kept.entries())
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');
}

function parseTagAttributes(attrChunk: string): Array<{ name: string; value: string; hasValue: boolean }> {
  const attrs: Array<{ name: string; value: string; hasValue: boolean }> = [];
  const attrRegex = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrChunk)) !== null) {
    const name = match[1].toLowerCase();
    const hasValue = match[2] !== undefined || match[3] !== undefined || match[4] !== undefined;
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs.push({ name, value, hasValue });
  }
  return attrs;
}

export function sanitizeNotesHtml(rawHtml: string | undefined): string {
  if (!rawHtml) return '';

  // Remove HTML comments first
  let input = rawHtml.replace(/<!--[\s\S]*?-->/g, '');

  // Strip dangerous tags along with their entire subtree
  for (const badTag of STRIP_WITH_CONTENT_TAGS) {
    const pairRegex = new RegExp(`<${badTag}\\b[^>]*>[\\s\\S]*?<\\/${badTag}\\s*>`, 'gi');
    input = input.replace(pairRegex, '');
    const selfRegex = new RegExp(`<${badTag}\\b[^>]*\\/?>`, 'gi');
    input = input.replace(selfRegex, '');
  }

  const out: string[] = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  // Track <font> tags mapped to <span> so closing </font> produces </span>
  const openTagStack: string[] = [];

  while ((match = tagRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      out.push(input.slice(lastIndex, match.index));
    }
    lastIndex = tagRegex.lastIndex;

    const fullTag = match[0];
    const isClosing = fullTag.startsWith('</');
    const rawName = match[1].toLowerCase();
    const attrString = match[2] || '';

    if (isClosing) {
      if (rawName === 'font') {
        const idx = openTagStack.lastIndexOf('font');
        if (idx !== -1) {
          openTagStack.splice(idx, 1);
          out.push('</span>');
        }
        continue;
      }
      if (ALLOWED_TAGS.has(rawName) && !VOID_TAGS.has(rawName)) {
        out.push(`</${rawName}>`);
      }
      continue;
    }

    // Handle <font color="..." size="..."> emitted by browser execCommand
    if (rawName === 'font') {
      const attrs = parseTagAttributes(attrString);
      const extraStyles: Record<string, string> = {};
      for (const a of attrs) {
        if (a.name === 'color' && isSafeColorValue(a.value)) {
          extraStyles.color = a.value.trim();
        } else if (a.name === 'size' && FONT_SIZE_NUM_MAP[a.value.trim()]) {
          extraStyles['font-size'] = FONT_SIZE_NUM_MAP[a.value.trim()];
        }
      }
      const styleStr = sanitizeInlineStyle('', extraStyles);
      const isSelfClosing = /\/\s*$/.test(attrString);
      if (!isSelfClosing) {
        openTagStack.push('font');
        out.push(styleStr ? `<span style="${escapeHtml(styleStr)}">` : '<span>');
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(rawName)) {
      // Unwrap disallowed tag cleanly (keep its inner content)
      continue;
    }

    const attrs = parseTagAttributes(attrString);

    // Special strict check for <input>: allow ONLY checkbox inputs
    if (rawName === 'input') {
      const typeAttr = attrs.find((a) => a.name === 'type');
      if (!typeAttr || typeAttr.value.trim().toLowerCase() !== 'checkbox') {
        continue;
      }
      const isChecked = attrs.some((a) => a.name === 'checked');
      out.push(isChecked ? '<input type="checkbox" checked>' : '<input type="checkbox">');
      continue;
    }

    let rawStyle = '';
    const extraStyles: Record<string, string> = {};
    let dataChecklist = false;

    for (const a of attrs) {
      if (a.name.startsWith('on')) continue;
      if (a.name === 'style') {
        rawStyle = a.value;
      } else if (a.name === 'align' && ALIGN_VALUES.has(a.value.trim().toLowerCase())) {
        extraStyles['text-align'] = a.value.trim().toLowerCase();
      } else if (
        (rawName === 'ul' || rawName === 'li') &&
        a.name === 'data-checklist' &&
        a.value.trim().toLowerCase() === 'true'
      ) {
        dataChecklist = true;
      }
    }

    const sanitizedStyle = sanitizeInlineStyle(rawStyle, extraStyles);
    const builtAttrs: string[] = [];
    if (dataChecklist) builtAttrs.push('data-checklist="true"');
    if (sanitizedStyle) builtAttrs.push(`style="${escapeHtml(sanitizedStyle)}"`);

    const attrSuffix = builtAttrs.length > 0 ? ` ${builtAttrs.join(' ')}` : '';
    out.push(`<${rawName}${attrSuffix}>`);
  }

  if (lastIndex < input.length) {
    out.push(input.slice(lastIndex));
  }

  return out.join('').trim();
}

export function plainTextNotesToHtml(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';

  const paragraphs = normalized.split(/\n{2,}/);
  return paragraphs
    .map((para) => {
      const escapedLines = para
        .split('\n')
        .map((line) => escapeHtml(line))
        .join('<br>');
      return `<p>${escapedLines || '<br>'}</p>`;
    })
    .join('');
}

export function normalizeNotesForEditor(rawNotes: string | undefined): string {
  const raw = (rawNotes || '').trim();
  if (!raw) return '';
  if (isRichNotesHtml(raw)) {
    const clean = sanitizeNotesHtml(raw);
    return isEmptyRichNotes(clean) ? '' : clean;
  }
  return plainTextNotesToHtml(raw);
}

export function htmlNotesToPlainText(rawNotes: string | undefined): string {
  const raw = (rawNotes || '').trim();
  if (!raw) return '';

  if (!isRichNotesHtml(raw)) {
    return raw.replace(/\r\n/g, '\n').trim();
  }

  const sanitized = sanitizeNotesHtml(raw);
  if (!sanitized) return '';

  // Walk tokens to emit readable lists, checklists, headings, and paragraph spacing
  const listStack: Array<{ type: 'ul' | 'ol' | 'checklist'; count: number }> = [];
  const out: string[] = [];
  const tokenRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>|([^<]+)/g;
  let match: RegExpExecArray | null;
  let skipLeadingSpace = false;

  const ensureNewline = () => {
    const joined = out.join('');
    if (joined.length > 0 && !joined.endsWith('\n')) {
      out.push('\n');
    }
  };

  while ((match = tokenRegex.exec(sanitized)) !== null) {
    if (match[3] !== undefined) {
      let textChunk = decodeHtmlEntities(match[3]);
      if (skipLeadingSpace) {
        textChunk = textChunk.replace(/^[ \t]+/, '');
        if (textChunk.length > 0) skipLeadingSpace = false;
      }
      out.push(textChunk);
      continue;
    }

    const full = match[0];
    const isClosing = full.startsWith('</');
    const tag = match[1].toLowerCase();
    const attrStr = match[2] || '';

    if (tag === 'br') {
      skipLeadingSpace = false;
      out.push('\n');
      continue;
    }
    if (tag === 'hr') {
      skipLeadingSpace = false;
      ensureNewline();
      out.push('---');
      out.push('\n');
      continue;
    }

    if (!isClosing) {
      if (tag === 'ul') {
        skipLeadingSpace = false;
        const isChecklist = /data-checklist\s*=\s*"true"/i.test(attrStr);
        ensureNewline();
        listStack.push({ type: isChecklist ? 'checklist' : 'ul', count: 0 });
      } else if (tag === 'ol') {
        skipLeadingSpace = false;
        ensureNewline();
        listStack.push({ type: 'ol', count: 0 });
      } else if (tag === 'li') {
        skipLeadingSpace = false;
        ensureNewline();
        const top = listStack[listStack.length - 1];
        const indent = listStack.length > 1 ? '  '.repeat(listStack.length - 1) : '';
        if (!top || top.type === 'ul') {
          out.push(`${indent}• `);
        } else if (top.type === 'ol') {
          top.count += 1;
          out.push(`${indent}${top.count}. `);
        } else {
          // checklist item — checkbox token right inside <li> will emit [x] / [ ]
          out.push(indent);
        }
      } else if (tag === 'input') {
        const isChecked = /\bchecked\b/i.test(attrStr);
        out.push(isChecked ? '[x] ' : '[ ] ');
        skipLeadingSpace = true;
      } else if (BLOCK_TAGS.has(tag)) {
        skipLeadingSpace = false;
        const joined = out.join('');
        if (joined.length > 0 && !joined.endsWith('\n\n')) {
          ensureNewline();
        }
      }
    } else {
      if (tag === 'ul' || tag === 'ol') {
        skipLeadingSpace = false;
        listStack.pop();
        ensureNewline();
        if (listStack.length === 0) {
          out.push('\n');
        }
      } else if (tag === 'li') {
        skipLeadingSpace = false;
        ensureNewline();
      } else if (BLOCK_TAGS.has(tag)) {
        skipLeadingSpace = false;
        ensureNewline();
        if (tag === 'p' || tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'blockquote') {
          out.push('\n');
        }
      }
    }
  }

  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isEmptyRichNotes(rawNotes: string | undefined): boolean {
  if (!rawNotes) return true;
  if (/<hr\b/i.test(rawNotes) || /<input\b[^>]*type\s*=\s*"checkbox"/i.test(rawNotes)) {
    return false;
  }
  const plain = htmlNotesToPlainText(rawNotes);
  return plain.replace(/\u200B/g, '').trim().length === 0;
}

export function sanitizeNotesForStorage(rawNotes: string | undefined): string {
  const raw = (rawNotes || '').trim();
  if (!raw) return '';
  if (!isRichNotesHtml(raw)) {
    return raw;
  }
  const clean = sanitizeNotesHtml(raw);
  if (isEmptyRichNotes(clean)) return '';
  return clean;
}

export function getNotesStats(rawNotes: string | undefined): { words: number; chars: number } {
  const plain = htmlNotesToPlainText(rawNotes).replace(/\u200B/g, '').trim();
  if (!plain) return { words: 0, chars: 0 };
  const words = plain.split(/\s+/).filter(Boolean).length;
  return { words, chars: plain.length };
}
