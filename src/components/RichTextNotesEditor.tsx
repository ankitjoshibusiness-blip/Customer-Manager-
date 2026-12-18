import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  CalendarClock,
  CheckSquare,
  ChevronDown,
  Code,
  Highlighter,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListOrdered,
  Minus,
  Palette,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Subscript,
  Superscript,
  Type,
  Underline,
  Undo2,
} from 'lucide-react';
import { BACK_PRIORITY, useBackHandler } from '../utils/backNavigation';
import {
  escapeHtml,
  getNotesStats,
  isEmptyRichNotes,
  normalizeNotesForEditor,
  plainTextNotesToHtml,
  sanitizeNotesForStorage,
  sanitizeNotesHtml,
} from '../utils/notesFormatting';

interface RichTextNotesEditorProps {
  value: string;
  onChange: (nextHtmlOrText: string) => void;
  placeholder?: string;
  editorTestId?: string;
  formatToggleTestId?: string;
  formatPanelTestId?: string;
  defaultMenuOpen?: boolean;
  rightStatusContent?: React.ReactNode;
  beforeEditorSlot?: React.ReactNode;
}

interface ActiveFormatsState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  subscript: boolean;
  superscript: boolean;
  unorderedList: boolean;
  orderedList: boolean;
  align: 'left' | 'center' | 'right' | 'justify';
  blockTag: 'p' | 'h1' | 'h2' | 'h3' | 'blockquote';
  inCode: boolean;
}

const DEFAULT_FORMATS: ActiveFormatsState = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  subscript: false,
  superscript: false,
  unorderedList: false,
  orderedList: false,
  align: 'left',
  blockTag: 'p',
  inCode: false,
};

const TEXT_COLORS = [
  { label: 'Default Slate', value: '#0F172A' },
  { label: 'Teal Accent', value: '#0F766E' },
  { label: 'Royal Blue', value: '#1D4ED8' },
  { label: 'Crimson Red', value: '#B91C1C' },
  { label: 'Warm Amber', value: '#B45309' },
  { label: 'Muted Gray', value: '#475569' },
];

const HIGHLIGHT_COLORS = [
  { label: 'Clear Highlight', value: 'transparent' },
  { label: 'Soft Yellow', value: '#FEF08A' },
  { label: 'Mint Highlight', value: '#CCFBF1' },
  { label: 'Soft Rose', value: '#FFE4E6' },
  { label: 'Sky Blue', value: '#DBEAFE' },
];

const FONT_SIZE_OPTIONS = [
  { label: 'Small (12px)', value: '12px' },
  { label: 'Normal (14px)', value: '14px' },
  { label: 'Large (17px)', value: '17px' },
  { label: 'Extra Large (21px)', value: '21px' },
];

