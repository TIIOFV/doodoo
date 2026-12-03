'use client';
import './notes-workspace.css';
import { usePortalAccess } from '../PortalAccessContext';

import { navActiveItemStyle, primaryActionStyle } from '@/app/components/BrandMark';
import { Button, inputStyle, panelStyle } from '@/app/components/ui';
import { notify as notifyBell, searchKey } from '@/app/lib/domain';
import { useHydrated } from '@/app/lib/useHydrated';
import { formatPortalDateTime } from '@/app/lib/serverClock';
import {
  ArrowLeft,
  Bold,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Code,
  Columns2,
  Copy,
  Download,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Heading1,
  Heading2,
  Highlighter,
  Italic,
  List,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  PenLine,
  Plus,
  Quote,
  Redo2,
  Search,
  Shield,
  StickyNote,
  Strikethrough,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import NoteMarkdownPreview, { plainNoteExcerpt } from './NoteMarkdownPreview';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import ModalShell from '../ModalShell';
import { useDialogAction } from '../useDialogAction';
import { storedNoteDrafts, useNoteDrafts, type NotePatch } from '../useNoteDrafts';

interface NoteItem {
  id: string;
  title: string;
  content: string;
  folder: string;
  updated_at: string;
}

interface ContentSnapshot {
  content: string;
  start: number;
  end: number;
}

interface ContentHistory {
  past: ContentSnapshot[];
  future: ContentSnapshot[];
  lastEditAt: number;
  lastLen: number;
}

const MAX_UNDO_HISTORY = 100;
const UNDO_GROUP_WINDOW_MS = 700;

export default function AnotacoesPage() {
  const dialogAction = useDialogAction();
  const isMounted = useHydrated();

  const { profile } = usePortalAccess();
  const userId = profile.user_id;
  const userName = profile.nome;
  const loadedAt = useRef(0);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [orphanDrafts, setOrphanDrafts] = useState<{ id: string; patch: NotePatch }[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const drafts = useNoteDrafts(userId);
  const draftsRef = useRef(drafts);
  useEffect(() => {
    draftsRef.current = drafts;
  });

  const folders = useMemo(() => {
    const uniqueFolders = Array.from(new Set(notes.map((n) => n.folder || 'Geral')));
    if (!uniqueFolders.includes('Geral')) uniqueFolders.unshift('Geral');
    return uniqueFolders;
  }, [notes]);

  const [selectedFolder, setSelectedFolder] = useState<string>('Todas');
  const [isFolderModalOpen, setIsFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const noteTitleRef = useRef<HTMLTextAreaElement>(null);
  const noteContentRef = useRef<HTMLTextAreaElement>(null);
  const contentSelection = useRef<{ noteId: string; start: number; end: number } | null>(null);
  const pendingContentInsertion = useRef<{ noteId: string; el: HTMLTextAreaElement; content: string; start: number; end: number; scrollTop: number; scrollLeft: number } | null>(null);
  const contentHistoryRef = useRef<Map<string, ContentHistory>>(new Map());
  const titleHistoryRef = useRef<Map<string, ContentHistory>>(new Map());
  const [historyFlags, setHistoryFlags] = useState<Record<string, { canUndo: boolean; canRedo: boolean }>>({});
  const [focusMode, setFocusMode] = useState(false);
  const [editorMode, setEditorMode] = useState<'write' | 'split' | 'preview'>('write');
  const [sortBy, setSortBy] = useState<'recent' | 'title'>('recent');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);

  const [isNoteModalOpen, setIsNoteModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newNoteFolder, setNewNoteFolder] = useState('Geral');

  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const glassContainerStyle = {
    ...panelStyle,
    boxShadow: 'var(--shadow-card, 0 1px 2px rgb(15 23 42 / 0.04))',
  };
  const solidInputStyle = inputStyle;

  useEffect(() => {
    let active = true;
    const fetchUserAndNotes = async () => {
      try {
        setIsLoading(!loadedAt.current);
        setLoadFailed(false);
        const { data: notasData, error: notesError } = await supabase
          .from('doodoo_notas')
          .select('*')
          .eq('usuario_id', userId)
          .order('updated_at', { ascending: false });

        if (!active) return;
        if (notesError) throw notesError;
        if (!notasData) throw new Error('Notes response unavailable');
        if (notasData) {
          try {
            setOrphanDrafts(storedNoteDrafts(userId).filter((d) => !notasData.some((n) => n.id === d.id)));
          } catch {
            notifyBell('Recuperação indisponível', 'Não foi possível ler os rascunhos locais.');
          }
          const mappedNotes = notasData.map((n) => {
            const patch = draftsRef.current.restore(n.id, n.updated_at);
            return {
              id: n.id,
              title: patch.titulo ?? n.titulo,
              content: patch.conteudo ?? n.conteudo,
              folder: patch.cor ?? n.cor ?? 'Geral',
              updated_at: n.updated_at,
            };
          });
          setNotes(mappedNotes);
          loadedAt.current = Date.now();

          if (window.innerWidth >= 1024 && mappedNotes.length > 0) {
            setSelectedNoteId(prev => prev && mappedNotes.some(n=>n.id===prev) ? prev : mappedNotes[0].id);
          }
        }
      } catch {
        if (active) {
          setLoadFailed(true);
          notifyBell('Erro ao carregar', 'Não foi possível carregar as anotações.');
        }
      } finally { if (active) setIsLoading(false); }
    };
    void fetchUserAndNotes();
    return () => { active = false; };
  }, [userId, loadAttempt]);

  const handleDirectCreateNote = async (title: string, content: string, folder: string) => {
    if (!userId || !title.trim()) return false;
    const { data, error } = await supabase
      .from('doodoo_notas')
      .insert([{ usuario_id: userId, titulo: title.trim(), conteudo: content.trim() || '', cor: folder, updated_at: new Date().toISOString() }])
      .select()
      .single();
    if (error || !data) {
      notifyBell('Erro ao salvar', 'Não foi possível criar a anotação. Tente novamente.');
      return false;
    }
    const novaNota = { id: data.id, title: data.titulo, content: data.conteudo, folder: data.cor || 'Geral', updated_at: data.updated_at };
    setNotes((prev) => [novaNota, ...prev]);
    setSelectedNoteId(novaNota.id);
    return true;
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    const name = newFolderName.trim();
    if (!(await handleDirectCreateNote(`Nova nota em ${name}`, '', name))) return;
    setNewFolderName('');
    setIsFolderModalOpen(false);
    notifyBell('Nova Pasta', `O caderno "${name}" foi adicionado.`);
  };

  const confirmDeleteFolder = (folderName: string) => {
    if (folderName === 'Geral') return;
    setConfirmModal({
      isOpen: true,
      title: 'Excluir Pasta',
      message: `Excluir permanentemente o caderno "${folderName}" e todas as anotações dentro dele?`,
      onConfirm: async () => {
        if (!(await drafts.flushAll())) return;
        const { data, error } = await supabase.from('doodoo_notas').delete().eq('cor', folderName).eq('usuario_id', userId).select('id');
        if (error) throw error;
        if (!data?.length) throw new Error('Nenhuma nota foi removida. Verifique o acesso e atualize a página.');
        const removed = new Set(data.map((n) => n.id));
        setNotes((prev) => prev.filter((n) => !removed.has(n.id)));
        if (selectedNoteId && removed.has(selectedNoteId)) setSelectedNoteId(null);
        for (const id of removed) drafts.forget(id);
        if (notes.some((n) => n.folder === folderName && !removed.has(n.id))) {
          notifyBell('Exclusão parcial', 'Algumas notas não foram removidas. Atualize a página antes de continuar.');
          return;
        }
        if (selectedFolder === folderName) setSelectedFolder('Todas');
        notifyBell('Pasta Excluída', `O caderno "${folderName}" foi removido.`);
        setConfirmModal((prev) => ({ ...prev, isOpen: false }));
      },
    });
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!(await handleDirectCreateNote(newTitle, newContent, newNoteFolder))) return;
    setIsNoteModalOpen(false);
    setNewTitle('');
    setNewContent('');
    notifyBell('Nova Anotação', `A nota "${newTitle}" foi criada.`);
  };

  const confirmDeleteNote = (id: string) => {
    setConfirmModal({
      isOpen: true,
      title: 'Excluir Anotação',
      message: 'A anotação será removida permanentemente do sistema.',
      onConfirm: async () => {
        if (!(await drafts.flushAll())) throw new Error('Salve ou recupere suas alterações antes de excluir a anotação.');
        const { data, error } = await supabase.from('doodoo_notas').delete().eq('id', id).eq('usuario_id', userId).select('id').single();
        if (error) throw error;
        if (!data || data.id !== id) throw new Error('A exclusão não foi confirmada. Verifique seu acesso e tente novamente.');
        drafts.forget(id);
        setNotes((prev) => prev.filter((n) => n.id !== id));
        setSelectedNoteId(previous => previous === id ? null : previous);
        notifyBell('Nota Excluída', 'A anotação foi removida.');
        setConfirmModal((prev) => ({ ...prev, isOpen: false }));
      },
    });
  };

  const handleUpdateNote = (id: string, updates: Partial<NoteItem>) => {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    const version = draftsRef.current.version(id) || note.updated_at;
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, ...updates } : n)));
    drafts.edit(
      id,
      {
        ...(updates.title !== undefined ? { titulo: updates.title } : {}),
        ...(updates.content !== undefined ? { conteudo: updates.content } : {}),
        ...(updates.folder !== undefined ? { cor: updates.folder } : {}),
      },
      version
    );
  };

  const getHistoryEntry = (map: Map<string, ContentHistory>, noteId: string, currentLen: number): ContentHistory => {
    let entry = map.get(noteId);
    if (!entry) {
      entry = { past: [], future: [], lastEditAt: 0, lastLen: currentLen };
      map.set(noteId, entry);
    }
    return entry;
  };

  const syncContentHistoryFlags = (noteId: string) => {
    const entry = contentHistoryRef.current.get(noteId);
    const canUndo = (entry?.past.length ?? 0) > 0;
    const canRedo = (entry?.future.length ?? 0) > 0;
    setHistoryFlags((prev) =>
      prev[noteId]?.canUndo === canUndo && prev[noteId]?.canRedo === canRedo
        ? prev
        : { ...prev, [noteId]: { canUndo, canRedo } }
    );
  };

  const recordHistorySnapshot = (
    map: Map<string, ContentHistory>,
    noteId: string,
    prevText: string,
    nextText: string,
    start: number,
    end: number,
    forceBoundary = false
  ) => {
    if (prevText === nextText) return;
    const now = Date.now();
    const entry = getHistoryEntry(map, noteId, prevText.length);
    const delta = nextText.length - prevText.length;
    const isNewline = delta > 0 && nextText.slice(Math.max(0, start - delta), start).includes('\n');
    const shouldPush =
      forceBoundary ||
      entry.past.length === 0 ||
      now - entry.lastEditAt > UNDO_GROUP_WINDOW_MS ||
      Math.abs(delta) > 1 ||
      isNewline;

    if (shouldPush) {
      entry.past.push({ content: prevText, start, end });
      if (entry.past.length > MAX_UNDO_HISTORY) entry.past.shift();
    }
    entry.future = [];
    entry.lastEditAt = forceBoundary ? 0 : now;
    entry.lastLen = nextText.length;
    if (map === contentHistoryRef.current) syncContentHistoryFlags(noteId);
  };

  const applyContentUndoRedo = (direction: 'undo' | 'redo') => {
    if (!selectedNote) return;
    const entry = contentHistoryRef.current.get(selectedNote.id);
    if (!entry) return;
    const source = direction === 'undo' ? entry.past : entry.future;
    const target = direction === 'undo' ? entry.future : entry.past;
    const snapshot = source.pop();
    if (!snapshot) return;

    const el = noteContentRef.current;
    const currentText = selectedNote.content || '';
    const currentStart = el ? el.selectionStart : currentText.length;
    const currentEnd = el ? el.selectionEnd : currentText.length;

    target.push({ content: currentText, start: currentStart, end: currentEnd });
    if (target.length > MAX_UNDO_HISTORY) target.shift();
    entry.lastEditAt = 0;
    entry.lastLen = snapshot.content.length;

    if (el) {
      pendingContentInsertion.current = {
        noteId: selectedNote.id,
        el,
        content: snapshot.content,
        start: Math.min(snapshot.start, snapshot.content.length),
        end: Math.min(snapshot.end, snapshot.content.length),
        scrollTop: el.scrollTop,
        scrollLeft: el.scrollLeft,
      };
    }
    handleUpdateNote(selectedNote.id, { content: snapshot.content });
    syncContentHistoryFlags(selectedNote.id);
  };

  const applyTitleUndoRedo = (direction: 'undo' | 'redo') => {
    if (!selectedNote) return;
    const entry = titleHistoryRef.current.get(selectedNote.id);
    if (!entry) return;
    const source = direction === 'undo' ? entry.past : entry.future;
    const target = direction === 'undo' ? entry.future : entry.past;
    const snapshot = source.pop();
    if (!snapshot) return;

    const el = noteTitleRef.current;
    const currentText = selectedNote.title || '';
    target.push({
      content: currentText,
      start: el ? el.selectionStart : currentText.length,
      end: el ? el.selectionEnd : currentText.length,
    });
    if (target.length > MAX_UNDO_HISTORY) target.shift();
    entry.lastEditAt = 0;
    entry.lastLen = snapshot.content.length;

    handleUpdateNote(selectedNote.id, { title: snapshot.content });
    if (el) {
      requestAnimationFrame(() => {
        if (noteTitleRef.current === el) {
          el.focus({ preventScroll: true });
          const s = Math.min(snapshot.start, snapshot.content.length);
          const en = Math.min(snapshot.end, snapshot.content.length);
          el.setSelectionRange(s, en);
        }
      });
    }
  };

  const rememberContentSelection = (el: HTMLTextAreaElement) => {
    if (selectedNote) contentSelection.current = { noteId: selectedNote.id, start: el.selectionStart, end: el.selectionEnd };
  };

  const insertSnippet = (snippet: string) => {
    if (!selectedNote) return;
    if (editorMode === 'preview') setEditorMode(typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'split' : 'write');
    const el = noteContentRef.current;
    const current = selectedNote.content || '';
    if (!el) {
      recordHistorySnapshot(contentHistoryRef.current, selectedNote.id, current, current + snippet, current.length, current.length, true);
      handleUpdateNote(selectedNote.id, { content: current + snippet });
      return;
    }
    const isFocused = document.activeElement === el;
    const remembered = contentSelection.current?.noteId === selectedNote.id ? contentSelection.current : null;
    const hasPosition = isFocused || remembered !== null;
    const start = Math.min(current.length, Math.max(0, isFocused ? el.selectionStart : remembered?.start ?? current.length));
    const end = Math.min(current.length, Math.max(start, isFocused ? el.selectionEnd : remembered?.end ?? current.length));
    // Preserve the exact insertion point. Only a shortcut used before entering
    // this note's editor keeps the previous append-on-a-new-line behavior.
    const needsNewline = !hasPosition && start > 0 && current[start - 1] !== '\n' && !snippet.startsWith('\n');
    const inserted = (needsNewline ? '\n' : '') + snippet;
    const next = current.slice(0, start) + inserted + current.slice(end);
    const caret = start + inserted.length;
    recordHistorySnapshot(contentHistoryRef.current, selectedNote.id, current, next, start, end, true);
    contentSelection.current = { noteId: selectedNote.id, start: caret, end: caret };
    pendingContentInsertion.current = { noteId: selectedNote.id, el, content: next, start: caret, end: caret, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft };
    handleUpdateNote(selectedNote.id, { content: next });
  };

  const applyInlineFormat = (marker: string, placeholder: string) => {
    if (!selectedNote) return;
    if (editorMode === 'preview') setEditorMode(typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'split' : 'write');
    const el = noteContentRef.current;
    const current = selectedNote.content || '';
    if (!el) {
      const next = `${current}${current && !current.endsWith(' ') && !current.endsWith('\n') ? ' ' : ''}${marker}${placeholder}${marker}`;
      recordHistorySnapshot(contentHistoryRef.current, selectedNote.id, current, next, current.length, current.length, true);
      handleUpdateNote(selectedNote.id, { content: next });
      return;
    }
    const isFocused = document.activeElement === el;
    const remembered = contentSelection.current?.noteId === selectedNote.id ? contentSelection.current : null;
    const start = Math.min(current.length, Math.max(0, isFocused ? el.selectionStart : remembered?.start ?? current.length));
    const end = Math.min(current.length, Math.max(start, isFocused ? el.selectionEnd : remembered?.end ?? current.length));
    const selected = current.slice(start, end);
    const mLen = marker.length;

    let next: string;
    let nextStart: number;
    let nextEnd: number;

    const wrappedOutside =
      start >= mLen &&
      current.slice(start - mLen, start) === marker &&
      current.slice(end, end + mLen) === marker;
    const wrappedInside =
      selected.length >= mLen * 2 && selected.startsWith(marker) && selected.endsWith(marker);

    if (wrappedOutside) {
      next = current.slice(0, start - mLen) + selected + current.slice(end + mLen);
      nextStart = start - mLen;
      nextEnd = end - mLen;
    } else if (wrappedInside) {
      const inner = selected.slice(mLen, -mLen);
      next = current.slice(0, start) + inner + current.slice(end);
      nextStart = start;
      nextEnd = start + inner.length;
    } else if (selected.length > 0) {
      next = current.slice(0, start) + marker + selected + marker + current.slice(end);
      nextStart = start + mLen;
      nextEnd = end + mLen;
    } else {
      next = current.slice(0, start) + marker + placeholder + marker + current.slice(end);
      nextStart = start + mLen;
      nextEnd = nextStart + placeholder.length;
    }

    recordHistorySnapshot(contentHistoryRef.current, selectedNote.id, current, next, start, end, true);
    contentSelection.current = { noteId: selectedNote.id, start: nextStart, end: nextEnd };
    pendingContentInsertion.current = {
      noteId: selectedNote.id,
      el,
      content: next,
      start: nextStart,
      end: nextEnd,
      scrollTop: el.scrollTop,
      scrollLeft: el.scrollLeft,
    };
    handleUpdateNote(selectedNote.id, { content: next });
  };

  const applyLinePrefix = (prefix: '# ' | '## ' | '> ') => {
    if (!selectedNote) return;
    if (editorMode === 'preview') setEditorMode(typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'split' : 'write');
    const el = noteContentRef.current;
    const current = selectedNote.content || '';
    if (!el) {
      const next = `${current ? current + '\n' : ''}${prefix}`;
      recordHistorySnapshot(contentHistoryRef.current, selectedNote.id, current, next, current.length, current.length, true);
      handleUpdateNote(selectedNote.id, { content: next });
      return;
    }
    const isFocused = document.activeElement === el;
    const remembered = contentSelection.current?.noteId === selectedNote.id ? contentSelection.current : null;
    const start = Math.min(current.length, Math.max(0, isFocused ? el.selectionStart : remembered?.start ?? current.length));
    const end = Math.min(current.length, Math.max(start, isFocused ? el.selectionEnd : remembered?.end ?? current.length));
    const lineStart = start === 0 ? 0 : current.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = current.indexOf('\n', start);
    const lineEnd = lineEndIdx === -1 ? current.length : lineEndIdx;
    const line = current.slice(lineStart, lineEnd);

    const existingMatch = line.match(/^(#{1,3}\s+|>\s+)/);
    let newLine: string;
    let delta: number;
    if (existingMatch && existingMatch[1] === prefix) {
      newLine = line.slice(prefix.length);
      delta = -prefix.length;
    } else if (existingMatch) {
      newLine = prefix + line.slice(existingMatch[1].length);
      delta = prefix.length - existingMatch[1].length;
    } else {
      newLine = prefix + line;
      delta = prefix.length;
    }

    const next = current.slice(0, lineStart) + newLine + current.slice(lineEnd);
    const nextStart = Math.max(lineStart, start + delta);
    const nextEnd = Math.max(nextStart, end + delta);

    recordHistorySnapshot(contentHistoryRef.current, selectedNote.id, current, next, start, end, true);
    contentSelection.current = { noteId: selectedNote.id, start: nextStart, end: nextEnd };
    pendingContentInsertion.current = {
      noteId: selectedNote.id,
      el,
      content: next,
      start: nextStart,
      end: nextEnd,
      scrollTop: el.scrollTop,
      scrollLeft: el.scrollLeft,
    };
    handleUpdateNote(selectedNote.id, { content: next });
  };

  const togglePreviewChecklistLine = (lineIndex: number) => {
    if (!selectedNote) return;
    const current = selectedNote.content || '';
    const lines = current.split('\n');
    const line = lines[lineIndex];
    if (line === undefined) return;
    const match = line.match(/^(\s*)\[( |x|X)?\](\s+.*)$/);
    if (!match) return;
    const isChecked = (match[2] || '').toLowerCase() === 'x';
    lines[lineIndex] = `${match[1]}[${isChecked ? ' ' : 'x'}]${match[3]}`;
    const next = lines.join('\n');
    recordHistorySnapshot(contentHistoryRef.current, selectedNote.id, current, next, current.length, current.length, true);
    handleUpdateNote(selectedNote.id, { content: next });
  };

  const handleCopyNote = async () => {
    if (!selectedNote) return;
    const payload = `${selectedNote.title ? selectedNote.title + '\n\n' : ''}${selectedNote.content || ''}`.trim();
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedId(selectedNote.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === selectedNote.id ? null : prev)), 2000);
    } catch {
      notifyBell('Cópia indisponível', 'Não foi possível copiar o conteúdo neste navegador.');
    }
  };

  const openNewNoteModal = () => {
    setNewTitle('');
    setNewContent('');
    setNewNoteFolder(selectedFolder !== 'Todas' ? selectedFolder : folders[0] || 'Geral');
    setIsNoteModalOpen(true);
  };

  const filteredNotes = useMemo(() => {
    return notes
      .filter((n) => {
        if (selectedFolder !== 'Todas' && n.folder !== selectedFolder) return false;
        if (searchQuery.trim() !== '') {
          const q = searchKey(searchQuery);
          return searchKey(n.title || '').includes(q) || searchKey(n.content || '').includes(q);
        }
        return true;
      })
      .sort((a, b) => (sortBy === 'title' ? (a.title || '').localeCompare(b.title || '', 'pt-BR') : b.updated_at.localeCompare(a.updated_at)));
  }, [notes, selectedFolder, searchQuery, sortBy]);

  const selectedNote = notes.find((n) => n.id === selectedNoteId) || null;

  // Restore the caret with the committed value, before typing can land on the
  // toolbar button. A delayed animation frame can lose the first keystrokes.
  useLayoutEffect(() => {
    const pending = pendingContentInsertion.current;
    if (!pending) return;
    pendingContentInsertion.current = null;
    const { el, noteId, content, start, end, scrollTop, scrollLeft } = pending;
    if (selectedNote?.id !== noteId || !el.isConnected || noteContentRef.current !== el || el.value !== content) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(start, end);
    el.scrollTop = scrollTop;
    el.scrollLeft = scrollLeft;
    contentSelection.current = { noteId, start, end };
  });

  useEffect(() => {
    const node = noteTitleRef.current;
    if (!node) return;
    let width = node.clientWidth;
    let frame = 0;
    const resize = () => {
      node.style.height = 'auto';
      node.style.height = node.scrollHeight + 'px';
    };
    resize();
    const observer = new ResizeObserver(() => {
      if (node.clientWidth !== width) {
        width = node.clientWidth;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(resize);
      }
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [selectedNote?.id, selectedNote?.title]);

  const formatTime = (dateStr: string) => {
    if (!isMounted || !dateStr) return '';
    return formatPortalDateTime(dateStr);
  };

  const selectedWordCount = selectedNote ? selectedNote.content.trim().split(/\s+/).filter(Boolean).length : 0;
  const selectedCharCount = selectedNote ? selectedNote.content.length : 0;

  if (isLoading || !isMounted) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-brand-panel" />
        <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
          Carregando suas anotações...
        </span>
      </div>
    );
  }

  return (
    <div
      onBlur={() => {
        void drafts.flushAll();
      }}
      data-focus={focusMode && Boolean(selectedNoteId)}
      className="notes-workspace w-full h-full min-h-0 min-w-0 flex-1 flex flex-col pb-0 relative z-0"
    >
      {loadFailed && <div role="alert" className="shrink-0 flex flex-wrap items-center gap-3 border rounded-xl p-3 mb-3" style={solidInputStyle}>
        <p className="text-sm">Não foi possível carregar suas anotações. Seus rascunhos continuam preservados.</p>
        <Button variant="secondary" onClick={() => setLoadAttempt(value => value + 1)}>Tentar carregar anotações</Button>
      </div>}
      {orphanDrafts.length > 0 && (
        <div role="alert" className="shrink-0 flex flex-wrap items-center gap-3 border rounded-xl p-3 mb-3" style={solidInputStyle}>
          <p className="text-sm">Há rascunhos de notas removidas ou indisponíveis. Recupere como uma nova nota privada.</p>
          {orphanDrafts.map((d) => (
            <Button
              key={d.id}
              variant="secondary"
              disabled={dialogAction.pending}
              onClick={() =>
                dialogAction.run(async () => {
                  if (await handleDirectCreateNote(d.patch.titulo || 'Nota recuperada', d.patch.conteudo || '', d.patch.cor || 'Geral')) {
                    drafts.forget(d.id);
                    setOrphanDrafts((prev) => prev.filter((v) => v.id !== d.id));
                  }
                })
              }
            >
              Recuperar {d.patch.titulo || 'rascunho'}
            </Button>
          ))}
        </div>
      )}

      <div
        className="w-full flex-1 flex flex-col lg:flex-row rounded-none md:rounded-2xl border-t border-l-0 border-r-0 border-b-0 md:border overflow-hidden relative z-10"
        style={glassContainerStyle}
      >
        {/* ==========================================================
            COLUNA 1: CADERNOS (Desktop Rail v2)
            ========================================================== */}
        <div
          className="notes-folders hidden lg:flex flex-col flex-shrink-0 border-r"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-input)' }}
        >
          <div className="p-4 space-y-5 flex-1 overflow-y-auto custom-scrollbar">
            {/* Cabeçalho do Bloco Pessoal */}
            <div className="flex items-center gap-3 pb-3.5 border-b" style={{ borderColor: 'var(--border-input)' }}>
              <div className="notes-brand-icon">
                <StickyNote className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-[15px] tracking-tight">Bloco Pessoal</h3>
                <p className="text-[11px] font-medium mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {drafts.status === 'saving' ? 'Salvando…' : drafts.status === 'error' ? 'Revisar salvamento' : 'Anotações privadas'}
                </p>
              </div>
            </div>

            {/* Cadernos */}
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 px-1 mb-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="notes-accent-bar" aria-hidden="true" />
                  <p className="text-[10px] font-bold uppercase tracking-[0.09em]" style={{ color: 'var(--text-muted)' }}>
                    Seus Cadernos
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Novo Caderno"
                  onClick={() => setIsFolderModalOpen(true)}
                  className="text-[11px] font-semibold hover:underline inline-flex items-center gap-1 flex-shrink-0 cursor-pointer"
                  style={{ color: 'var(--tab-active)' }}
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Nova Pasta</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSelectedFolder('Todas')}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] text-[13px] border transition-colors cursor-pointer ${
                  selectedFolder === 'Todas' ? 'font-semibold' : 'font-medium border-transparent hover:bg-[var(--surface-hover)]'
                }`}
                style={selectedFolder === 'Todas' ? navActiveItemStyle : { color: 'var(--text-muted)' }}
              >
                <div className="flex items-start gap-2.5 flex-1 min-w-0">
                  <Folder className="w-4 h-4 mt-[2px] flex-shrink-0" />
                  <span className="flex-1 min-w-0 text-left leading-snug break-words" style={selectedFolder === 'Todas' ? { color: 'var(--text-main)' } : undefined}>Todas as Notas</span>
                </div>
                <span
                  className="text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums flex-shrink-0"
                  style={
                    selectedFolder === 'Todas'
                      ? { backgroundColor: 'var(--bg-card)', color: 'var(--tab-active)' }
                      : { backgroundColor: 'var(--bg-input)', color: 'var(--text-muted)' }
                  }
                >
                  {notes.length}
                </span>
              </button>

              {folders
                .filter((f) => f !== 'Todas')
                .map((folder) => {
                  const isFolderActive = selectedFolder === folder;
                  const count = notes.filter((n) => n.folder === folder).length;
                  const canDeleteFolder = folder !== 'Geral';
                  return (
                    <div key={folder} className="group relative flex items-center w-full">
                      <button
                        type="button"
                        onClick={() => setSelectedFolder(folder)}
                        className={`w-full flex items-start justify-between gap-2 px-3 py-2 rounded-[10px] text-[13px] border transition-colors cursor-pointer ${
                          isFolderActive ? 'font-semibold' : 'font-medium border-transparent hover:bg-[var(--surface-hover)]'
                        }`}
                        style={isFolderActive ? navActiveItemStyle : { color: 'var(--text-muted)' }}
                      >
                        <div className="flex items-start gap-2.5 flex-1 min-w-0">
                          {isFolderActive ? <FolderOpen className="w-4 h-4 mt-[2px] flex-shrink-0" /> : <Folder className="w-4 h-4 mt-[2px] flex-shrink-0" />}
                          <span className="flex-1 min-w-0 text-left leading-snug break-words" style={isFolderActive ? { color: 'var(--text-main)' } : undefined}>{folder}</span>
                        </div>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums flex-shrink-0 transition-opacity ${
                            canDeleteFolder ? (isFolderActive ? 'opacity-0' : 'group-hover:opacity-0 group-focus-within:opacity-0') : ''
                          }`}
                          style={
                            isFolderActive
                              ? { backgroundColor: 'var(--bg-card)', color: 'var(--tab-active)' }
                              : { backgroundColor: 'var(--bg-input)', color: 'var(--text-muted)' }
                          }
                        >
                          {count}
                        </span>
                      </button>
                      {canDeleteFolder && (
                        <button
                          type="button"
                          aria-label="Excluir Pasta"
                          onClick={(e) => {
                            e.stopPropagation();
                            confirmDeleteFolder(folder);
                          }}
                          className={`absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg transition-opacity cursor-pointer text-[var(--error-text)] hover:bg-red-500/10 ${
                            isFolderActive ? 'opacity-100' : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'
                          }`}
                          title="Excluir Pasta"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>

          {/* Rodapé de privacidade do autor */}
          <div className="p-4 border-t" style={{ borderColor: 'var(--border-input)' }}>
            <div
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl border"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-input)' }}
            >
              <Shield className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--tab-active)' }} />
              <div className="min-w-0">
                <p className="text-xs font-semibold truncate">{userName}</p>
                <p className="text-[10px] font-medium truncate" style={{ color: 'var(--text-muted)' }}>
                  Acesso exclusivo ao autor
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* ==========================================================
            COLUNA 2: LISTA DE NOTAS
            ========================================================== */}
        <div
          className={`${
            selectedNoteId ? 'hidden lg:flex lg:flex-none lg:border-r' : 'flex-1 w-full'
          } notes-list flex-col min-h-0 min-w-0 h-full overflow-hidden transition-all duration-200`}
          style={{ borderColor: 'var(--border-input)', backgroundColor: 'var(--bg-page)' }}
        >
          {/* Cabeçalho Mobile */}
          <div className="lg:hidden flex flex-col border-b flex-shrink-0" style={{ borderColor: 'var(--border-input)', backgroundColor: 'var(--bg-card)' }}>
            <div className="flex items-center justify-between px-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="notes-brand-icon">
                  <StickyNote className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-[15px] tracking-tight truncate">Bloco Pessoal</h3>
                  <div className="flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <Shield className="w-3 h-3" style={{ color: 'var(--tab-active)' }} />
                    <span className="text-[11px] font-medium truncate">{userName}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Novo Caderno"
                onClick={() => setIsFolderModalOpen(true)}
                className="p-2 rounded-xl border hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
                style={{ borderColor: 'var(--border-input)', color: 'var(--tab-active)' }}
              >
                <FolderPlus className="w-4 h-4" />
              </button>
            </div>

            <div className="flex overflow-x-auto px-4 pb-3.5 gap-2 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:'none'] [scrollbar-width:'none']">
              <button
                type="button"
                onClick={() => setSelectedFolder('Todas')}
                className={`px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
                  selectedFolder === 'Todas' ? 'text-white' : 'border'
                }`}
                style={
                  selectedFolder === 'Todas'
                    ? primaryActionStyle
                    : { backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-input)', color: 'var(--text-muted)' }
                }
              >
                Todas ({notes.length})
              </button>
              {folders
                .filter((f) => f !== 'Todas')
                .map((f) => (
                  <button
                    type="button"
                    key={f}
                    onClick={() => setSelectedFolder(f)}
                    className={`px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                      selectedFolder === f ? 'text-white' : 'border'
                    }`}
                    style={
                      selectedFolder === f
                        ? primaryActionStyle
                        : { backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-input)', color: 'var(--text-muted)' }
                    }
                  >
                    <span>{f}</span>
                    <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${selectedFolder === f ? 'bg-white/20' : 'bg-black/5 dark:bg-white/10'}`}>
                      {notes.filter((n) => n.folder === f).length}
                    </span>
                  </button>
                ))}
            </div>
          </div>

          {/* Barra de Busca + Nova Anotação */}
          <div
            className="p-3.5 md:p-4 border-b flex items-center gap-2.5 flex-shrink-0"
            style={{ borderColor: 'var(--border-input)', backgroundColor: 'var(--bg-card)' }}
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Pesquisar anotações"
                placeholder="Pesquisar notas..."
                className="w-full pl-9 pr-8 py-2.5 rounded-xl border text-sm font-medium outline-none focus:border-brand-panel transition-colors"
                style={solidInputStyle}
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Limpar pesquisa"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md hover:bg-[var(--surface-hover)] cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              aria-label="Nova Anotação"
              onClick={openNewNoteModal}
              className="h-10 px-3.5 rounded-xl text-white transition-all hover:brightness-105 flex items-center justify-center gap-1.5 cursor-pointer flex-shrink-0 active:scale-95"
              style={primaryActionStyle}
            >
              <Plus className="w-4 h-4" />
              <span className={`${selectedNoteId ? 'hidden xl:inline' : 'inline'} font-semibold text-xs`}>Nova</span>
            </button>
          </div>

          {/* Lista Rolável de Cards */}
          <div className="notes-list-scroll min-h-0 flex-1 overflow-y-auto custom-scrollbar space-y-2.5">
            <div className="notes-sort">
              <span className="font-semibold">
                {filteredNotes.length} {filteredNotes.length === 1 ? 'nota' : 'notas'}
              </span>
              <label className="flex items-center gap-1.5">
                <span>Ordenar</span>
                <select
                  aria-label="Ordenar anotações"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                >
                  <option value="recent">Mais recentes</option>
                  <option value="title">Título A–Z</option>
                </select>
              </label>
            </div>

            {filteredNotes.map((note) => {
              const isSelected = selectedNote?.id === note.id;
              return (
                <div
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                      event.preventDefault();
                      event.currentTarget.click();
                    }
                  }}
                  data-note-card
                  data-selected={isSelected}
                  key={note.id}
                  onClick={() => setSelectedNoteId(note.id)}
                  className="notes-card cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <span className="notes-folder-pill break-words">{note.folder}</span>
                    <span className="text-[11px] font-medium flex-shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {formatTime(note.updated_at).split(' às ')[0]}
                    </span>
                  </div>
                  <p className="text-[14px] font-semibold leading-snug line-clamp-2 break-words">
                    {note.title || 'Sem título'}
                  </p>
                  <p className="text-[12px] line-clamp-2 mt-1.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    {plainNoteExcerpt(note.content || '') || 'Comece a escrever…'}
                  </p>
                </div>
              );
            })}

            {filteredNotes.length === 0 && (
              <div className="min-h-[240px] flex flex-col items-center justify-center text-center px-4 py-10 gap-3">
                <div className="notes-brand-icon">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold">Nenhuma nota encontrada</p>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                    {searchQuery ? 'Tente outro termo de pesquisa.' : 'Crie uma nova anotação para começar.'}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ==========================================================
            COLUNA 3: EDITOR DE DOCUMENTOS V2
            ========================================================== */}
        <div
          className={`${selectedNoteId ? 'flex' : 'hidden lg:flex'} notes-editor flex-col min-h-0 min-w-0 flex-1 h-full overflow-hidden`}
          style={{ backgroundColor: 'var(--bg-card)' }}
        >
          {selectedNote ? (
            <>
              {/* Barra Superior de Status & Ações */}
              <div
                className="notes-status-bar flex shrink-0 items-center justify-between gap-3 border-b"
                style={{ borderColor: 'var(--border-input)' }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      void drafts.flushAll();
                      setSelectedNoteId(null);
                      setFocusMode(false);
                    }}
                    className="lg:hidden p-1.5 -ml-1.5 rounded-lg hover:bg-[var(--surface-hover)] cursor-pointer flex items-center text-xs font-semibold transition-colors"
                    style={{ color: 'var(--tab-active)' }}
                  >
                    <ArrowLeft className="w-4 h-4 mr-1" /> Voltar
                  </button>

                  <span role="status" className="notes-save-pill" data-state={drafts.status}>
                    {drafts.status === 'saving' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Salvando alterações...</span>
                      </>
                    ) : drafts.status === 'error' ? (
                      <span>Alterações não salvas. Rascunho preservado.</span>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Todas as alterações salvas</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap justify-end">
                  {drafts.status === 'error' && (
                    <div className="flex flex-wrap gap-1.5">
                      <Button variant="secondary" onClick={() => drafts.flushAll()}>
                        Tentar salvar novamente
                      </Button>
                      <Button variant="secondary" onClick={() => drafts.resolve(selectedNote.id)}>
                        Mesclar rascunho
                      </Button>
                    </div>
                  )}

                  <select
                    aria-label="Caderno da anotação"
                    value={selectedNote.folder}
                    onChange={(e) => handleUpdateNote(selectedNote.id, { folder: e.target.value })}
                    className="notes-folder-select text-xs font-semibold px-3 py-1.5 rounded-lg border outline-none cursor-pointer transition-colors"
                    style={solidInputStyle}
                  >
                    {folders.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>

                  <div className="notes-editor-tools">
                    <button
                      type="button"
                      aria-label="Desfazer"
                      title="Desfazer (Ctrl+Z)"
                      disabled={!historyFlags[selectedNote.id]?.canUndo}
                      onClick={() => applyContentUndoRedo('undo')}
                    >
                      <Undo2 size={15} />
                    </button>
                    <button
                      type="button"
                      aria-label="Refazer"
                      title="Refazer (Ctrl+Y)"
                      disabled={!historyFlags[selectedNote.id]?.canRedo}
                      onClick={() => applyContentUndoRedo('redo')}
                    >
                      <Redo2 size={15} />
                    </button>
                    <button
                      type="button"
                      aria-label="Copiar anotação"
                      title="Copiar conteúdo"
                      onClick={() => void handleCopyNote()}
                    >
                      {copiedId === selectedNote.id ? <Check size={15} /> : <Copy size={15} />}
                    </button>
                    <button
                      type="button"
                      aria-label={focusMode ? 'Sair do modo foco' : 'Modo foco'}
                      title={focusMode ? 'Sair do modo foco' : 'Modo foco'}
                      onClick={() => setFocusMode((v) => !v)}
                    >
                      {focusMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                    </button>
                    <button
                      type="button"
                      aria-label="Exportar anotação"
                      title="Exportar (.txt)"
                      onClick={() => {
                        const url = URL.createObjectURL(
                          new Blob([selectedNote.title + '\n\n' + selectedNote.content], { type: 'text/plain;charset=utf-8' })
                        );
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = (selectedNote.title || 'anotacao').replace(/[<>:"/\\|?*]/g, '-').slice(0, 100) + '.txt';
                        a.click();
                        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                      }}
                    >
                      <Download size={15} />
                    </button>
                    <button
                      type="button"
                      aria-label="Fechar anotação"
                      title="Fechar anotação"
                      onClick={() => {
                        void drafts.flushAll();
                        setSelectedNoteId(null);
                        setFocusMode(false);
                      }}
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Cabeçalho Editorial da Nota */}
              <div className="notes-editor-header flex flex-col gap-2.5 flex-shrink-0">
                <div className="notes-editor-meta flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center flex-wrap gap-2 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    <span className="notes-folder-pill">{selectedNote.folder}</span>
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {formatTime(selectedNote.updated_at)}
                    </span>
                  </div>

                  <div className="notes-mode-switch" role="group" aria-label="Modo de exibição da anotação">
                    <button
                      type="button"
                      aria-pressed={editorMode === 'write'}
                      onClick={() => setEditorMode('write')}
                      title="Modo escrita"
                    >
                      <PenLine size={13} />
                      <span>Escrever</span>
                    </button>
                    <button
                      type="button"
                      className="notes-mode-split-btn"
                      aria-pressed={editorMode === 'split'}
                      onClick={() => setEditorMode('split')}
                      title="Escrever e visualizar lado a lado"
                    >
                      <Columns2 size={13} />
                      <span>Dividido</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={editorMode === 'preview'}
                      onClick={() => setEditorMode('preview')}
                      title="Visualização editorial formatada"
                    >
                      <Eye size={13} />
                      <span>Visualizar</span>
                    </button>
                  </div>
                </div>

                <textarea
                  ref={noteTitleRef}
                  rows={1}
                  aria-label="Título da anotação"
                  value={selectedNote.title}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    const mod = e.ctrlKey || e.metaKey;
                    if (!mod || e.altKey) return;
                    const k = e.key.toLowerCase();
                    if (k === 'z' && !e.shiftKey) {
                      if ((titleHistoryRef.current.get(selectedNote.id)?.past.length ?? 0) > 0) {
                        e.preventDefault();
                        applyTitleUndoRedo('undo');
                      }
                    } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
                      if ((titleHistoryRef.current.get(selectedNote.id)?.future.length ?? 0) > 0) {
                        e.preventDefault();
                        applyTitleUndoRedo('redo');
                      }
                    }
                  }}
                  onChange={(e) => {
                    const prev = selectedNote.title || '';
                    const next = e.target.value;
                    const pos = e.currentTarget.selectionStart ?? prev.length;
                    const prevPos = Math.max(0, Math.min(prev.length, pos - (next.length - prev.length)));
                    recordHistorySnapshot(titleHistoryRef.current, selectedNote.id, prev, next, prevPos, prevPos);
                    handleUpdateNote(selectedNote.id, { title: next });
                  }}
                  placeholder="Título da anotação..."
                  className="notes-title font-bold leading-tight bg-transparent border-0 outline-none w-full break-words whitespace-normal"
                />

                {/* Barra de Formatação Editorial Doo Doo */}
                <div className="notes-quick-bar" aria-label="Formatação e inserção rápida">
                  <button type="button" data-kind="icon" aria-label="Título" title="Título de seção (#)" onClick={() => applyLinePrefix('# ')}>
                    <Heading1 size={14} />
                  </button>
                  <button type="button" data-kind="icon" aria-label="Subtítulo" title="Subtítulo (##)" onClick={() => applyLinePrefix('## ')}>
                    <Heading2 size={14} />
                  </button>
                  <span className="notes-toolbar-sep" aria-hidden="true" />
                  <button type="button" data-kind="icon" aria-label="Negrito" title="Negrito (Ctrl+B)" onClick={() => applyInlineFormat('**', 'negrito')}>
                    <Bold size={14} />
                  </button>
                  <button type="button" data-kind="icon" aria-label="Itálico" title="Itálico (Ctrl+I)" onClick={() => applyInlineFormat('*', 'itálico')}>
                    <Italic size={14} />
                  </button>
                  <button type="button" data-kind="icon" aria-label="Tachado" title="Tachado (Ctrl+Shift+S)" onClick={() => applyInlineFormat('~~', 'tachado')}>
                    <Strikethrough size={14} />
                  </button>
                  <button type="button" data-kind="icon" aria-label="Destacar" title="Destacar na cor do tema (Ctrl+Shift+H)" onClick={() => applyInlineFormat('==', 'destaque')}>
                    <Highlighter size={14} />
                  </button>
                  <button type="button" data-kind="icon" aria-label="Código" title="Código inline" onClick={() => applyInlineFormat('`', 'código')}>
                    <Code size={14} />
                  </button>
                  <span className="notes-toolbar-sep" aria-hidden="true" />
                  <button type="button" title="Bloco de citação (>)" onClick={() => applyLinePrefix('> ')}>
                    <Quote size={13} />
                    <span>Citação</span>
                  </button>
                  <button type="button" title="Inserir tópico (Shift+Enter continua o tópico na linha abaixo)" onClick={() => insertSnippet('• ')}>
                    <List size={13} />
                    <span>Tópico</span>
                  </button>
                  <button type="button" title="Inserir checklist (Shift+Enter continua o checklist na linha abaixo)" onClick={() => insertSnippet('[ ] ')}>
                    <ListChecks size={13} />
                    <span>Checklist</span>
                  </button>
                  <button
                    type="button"
                    title="Inserir data e hora atual"
                    onClick={() =>
                      insertSnippet(
                        `${new Date().toLocaleDateString('pt-BR')} ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} — `
                      )
                    }
                  >
                    <Clock size={13} />
                    <span>Data e hora</span>
                  </button>
                  <button type="button" title="Inserir linha divisória" onClick={() => insertSnippet('\n---\n')}>
                    <Minus size={13} />
                    <span>Divisor</span>
                  </button>
                </div>
              </div>

              {/* Corpo da Anotação */}
              <div className="notes-content min-w-0 flex-1 flex min-h-0 flex-col" data-mode={editorMode}>
                {editorMode !== 'preview' && (
                  <textarea
                    key={selectedNote.id}
                    ref={noteContentRef}
                    aria-label="Conteúdo da anotação"
                    value={selectedNote.content || ''}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
                        const el = e.currentTarget;
                        const current = selectedNote.content || '';
                        const start = el.selectionStart ?? current.length;
                        const end = el.selectionEnd ?? start;
                        const lineStart = start === 0 ? 0 : current.lastIndexOf('\n', start - 1) + 1;
                        const lineBeforeCaret = current.slice(lineStart, start);
                        const checklistMatch = lineBeforeCaret.match(/^(\s*)\[(?: |x|X)?\](?:\s|$)/);
                        const bulletMatch = lineBeforeCaret.match(/^(\s*)(•|-|\*)(?:\s|$)/);
                        const continuation = checklistMatch
                          ? `${checklistMatch[1]}[ ] `
                          : bulletMatch
                            ? `${bulletMatch[1]}${bulletMatch[2]} `
                            : null;
                        if (continuation) {
                          e.preventDefault();
                          const inserted = '\n' + continuation;
                          const next = current.slice(0, start) + inserted + current.slice(end);
                          const caret = start + inserted.length;
                          recordHistorySnapshot(contentHistoryRef.current, selectedNote.id, current, next, start, end, true);
                          contentSelection.current = { noteId: selectedNote.id, start: caret, end: caret };
                          pendingContentInsertion.current = {
                            noteId: selectedNote.id,
                            el,
                            content: next,
                            start: caret,
                            end: caret,
                            scrollTop: el.scrollTop,
                            scrollLeft: el.scrollLeft,
                          };
                          handleUpdateNote(selectedNote.id, { content: next });
                          return;
                        }
                      }
                      const mod = e.ctrlKey || e.metaKey;
                      if (!mod || e.altKey) return;
                      const k = e.key.toLowerCase();
                      if (k === 'b' && !e.shiftKey) {
                        e.preventDefault();
                        applyInlineFormat('**', 'negrito');
                      } else if (k === 'i' && !e.shiftKey) {
                        e.preventDefault();
                        applyInlineFormat('*', 'itálico');
                      } else if (k === 'h' && e.shiftKey) {
                        e.preventDefault();
                        applyInlineFormat('==', 'destaque');
                      } else if (k === 's' && e.shiftKey) {
                        e.preventDefault();
                        applyInlineFormat('~~', 'tachado');
                      } else if (k === 'z' && !e.shiftKey) {
                        if ((contentHistoryRef.current.get(selectedNote.id)?.past.length ?? 0) > 0) {
                          e.preventDefault();
                          applyContentUndoRedo('undo');
                        }
                      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
                        if ((contentHistoryRef.current.get(selectedNote.id)?.future.length ?? 0) > 0) {
                          e.preventDefault();
                          applyContentUndoRedo('redo');
                        }
                      }
                    }}
                    onChange={(e) => {
                      const prev = selectedNote.content || '';
                      const next = e.target.value;
                      const sel = contentSelection.current?.noteId === selectedNote.id ? contentSelection.current : null;
                      const prevStart = sel ? Math.min(prev.length, sel.start) : Math.max(0, Math.min(prev.length, (e.currentTarget.selectionStart ?? prev.length) - (next.length - prev.length)));
                      const prevEnd = sel ? Math.min(prev.length, sel.end) : prevStart;
                      recordHistorySnapshot(contentHistoryRef.current, selectedNote.id, prev, next, prevStart, prevEnd);
                      rememberContentSelection(e.currentTarget);
                      handleUpdateNote(selectedNote.id, { content: next });
                    }}
                    onSelect={(e) => rememberContentSelection(e.currentTarget)}
                    onFocus={(e) => {
                      rememberContentSelection(e.currentTarget);
                      if (window.matchMedia('(max-width:1023px)').matches) {
                        const target = e.currentTarget;
                        window.setTimeout(() => target.scrollIntoView({ block: 'nearest' }), 180);
                      }
                    }}
                    onBlur={(e) => rememberContentSelection(e.currentTarget)}
                    placeholder="Comece a escrever suas ideias, atas ou rascunhos aqui..."
                    className="w-full flex-1 outline-none resize-none bg-transparent custom-scrollbar"
                  />
                )}
                {editorMode !== 'write' && (
                  <div className="notes-preview-pane flex-1 custom-scrollbar" aria-label="Prévia formatada da anotação">
                    <NoteMarkdownPreview content={selectedNote.content || ''} onToggleChecklistLine={togglePreviewChecklistLine} />
                  </div>
                )}
              </div>

              {/* Rodapé do Documento */}
              <div className="notes-footer border-t flex items-center justify-between text-xs gap-3 flex-shrink-0" style={{ borderColor: 'var(--border-input)' }}>
                <span className="font-medium" style={{ color: 'var(--text-muted)' }}>
                  {selectedWordCount} {selectedWordCount === 1 ? 'palavra' : 'palavras'} · {selectedCharCount} caracteres · Ctrl+B · Ctrl+I · Shift+Enter
                </span>

                <button
                  type="button"
                  onClick={() => confirmDeleteNote(selectedNote.id)}
                  className="px-3 py-1.5 rounded-lg text-[var(--error-text)] hover:bg-red-500/10 font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir Documento</span>
                </button>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-8 gap-4">
              <div className="notes-brand-icon w-14 h-14 rounded-2xl">
                <StickyNote className="w-7 h-7" />
              </div>
              <div className="max-w-xs">
                <h3 className="text-base font-bold tracking-tight">Seu espaço privado de anotações</h3>
                <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  Selecione uma anotação na lista ao lado ou crie um novo documento para começar.
                </p>
              </div>
              <button
                type="button"
                onClick={openNewNoteModal}
                className="px-4 py-2.5 rounded-xl text-white text-xs font-semibold flex items-center gap-2 cursor-pointer hover:brightness-105"
                style={primaryActionStyle}
              >
                <Plus className="w-4 h-4" />
                <span>Criar anotação</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* MODAL: NOVA PASTA */}
      {isFolderModalOpen && (
        <ModalShell
          open
          description={<span className="text-xs font-semibold uppercase tracking-widest text-brand-panel">Organização</span>}
          title="Novo Caderno"
          onClose={() => setIsFolderModalOpen(false)}
          busy={dialogAction.pending}
          footer={
            <div className="flex justify-end gap-3 pt-2">
              <button
                form="modal-form-1"
                type="button"
                onClick={() => setIsFolderModalOpen(false)}
                className="px-5 py-2.5 rounded-xl border text-sm font-medium cursor-pointer hover:bg-[var(--surface-hover)] transition-colors"
                style={{ borderColor: 'var(--border-input)' }}
              >
                Cancelar
              </button>
              <button
                form="modal-form-1"
                type="submit"
                className="px-6 py-2.5 rounded-xl text-white text-sm font-semibold cursor-pointer hover:brightness-105 transition-all"
                style={primaryActionStyle}
              >
                Criar
              </button>
            </div>
          }
        >
          <form
            id="modal-form-1"
            onSubmit={(event) => {
              event.preventDefault();
              void dialogAction.run(() => handleCreateFolder(event));
            }}
            className="p-6 md:p-7 space-y-5"
          >
            <div>
              <label htmlFor="field-1" className="text-xs font-semibold block mb-1.5">
                Nome do Caderno
              </label>
              <input
                id="field-1"
                type="text"
                required
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Ex: Projetos, Atas de Reunião..."
                className="w-full px-3.5 py-3 rounded-xl border text-sm font-medium outline-none focus:border-brand-panel transition-colors"
                style={solidInputStyle}
              />
            </div>
          </form>
        </ModalShell>
      )}

      {/* MODAL: NOVA NOTA */}
      {isNoteModalOpen && (
        <ModalShell
          open
          description={<span className="text-xs font-semibold uppercase tracking-widest text-brand-panel">Rascunho</span>}
          title="Nova Anotação"
          onClose={() => setIsNoteModalOpen(false)}
          busy={dialogAction.pending}
          footer={
            <div className="flex flex-col sm:flex-row justify-end gap-3 pt-4 border-t" style={{ borderColor: 'var(--border-input)' }}>
              <button
                form="modal-form-2"
                type="button"
                onClick={() => setIsNoteModalOpen(false)}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl border text-sm font-semibold cursor-pointer hover:bg-[var(--surface-hover)] transition-colors"
                style={{ borderColor: 'var(--border-input)' }}
              >
                Cancelar
              </button>
              <button
                form="modal-form-2"
                type="submit"
                className="w-full sm:w-auto px-6 py-2.5 rounded-xl text-white text-sm font-semibold cursor-pointer hover:brightness-105 transition-all"
                style={primaryActionStyle}
              >
                Salvar Nota
              </button>
            </div>
          }
        >
          <form
            id="modal-form-2"
            onSubmit={(event) => {
              event.preventDefault();
              void dialogAction.run(() => handleCreateNote(event));
            }}
            className="p-6 md:p-7 overflow-y-auto custom-scrollbar space-y-5"
          >
            <div>
              <label htmlFor="field-2" className="text-xs font-semibold block mb-1.5">
                Título da Nota
              </label>
              <input
                id="field-2"
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Ex: Resumo da Reunião..."
                className="w-full px-3.5 py-3 rounded-xl border text-sm font-medium outline-none focus:border-brand-panel transition-colors"
                style={solidInputStyle}
              />
            </div>

            <div>
              <label htmlFor="field-3" className="text-xs font-semibold block mb-1.5">
                Guardar no Caderno
              </label>
              <select
                id="field-3"
                value={newNoteFolder}
                onChange={(e) => setNewNoteFolder(e.target.value)}
                className="w-full px-3.5 py-3 rounded-xl border text-sm font-medium outline-none cursor-pointer focus:border-brand-panel transition-colors"
                style={solidInputStyle}
              >
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="field-4" className="text-xs font-semibold block mb-1.5">
                Conteúdo (Opcional)
              </label>
              <textarea
                id="field-4"
                rows={4}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="Escreva os detalhes da nota aqui..."
                className="w-full px-3.5 py-3 rounded-xl border text-sm leading-relaxed outline-none resize-none focus:border-brand-panel transition-colors font-medium"
                style={solidInputStyle}
              />
            </div>
          </form>
        </ModalShell>
      )}

      {/* MODAL: CONFIRMAÇÃO DE EXCLUSÃO */}
      {confirmModal.isOpen && (
        <ModalShell
          open
          title={confirmModal.title}
          onClose={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
          destructive
          busy={dialogAction.pending}
          footer={
            <div className="flex flex-col sm:flex-row justify-end gap-3 px-6 py-4 border-t" style={{ borderColor: 'var(--border-input)' }}>
              <button
                type="button"
                onClick={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
                disabled={dialogAction.pending}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl border text-sm font-semibold cursor-pointer hover:bg-[var(--surface-hover)] transition-colors"
                style={{ borderColor: 'var(--border-input)' }}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => dialogAction.run(confirmModal.onConfirm)}
                disabled={dialogAction.pending}
                className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer transition-colors shadow-sm"
              >
                {dialogAction.pending ? 'Excluindo…' : 'Sim, Excluir'}
              </button>
            </div>
          }
        >
          <div className="p-6">
            <p className="text-sm font-medium leading-relaxed text-center" style={{ color: 'var(--text-muted)' }}>
              {confirmModal.message}
            </p>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