export const RichTextNotesEditor: React.FC<RichTextNotesEditorProps> = ({
  value,
  onChange,
  placeholder = 'Write all notes for this customer here...',
  editorTestId = 'customer-notes-editor',
  formatToggleTestId = 'notes-format-dropdown-toggle',
  formatPanelTestId = 'notes-format-dropdown-panel',
  defaultMenuOpen = false,
  rightStatusContent,
  beforeEditorSlot,
}) => {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const dropdownContainerRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const lastEmittedValueRef = useRef<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(defaultMenuOpen);
  const [formats, setFormats] = useState<ActiveFormatsState>(DEFAULT_FORMATS);
  const [selectedFontSize, setSelectedFontSize] = useState('14px');
  const [isEmpty, setIsEmpty] = useState(() => isEmptyRichNotes(value));
  const [isFocused, setIsFocused] = useState(false);

  const stats = useMemo(() => getNotesStats(value), [value]);

  const saveSelectionRange = useCallback(() => {
    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  }, []);

  const restoreSelectionRange = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const sel = window.getSelection();
    const alreadyFocusedInEditor =
      document.activeElement === editor &&
      sel !== null &&
      sel.rangeCount > 0 &&
      editor.contains(sel.anchorNode);

    if (alreadyFocusedInEditor) {
      return;
    }

    editor.focus();
    if (!sel) return;
    if (savedRangeRef.current && editor.contains(savedRangeRef.current.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    } else if (sel.rangeCount === 0 || !editor.contains(sel.anchorNode)) {
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }, []);

  const detectActiveFormats = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !editor.contains(sel.anchorNode)) {
      return;
    }

    let node: Node | null = sel.anchorNode;
    let blockTag: ActiveFormatsState['blockTag'] = 'p';
    let align: ActiveFormatsState['align'] = 'left';
    let inCode = false;

    while (node && node !== editor) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const tag = el.tagName.toLowerCase();
        if (tag === 'code') inCode = true;
        if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'blockquote') {
          blockTag = tag;
        }
        const computedAlign = el.style?.textAlign;
        if (
          computedAlign === 'center' ||
          computedAlign === 'right' ||
          computedAlign === 'justify' ||
          computedAlign === 'left'
        ) {
          align = computedAlign;
        }
      }
      node = node.parentNode;
    }

    const q = (cmd: string) => {
      try {
        return document.queryCommandState(cmd);
      } catch {
        return false;
      }
    };

    if (q('justifyCenter')) align = 'center';
    else if (q('justifyRight')) align = 'right';
    else if (q('justifyFull')) align = 'justify';

    setFormats({
      bold: q('bold'),
      italic: q('italic'),
      underline: q('underline'),
      strike: q('strikeThrough'),
      subscript: q('subscript'),
      superscript: q('superscript'),
      unorderedList: q('insertUnorderedList'),
      orderedList: q('insertOrderedList'),
      align,
      blockTag,
      inCode,
    });
  }, []);

  const emitEditorChange = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;

    // Sync live DOM checkbox states to HTML `checked` attribute before reading innerHTML
    const checkboxes = editor.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach((box) => {
      const input = box as HTMLInputElement;
      if (input.checked) {
        input.setAttribute('checked', '');
      } else {
        input.removeAttribute('checked');
      }
    });

    const sanitized = sanitizeNotesForStorage(editor.innerHTML);
    lastEmittedValueRef.current = sanitized;
    setIsEmpty(isEmptyRichNotes(sanitized));
    onChange(sanitized);
    detectActiveFormats();
    saveSelectionRange();
  }, [detectActiveFormats, onChange, saveSelectionRange]);

  // Synchronize external value updates (customer switch, rejection note append, initial mount)
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    const normalizedIncoming = sanitizeNotesForStorage(normalizeNotesForEditor(value));
    if (
      lastEmittedValueRef.current !== null &&
      (value === lastEmittedValueRef.current || normalizedIncoming === lastEmittedValueRef.current)
    ) {
      lastEmittedValueRef.current = null;
      return;
    }

    const editorHtml = normalizeNotesForEditor(value);
    if (editor.innerHTML !== editorHtml) {
      editor.innerHTML = editorHtml;
    }
    setIsEmpty(isEmptyRichNotes(editorHtml));
  }, [value]);

  useEffect(() => {
    const handleSelectionChange = () => {
      saveSelectionRange();
      detectActiveFormats();
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
    };
  }, [detectActiveFormats, saveSelectionRange]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDownOutside = (e: PointerEvent) => {
      const container = dropdownContainerRef.current;
      if (container && !container.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDownOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  useBackHandler(
    BACK_PRIORITY.DROPDOWN,
    () => {
      setMenuOpen(false);
      return true;
    },
    menuOpen
  );

  const runExecCommand = useCallback(
    (command: string, commandValue?: string) => {
      restoreSelectionRange();
      try {
        document.execCommand('defaultParagraphSeparator', false, 'p');
      } catch {
        // ignore unsupported browsers
      }
      try {
        document.execCommand('styleWithCSS', false, 'false');
      } catch {
        // ignore
      }
      document.execCommand(command, false, commandValue);
      emitEditorChange();
    },
    [emitEditorChange, restoreSelectionRange]
  );

  const handleAlignment = useCallback(
    (alignment: 'left' | 'center' | 'right' | 'justify') => {
      restoreSelectionRange();
      const cmdMap = {
        left: 'justifyLeft',
        center: 'justifyCenter',
        right: 'justifyRight',
        justify: 'justifyFull',
      } as const;
      document.execCommand(cmdMap[alignment], false);

      // Ensure explicit text-align persists cleanly inside sanitized HTML even if root text node was aligned
      const editor = editorRef.current;
      const sel = window.getSelection();
      if (editor && sel && sel.rangeCount > 0) {
        let block = sel.anchorNode as Node | null;
        while (block && block !== editor) {
          if (
            block.nodeType === Node.ELEMENT_NODE &&
            /^(P|DIV|H1|H2|H3|H4|BLOCKQUOTE|LI)$/i.test((block as HTMLElement).tagName)
          ) {
            (block as HTMLElement).style.textAlign = alignment;
            break;
          }
          block = block.parentNode;
        }
      }
      emitEditorChange();
    },
    [emitEditorChange, restoreSelectionRange]
  );

  const handleBlockChange = useCallback(
    (nextBlock: ActiveFormatsState['blockTag']) => {
      restoreSelectionRange();
      try {
        document.execCommand('formatBlock', false, `<${nextBlock}>`);
      } catch {
        document.execCommand('formatBlock', false, nextBlock);
      }
      emitEditorChange();
    },
    [emitEditorChange, restoreSelectionRange]
  );

  const handleFontSizeChange = useCallback(
    (sizePx: string) => {
      setSelectedFontSize(sizePx);
      restoreSelectionRange();
      const editor = editorRef.current;
      const sel = window.getSelection();
      if (!editor || !sel || sel.rangeCount === 0) return;

      const range = sel.getRangeAt(0);
      if (range.collapsed) {
        // Apply to current block or insert styled span at caret
        const span = document.createElement('span');
        span.style.fontSize = sizePx;
        span.appendChild(document.createTextNode('\u200B'));
        range.insertNode(span);
        const nextRange = document.createRange();
        nextRange.setStart(span.firstChild!, 1);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
      } else {
        const span = document.createElement('span');
        span.style.fontSize = sizePx;
        try {
          range.surroundContents(span);
        } catch {
          const fragment = range.extractContents();
          span.appendChild(fragment);
          range.insertNode(span);
        }
        const nextRange = document.createRange();
        nextRange.selectNodeContents(span);
        sel.removeAllRanges();
        sel.addRange(nextRange);
      }
      emitEditorChange();
    },
    [emitEditorChange, restoreSelectionRange]
  );

  const handleInlineCode = useCallback(() => {
    restoreSelectionRange();
    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);

    // Unwrap if already inside <code>
    let parent: Node | null = range.commonAncestorContainer;
    while (parent && parent !== editor) {
      if (parent.nodeType === Node.ELEMENT_NODE && (parent as HTMLElement).tagName === 'CODE') {
        const codeEl = parent as HTMLElement;
        const textNode = document.createTextNode(codeEl.textContent || '');
        codeEl.parentNode?.replaceChild(textNode, codeEl);
        const nextRange = document.createRange();
        nextRange.selectNodeContents(textNode);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        emitEditorChange();
        return;
      }
      parent = parent.parentNode;
    }

    const code = document.createElement('code');
    if (range.collapsed) {
      code.textContent = 'code';
      range.insertNode(code);
      const nextRange = document.createRange();
      nextRange.selectNodeContents(code);
      sel.removeAllRanges();
      sel.addRange(nextRange);
    } else {
      const fragment = range.extractContents();
      code.appendChild(fragment);
      range.insertNode(code);
      const nextRange = document.createRange();
      nextRange.selectNodeContents(code);
      sel.removeAllRanges();
      sel.addRange(nextRange);
    }
    emitEditorChange();
  }, [emitEditorChange, restoreSelectionRange]);

  const handleInsertChecklist = useCallback(() => {
    restoreSelectionRange();
    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0) return;

    // Check if caret is already inside a checklist <ul>
    let node: Node | null = sel.anchorNode;
    let existingChecklist: HTMLUListElement | null = null;
    while (node && node !== editor) {
      if (
        node.nodeType === Node.ELEMENT_NODE &&
        (node as HTMLElement).tagName === 'UL' &&
        (node as HTMLElement).getAttribute('data-checklist') === 'true'
      ) {
        existingChecklist = node as HTMLUListElement;
        break;
      }
      node = node.parentNode;
    }

    const li = document.createElement('li');
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const textSpan = document.createElement('span');
    textSpan.textContent = 'Checklist item';
    label.appendChild(checkbox);
    label.appendChild(document.createTextNode(' '));
    label.appendChild(textSpan);
    li.appendChild(label);

    if (existingChecklist) {
      existingChecklist.appendChild(li);
    } else {
      const ul = document.createElement('ul');
      ul.setAttribute('data-checklist', 'true');
      ul.appendChild(li);
      const range = sel.getRangeAt(0);
      range.deleteContents();

      // Insert checklist as a top-level block under editor instead of nesting inside inline tags (<b>, <i>, etc.)
      let blockParent: Node | null = range.startContainer;
      while (blockParent && blockParent.parentNode !== editor) {
        blockParent = blockParent.parentNode;
      }
      if (blockParent && blockParent.parentNode === editor) {
        editor.insertBefore(ul, blockParent.nextSibling);
      } else {
        editor.appendChild(ul);
      }
    }

    const selectSpanRange = document.createRange();
    selectSpanRange.selectNodeContents(textSpan);
    sel.removeAllRanges();
    sel.addRange(selectSpanRange);
    emitEditorChange();
  }, [emitEditorChange, restoreSelectionRange]);

  const handleTextColor = useCallback(
    (color: string) => {
      restoreSelectionRange();
      try {
        document.execCommand('styleWithCSS', false, 'true');
      } catch {
        // ignore
      }
      document.execCommand('foreColor', false, color);
      emitEditorChange();
    },
    [emitEditorChange, restoreSelectionRange]
  );

  const handleHighlightColor = useCallback(
    (color: string) => {
      restoreSelectionRange();
      try {
        document.execCommand('styleWithCSS', false, 'true');
      } catch {
        // ignore
      }
      if (!document.execCommand('hiliteColor', false, color)) {
        document.execCommand('backColor', false, color);
      }
      emitEditorChange();
    },
    [emitEditorChange, restoreSelectionRange]
  );

  const handleInsertDivider = useCallback(() => {
    restoreSelectionRange();
    document.execCommand('insertHorizontalRule', false);
    emitEditorChange();
  }, [emitEditorChange, restoreSelectionRange]);

  const handleInsertTimestamp = useCallback(() => {
    restoreSelectionRange();
    const stamp = new Date().toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    const html = `<strong>[${escapeHtml(stamp)}]</strong>&nbsp;`;
    document.execCommand('insertHTML', false, html);
    emitEditorChange();
  }, [emitEditorChange, restoreSelectionRange]);

  const handleClearFormatting = useCallback(() => {
    restoreSelectionRange();
    document.execCommand('removeFormat', false);
    emitEditorChange();
  }, [emitEditorChange, restoreSelectionRange]);

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      e.preventDefault();
      const htmlData = e.clipboardData.getData('text/html');
      const textData = e.clipboardData.getData('text/plain');
      const cleanHtml = htmlData ? sanitizeNotesHtml(htmlData) : plainTextNotesToHtml(textData);
      if (cleanHtml) {
        document.execCommand('insertHTML', false, cleanHtml);
      } else if (textData) {
        document.execCommand('insertText', false, textData);
      }
      emitEditorChange();
    },
    [emitEditorChange]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        runExecCommand(e.shiftKey ? 'outdent' : 'indent');
        return;
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        const editor = editorRef.current;
        const sel = window.getSelection();
        if (!editor || !sel || sel.rangeCount === 0) return;

        let node: Node | null = sel.anchorNode;
        let currentLi: HTMLLIElement | null = null;
        let checklistUl: HTMLUListElement | null = null;
        while (node && node !== editor) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            const el = node as HTMLElement;
            if (!currentLi && el.tagName === 'LI') currentLi = el as HTMLLIElement;
            if (el.tagName === 'UL' && el.getAttribute('data-checklist') === 'true') {
              checklistUl = el as HTMLUListElement;
              break;
            }
          }
          node = node.parentNode;
        }

        if (checklistUl && currentLi) {
          e.preventDefault();
          const currentText = (currentLi.textContent || '').replace(/\u200B/g, '').trim();
          if (!currentText) {
            // Exit checklist onto a clean paragraph
            const nextPara = document.createElement('p');
            nextPara.appendChild(document.createElement('br'));
            checklistUl.parentNode?.insertBefore(nextPara, checklistUl.nextSibling);
            currentLi.remove();
            if (checklistUl.children.length === 0) checklistUl.remove();
            const r = document.createRange();
            r.setStart(nextPara, 0);
            r.collapse(true);
            sel.removeAllRanges();
            sel.addRange(r);
          } else {
            const nextLi = document.createElement('li');
            const label = document.createElement('label');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            const span = document.createElement('span');
            span.appendChild(document.createTextNode('\u200B'));
            label.appendChild(checkbox);
            label.appendChild(document.createTextNode(' '));
            label.appendChild(span);
            nextLi.appendChild(label);
            checklistUl.insertBefore(nextLi, currentLi.nextSibling);
            const r = document.createRange();
            r.setStart(span.firstChild!, 1);
            r.collapse(true);
            sel.removeAllRanges();
            sel.addRange(r);
          }
          emitEditorChange();
        }
      }
    },
    [emitEditorChange, runExecCommand]
  );

  const handleEditorClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (target && target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'checkbox') {
        window.setTimeout(() => {
          emitEditorChange();
        }, 0);
      }
    },
    [emitEditorChange]
  );

  const toolBtnClass = (active = false) =>
    `inline-flex items-center justify-center min-w-[34px] sm:min-w-[36px] h-8 sm:h-9 px-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer select-none ${
      active
        ? 'bg-[#ECFDF5] border-[#99F6E4] text-[#0F766E]'
        : 'bg-white border-[#E4E7EC] text-[#344054] hover:bg-[#F7F8FA] hover:text-[#0F172A]'
    }`;

  return (
    <div className="space-y-3 sm:space-y-4 relative">
      {/* Attached Collapsible Formatting Menu Bar — anchored directly below Customer Profile menu; dropdown opens over Notes box */}
      <div
        ref={dropdownContainerRef}
        className="relative z-30 border-b border-[#E4E7EC] bg-[#F8FAFC] -mx-4 -mt-4 sm:-mx-5 sm:-mt-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-5 py-2.5">
          <button
            type="button"
            data-testid={formatToggleTestId}
            aria-expanded={menuOpen}
            aria-controls={formatPanelTestId}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMenuOpen((prev) => !prev)}
            className={`inline-flex items-center gap-2 min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg border text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              menuOpen
                ? 'bg-[#ECFDF5] border-[#99F6E4] text-[#0F766E]'
                : 'bg-white border-[#E4E7EC] text-[#0F172A] hover:bg-[#F1F5F9]'
            }`}
          >
            <Type className="w-4 h-4 text-[#0F766E] shrink-0" />
            <span>Text Formatting</span>
            {!menuOpen && (
              <span className="hidden sm:inline text-[11px] font-medium text-[#667085]">
                (Bold, Italic, Align, Lists)
              </span>
            )}
            <ChevronDown
              className={`w-4 h-4 text-[#667085] transition-transform duration-200 ${
                menuOpen ? 'rotate-180 text-[#0F766E]' : ''
              }`}
            />
          </button>

          <div className="flex items-center gap-2.5 ml-auto text-xs text-[#667085]">
            <span className="font-medium tabular-nums">
              {stats.words} {stats.words === 1 ? 'word' : 'words'} · {stats.chars} chars
            </span>
            {rightStatusContent}
          </div>
        </div>

        {menuOpen && (
          <div
            id={formatPanelTestId}
            data-testid={formatPanelTestId}
            className="animate-menu-pop absolute top-full left-0 right-0 z-30 border-b border-[#D0D5DD] bg-white px-3 sm:px-5 py-2.5 sm:py-3 space-y-2 shadow-lg max-h-[340px] overflow-y-auto"
          >
            {/* Row 1: Block style, Font Size, History & Clear Formatting */}
            <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
              <label className="sr-only" htmlFor="notes-block-style-select">
                Paragraph or Heading Style
              </label>
              <select
                id="notes-block-style-select"
                data-testid="notes-format-block-select"
                value={formats.blockTag}
                onChange={(e) =>
                  handleBlockChange(e.target.value as ActiveFormatsState['blockTag'])
                }
                aria-label="Text block style"
                className="h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg border border-[#D0D5DD] bg-white text-xs font-semibold text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
              >
                <option value="p">Normal Text</option>
                <option value="h1">Heading 1</option>
                <option value="h2">Heading 2</option>
                <option value="h3">Heading 3</option>
                <option value="blockquote">Quote Block</option>
              </select>

              <label className="sr-only" htmlFor="notes-font-size-select">
                Font Size
              </label>
              <select
                id="notes-font-size-select"
                data-testid="notes-format-size-select"
                value={selectedFontSize}
                onChange={(e) => handleFontSizeChange(e.target.value)}
                aria-label="Font size"
                className="h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg border border-[#D0D5DD] bg-white text-xs font-semibold text-[#0F172A] focus:outline-none focus:border-[#0F766E]"
              >
                {FONT_SIZE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <div className="h-5 w-px bg-[#E4E7EC] mx-0.5 hidden sm:block" />

              <button
                type="button"
                title="Undo"
                aria-label="Undo"
                data-testid="notes-btn-undo"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => runExecCommand('undo')}
                className={toolBtnClass(false)}
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="Redo"
                aria-label="Redo"
                data-testid="notes-btn-redo"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => runExecCommand('redo')}
                className={toolBtnClass(false)}
              >
                <Redo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="Clear formatting"
                aria-label="Clear formatting"
                data-testid="notes-btn-clear-format"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleClearFormatting}
                className={toolBtnClass(false)}
              >
                <RemoveFormatting className="w-4 h-4" />
              </button>
            </div>

            {/* Row 2: Text Style + Text Position (Alignment) */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Text styles">
                <button
                  type="button"
                  title="Bold"
                  aria-label="Bold"
                  aria-pressed={formats.bold}
                  data-testid="notes-btn-bold"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('bold')}
                  className={toolBtnClass(formats.bold)}
                >
                  <Bold className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Italic"
                  aria-label="Italic"
                  aria-pressed={formats.italic}
                  data-testid="notes-btn-italic"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('italic')}
                  className={toolBtnClass(formats.italic)}
                >
                  <Italic className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Underline"
                  aria-label="Underline"
                  aria-pressed={formats.underline}
                  data-testid="notes-btn-underline"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('underline')}
                  className={toolBtnClass(formats.underline)}
                >
                  <Underline className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Strikethrough"
                  aria-label="Strikethrough"
                  aria-pressed={formats.strike}
                  data-testid="notes-btn-strike"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('strikeThrough')}
                  className={toolBtnClass(formats.strike)}
                >
                  <Strikethrough className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Inline code"
                  aria-label="Inline code"
                  aria-pressed={formats.inCode}
                  data-testid="notes-btn-code"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleInlineCode}
                  className={toolBtnClass(formats.inCode)}
                >
                  <Code className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Superscript"
                  aria-label="Superscript"
                  aria-pressed={formats.superscript}
                  data-testid="notes-btn-superscript"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('superscript')}
                  className={toolBtnClass(formats.superscript)}
                >
                  <Superscript className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Subscript"
                  aria-label="Subscript"
                  aria-pressed={formats.subscript}
                  data-testid="notes-btn-subscript"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('subscript')}
                  className={toolBtnClass(formats.subscript)}
                >
                  <Subscript className="w-4 h-4" />
                </button>
              </div>

              <div className="h-5 w-px bg-[#E4E7EC] mx-0.5 hidden sm:block" />

              <div
                className="flex flex-wrap items-center gap-1"
                role="group"
                aria-label="Text position and alignment"
              >
                <button
                  type="button"
                  title="Align left"
                  aria-label="Align left"
                  aria-pressed={formats.align === 'left'}
                  data-testid="notes-btn-align-left"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleAlignment('left')}
                  className={toolBtnClass(formats.align === 'left')}
                >
                  <AlignLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Align center"
                  aria-label="Align center"
                  aria-pressed={formats.align === 'center'}
                  data-testid="notes-btn-align-center"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleAlignment('center')}
                  className={toolBtnClass(formats.align === 'center')}
                >
                  <AlignCenter className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Align right"
                  aria-label="Align right"
                  aria-pressed={formats.align === 'right'}
                  data-testid="notes-btn-align-right"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleAlignment('right')}
                  className={toolBtnClass(formats.align === 'right')}
                >
                  <AlignRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Justify text"
                  aria-label="Justify text"
                  aria-pressed={formats.align === 'justify'}
                  data-testid="notes-btn-align-justify"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleAlignment('justify')}
                  className={toolBtnClass(formats.align === 'justify')}
                >
                  <AlignJustify className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Row 3: List Formatting, Indentation & Inserts */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="List formatting">
                <button
                  type="button"
                  title="Bullet list"
                  aria-label="Bullet list"
                  aria-pressed={formats.unorderedList}
                  data-testid="notes-btn-bullet-list"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('insertUnorderedList')}
                  className={toolBtnClass(formats.unorderedList)}
                >
                  <List className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Numbered list"
                  aria-label="Numbered list"
                  aria-pressed={formats.orderedList}
                  data-testid="notes-btn-numbered-list"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('insertOrderedList')}
                  className={toolBtnClass(formats.orderedList)}
                >
                  <ListOrdered className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Checklist"
                  aria-label="Insert checklist"
                  data-testid="notes-btn-checklist"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleInsertChecklist}
                  className={toolBtnClass(false)}
                >
                  <CheckSquare className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Decrease indent"
                  aria-label="Decrease indent"
                  data-testid="notes-btn-outdent"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('outdent')}
                  className={toolBtnClass(false)}
                >
                  <IndentDecrease className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Increase indent"
                  aria-label="Increase indent"
                  data-testid="notes-btn-indent"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runExecCommand('indent')}
                  className={toolBtnClass(false)}
                >
                  <IndentIncrease className="w-4 h-4" />
                </button>
              </div>

              <div className="h-5 w-px bg-[#E4E7EC] mx-0.5 hidden sm:block" />

              <button
                type="button"
                title="Insert horizontal divider"
                aria-label="Insert horizontal divider"
                data-testid="notes-btn-divider"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleInsertDivider}
                className={toolBtnClass(false)}
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="Insert date & time stamp"
                aria-label="Insert date and time stamp"
                data-testid="notes-btn-timestamp"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleInsertTimestamp}
                className={`${toolBtnClass(false)} gap-1.5 px-2.5`}
              >
                <CalendarClock className="w-3.5 h-3.5 text-[#0F766E]" />
                <span className="text-[11px] font-semibold">Date/Time</span>
              </button>
            </div>

            {/* Row 4: Text Color & Highlight Swatches */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1.5 border-t border-[#F2F4F7]">
              <div className="flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-[#667085]" />
                <span className="text-[11px] font-semibold text-[#667085]">Text</span>
                <div className="flex items-center gap-1">
                  {TEXT_COLORS.map((swatch) => (
                    <button
                      key={swatch.value}
                      type="button"
                      title={`Text color: ${swatch.label}`}
                      aria-label={`Text color: ${swatch.label}`}
                      data-testid={`notes-text-color-${swatch.value.replace('#', '')}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleTextColor(swatch.value)}
                      className="w-6 h-6 rounded-md border border-[#D0D5DD] hover:scale-105 transition-transform cursor-pointer flex items-center justify-center bg-white"
                    >
                      <span
                        className="w-4 h-4 rounded-sm"
                        style={{ backgroundColor: swatch.value }}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <Highlighter className="w-3.5 h-3.5 text-[#667085]" />
                <span className="text-[11px] font-semibold text-[#667085]">Highlight</span>
                <div className="flex items-center gap-1">
                  {HIGHLIGHT_COLORS.map((swatch) => (
                    <button
                      key={swatch.value}
                      type="button"
                      title={swatch.label}
                      aria-label={swatch.label}
                      data-testid={`notes-highlight-${swatch.value === 'transparent' ? 'none' : swatch.value.replace('#', '')}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleHighlightColor(swatch.value)}
                      className="w-6 h-6 rounded-md border border-[#D0D5DD] hover:scale-105 transition-transform cursor-pointer flex items-center justify-center bg-white"
                    >
                      {swatch.value === 'transparent' ? (
                        <span className="text-[10px] font-bold text-[#667085]">×</span>
                      ) : (
                        <span
                          className="w-4 h-4 rounded-sm border border-black/10"
                          style={{ backgroundColor: swatch.value }}
                        />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {beforeEditorSlot}

      {/* Rich Text Surface */}
      <div
        className={`relative rounded-xl border transition-colors ${
          isFocused
            ? 'border-[#0F766E] bg-white ring-2 ring-[#0F766E]/10'
            : 'border-[#D0D5DD] bg-[#F8FAFC]'
        }`}
      >
        {isEmpty && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-3.5 left-3.5 right-3.5 text-sm text-[#98A2B3] select-none"
          >
            {placeholder}
          </div>
        )}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Customer notes rich text editor"
          data-testid={editorTestId}
          onInput={emitEditorChange}
          onFocus={() => {
            setIsFocused(true);
            detectActiveFormats();
          }}
          onBlur={() => {
            setIsFocused(false);
            saveSelectionRange();
          }}
          onMouseUp={() => {
            saveSelectionRange();
            detectActiveFormats();
          }}
          onKeyUp={() => {
            saveSelectionRange();
            detectActiveFormats();
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onClick={handleEditorClick}
          className="min-h-[240px] max-h-[460px] overflow-y-auto p-3.5 text-sm leading-relaxed text-[#0F172A] focus:outline-none break-words [&_p]:my-1.5 [&_h1]:text-xl [&_h1]:font-bold [&_h1]:text-[#0F172A] [&_h1]:my-2 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-[#0F172A] [&_h2]:my-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-[#0F172A] [&_h3]:my-1.5 [&_blockquote]:border-l-2 [&_blockquote]:border-[#0F766E] [&_blockquote]:bg-[#F1F5F9] [&_blockquote]:px-3 [&_blockquote]:py-1.5 [&_blockquote]:my-2 [&_blockquote]:italic [&_blockquote]:text-[#334155] [&_blockquote]:rounded-r-lg [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:my-1.5 [&_li]:my-0.5 [&_ul[data-checklist='true']]:list-none [&_ul[data-checklist='true']]:pl-1 [&_ul[data-checklist='true']_label]:inline-flex [&_ul[data-checklist='true']_label]:items-center [&_ul[data-checklist='true']_label]:gap-2 [&_ul[data-checklist='true']_label]:cursor-pointer [&_input[type='checkbox']]:w-4 [&_input[type='checkbox']]:h-4 [&_input[type='checkbox']]:accent-[#0F766E] [&_input[type='checkbox']:checked+span]:line-through [&_input[type='checkbox']:checked+span]:text-[#64748B] [&_code]:bg-[#E2E8F0]/70 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:font-mono [&_code]:text-[13px] [&_hr]:my-3 [&_hr]:border-[#E4E7EC]"
        />
      </div>
    </div>
  );
};
