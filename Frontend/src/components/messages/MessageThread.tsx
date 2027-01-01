import * as React from 'react';
import {
  AlertCircle,
  Check,
  CheckCheck,
  Download,
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Loader2,
  Paperclip,
  RefreshCw,
  Send,
  Smile,
  X,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Image as ImageIcon,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import {
  fetchAuthenticatedBlob,
  type MessageAttachment,
  type ThreadMessage,
} from '@/lib/api';
import { createOptimisticMessage, mergeVisibleMessages } from '@/lib/messageChat';

interface MessageThreadProps {
  messages: ThreadMessage[];
  viewerRole: 'admin' | 'seller';
  sendMessage: (body: string, files?: File[]) => Promise<ThreadMessage>;
  conversationKey?: string;
  loadingMessages?: boolean;
  disabled?: boolean;
  title?: string;
  subtitle?: string;
  onRefresh?: () => void;
  refreshing?: boolean;
}

interface PendingItem {
  tempId: string;
  body: string;
  files: File[];
  message: ThreadMessage;
  failed: boolean;
  error?: string;
}

const MESSAGE_MAX_LENGTH = 2000;
const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const EMOJIS = ['😊', '👍', '🙏', '✅', '📦', '📸', '📄', '💬', '🔥', '❤️', '🚚', '💰', '⏰', '❓', '🎉', '🤝'];
const SCROLL_NEAR_BOTTOM_PX = 120;
const EMPTY_FILES: File[] = [];
const EMPTY_PENDING: PendingItem[] = [];
const EMPTY_SENT: ThreadMessage[] = [];

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

function formatDay(value: string) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isImage(attachment: MessageAttachment) {
  return attachment.mime.startsWith('image/');
}

function AttachmentIcon({ mime }: { mime: string }) {
  if (mime.startsWith('image/')) return <FileImage className="h-5 w-5" />;
  if (mime.startsWith('video/')) return <FileVideo className="h-5 w-5" />;
  if (mime.startsWith('audio/')) return <FileAudio className="h-5 w-5" />;
  if (mime.includes('zip') || mime.includes('compressed')) return <FileArchive className="h-5 w-5" />;
  if (mime.includes('pdf') || mime.startsWith('text/') || mime.includes('word') || mime.includes('excel')) {
    return <FileText className="h-5 w-5" />;
  }
  return <File className="h-5 w-5" />;
}

export const MessageThread: React.FC<MessageThreadProps> = ({
  messages,
  viewerRole,
  sendMessage,
  conversationKey,
  loadingMessages = false,
  disabled = false,
  title,
  subtitle,
  onRefresh,
  refreshing = false,
}) => {
  const convKey = conversationKey || '__default__';

  const [composerByConv, setComposerByConv] = React.useState<
    Record<string, { draft: string; staged: File[] }>
  >({});
  const [pendingByConv, setPendingByConv] = React.useState<Record<string, PendingItem[]>>({});
  const [localSentByConv, setLocalSentByConv] = React.useState<Record<string, ThreadMessage[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [showEmojis, setShowEmojis] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [blobUrls, setBlobUrls] = React.useState<Record<string, string>>({});
  const [loadingUrls, setLoadingUrls] = React.useState<Record<string, boolean>>({});
  const [failedUrls, setFailedUrls] = React.useState<Record<string, boolean>>({});
  const [retryTokens, setRetryTokens] = React.useState<Record<string, number>>({});
  const [showScrollBottom, setShowScrollBottom] = React.useState(false);
  const [activeImageId, setActiveImageId] = React.useState<string | null>(null);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const emojiRef = React.useRef<HTMLDivElement>(null);
  const emojiButtonRef = React.useRef<HTMLButtonElement>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const ownedUrls = React.useRef<string[]>([]);
  const tempBlobUrls = React.useRef<Set<string>>(new Set());
  const userScrolledRef = React.useRef(false);
  const forceScrollBottomRef = React.useRef(false);
  const prevCountRef = React.useRef(0);
  const prevLastIdRef = React.useRef<string | null>(null);
  const queuesRef = React.useRef<Map<string, Promise<unknown>>>(new Map());
  const tempCounterRef = React.useRef(0);

  const composer = composerByConv[convKey];
  const draft = composer?.draft ?? '';
  const staged = composer?.staged ?? EMPTY_FILES;

  const setDraft = React.useCallback(
    (value: string | ((prev: string) => string)) => {
      setComposerByConv((prev) => {
        const current = prev[convKey];
        const nextDraft = typeof value === 'function' ? value(current?.draft ?? '') : value;
        if ((current?.draft ?? '') === nextDraft) return prev;
        return {
          ...prev,
          [convKey]: { draft: nextDraft, staged: current?.staged ?? [] },
        };
      });
    },
    [convKey],
  );

  const setStaged = React.useCallback(
    (value: File[] | ((prev: File[]) => File[])) => {
      setComposerByConv((prev) => {
        const current = prev[convKey];
        const curFiles = current?.staged ?? [];
        const nextFiles = typeof value === 'function' ? value(curFiles) : value;
        if (curFiles === nextFiles) return prev;
        return {
          ...prev,
          [convKey]: { draft: current?.draft ?? '', staged: nextFiles },
        };
      });
    },
    [convKey],
  );

  const pending = pendingByConv[convKey] || EMPTY_PENDING;
  const localSent = localSentByConv[convKey] || EMPTY_SENT;

  const pendingMap = React.useMemo(
    () => new Map(pending.map((item) => [item.tempId, item])),
    [pending],
  );

  const visibleMessages = React.useMemo(
    () =>
      mergeVisibleMessages(
        messages,
        localSent,
        pending.map((item) => item.message),
      ),
    [messages, localSent, pending],
  );

  const scrollToBottom = React.useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    userScrolledRef.current = false;
    setShowScrollBottom(false);
  }, []);

  const isNearBottom = () => {
    const el = scrollRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_NEAR_BOTTOM_PX;
  };

  const handleScroll = React.useCallback(() => {
    const near = isNearBottom();
    userScrolledRef.current = !near;
    setShowScrollBottom(!near);
  }, []);

  React.useEffect(() => {
    if (!showEmojis) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        emojiRef.current &&
        !emojiRef.current.contains(target) &&
        emojiButtonRef.current &&
        !emojiButtonRef.current.contains(target)
      ) {
        setShowEmojis(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showEmojis]);

  React.useEffect(() => {
    const tempSet = tempBlobUrls.current;
    return () => {
      for (const url of ownedUrls.current) URL.revokeObjectURL(url);
      for (const url of tempSet) URL.revokeObjectURL(url);
    };
  }, []);

  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => el.removeEventListener('scroll', handleScroll);
  }, [handleScroll]);

  const lightboxImages = React.useMemo(() => {
    const items: Array<{ attachment: MessageAttachment; objectUrl?: string; loading?: boolean; failed?: boolean }> = [];
    for (const m of visibleMessages) {
      for (const att of m.attachments || []) {
        if (!isImage(att)) continue;
        const isLocalBlob = att.url.startsWith('blob:');
        const objectUrl = isLocalBlob ? att.url : blobUrls[att.url];
        const failed = !objectUrl && !!failedUrls[att.url];
        items.push({
          attachment: att,
          objectUrl,
          loading: !objectUrl && !failed,
          failed,
        });
      }
    }
    return items;
  }, [visibleMessages, blobUrls, loadingUrls, failedUrls]);

  const activeImageIndex = activeImageId
    ? lightboxImages.findIndex((item) => item.attachment.id === activeImageId)
    : -1;
  const currentLightbox = activeImageIndex >= 0 ? lightboxImages[activeImageIndex] : null;
  const lightboxOpen = currentLightbox !== null;

  const closeLightbox = React.useCallback(() => {
    setActiveImageId(null);
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
      textareaRef.current?.focus();
    }
  }, []);

  const showPrevImage = React.useCallback(() => {
    setActiveImageId((cur) => {
      if (!cur || lightboxImages.length <= 1) return cur;
      const idx = lightboxImages.findIndex((item) => item.attachment.id === cur);
      if (idx === -1) return cur;
      const nextIdx = idx === 0 ? lightboxImages.length - 1 : idx - 1;
      return lightboxImages[nextIdx].attachment.id;
    });
  }, [lightboxImages]);

  const showNextImage = React.useCallback(() => {
    setActiveImageId((cur) => {
      if (!cur || lightboxImages.length <= 1) return cur;
      const idx = lightboxImages.findIndex((item) => item.attachment.id === cur);
      if (idx === -1) return cur;
      return lightboxImages[(idx + 1) % lightboxImages.length].attachment.id;
    });
  }, [lightboxImages]);

  const downloadCurrentImage = () => {
    if (!currentLightbox?.objectUrl) return;
    const link = document.createElement('a');
    link.href = currentLightbox.objectUrl;
    link.download = currentLightbox.attachment.name || 'image';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  React.useEffect(() => {
    if (!lightboxOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeLightbox();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        showPrevImage();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        showNextImage();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [lightboxOpen, closeLightbox, showPrevImage, showNextImage]);

  React.useLayoutEffect(() => {
    setShowEmojis(false);
    setError(null);
    setDragging(false);
    setActiveImageId(null);
    userScrolledRef.current = false;
    setShowScrollBottom(false);
    prevCountRef.current = 0;
    prevLastIdRef.current = null;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
      textareaRef.current?.focus();
    }
  }, [convKey]);

  React.useEffect(() => {
    setLocalSentByConv((prev) => {
      const list = prev[convKey];
      if (!list || list.length === 0) return prev;
      const present = new Set(messages.map((m) => m.id));
      const remaining = list.filter((m) => !present.has(m.id));
      if (remaining.length === list.length) return prev;
      return { ...prev, [convKey]: remaining };
    });
  }, [messages, convKey]);

  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const last = visibleMessages[visibleMessages.length - 1];
    const grew =
      visibleMessages.length !== prevCountRef.current ||
      (last?.id ?? null) !== prevLastIdRef.current;
    prevCountRef.current = visibleMessages.length;
    prevLastIdRef.current = last?.id ?? null;

    if (forceScrollBottomRef.current) {
      forceScrollBottomRef.current = false;
      scrollToBottom();
      return;
    }
    if (!grew) return;
    if (!userScrolledRef.current || isNearBottom()) {
      el.scrollTop = el.scrollHeight;
      setShowScrollBottom(false);
    } else {
      setShowScrollBottom(true);
    }
  }, [visibleMessages, scrollToBottom]);

  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [draft]);

  const attachmentUrls = React.useMemo(
    () =>
      [
        ...new Set(
          visibleMessages.flatMap((m) =>
            (m.attachments || []).map((a) => a.url).filter((u) => !u.startsWith('blob:')),
          ),
        ),
      ],
    [visibleMessages],
  );

  const fetchedUrls = React.useRef(new Set<string>());

  React.useEffect(() => {
    for (const url of attachmentUrls) {
      if (fetchedUrls.current.has(url)) continue;
      fetchedUrls.current.add(url);
      setLoadingUrls((prev) => ({ ...prev, [url]: true }));
      fetchAuthenticatedBlob(url)
        .then((blob) => {
          const objectUrl = URL.createObjectURL(blob);
          ownedUrls.current.push(objectUrl);
          setBlobUrls((prev) => ({ ...prev, [url]: objectUrl }));
          setFailedUrls((prev) => {
            if (!prev[url]) return prev;
            const next = { ...prev };
            delete next[url];
            return next;
          });
        })
        .catch(() => {
          fetchedUrls.current.delete(url);
          setFailedUrls((prev) => ({ ...prev, [url]: true }));
        })
        .finally(() => {
          setLoadingUrls((prev) => ({ ...prev, [url]: false }));
        });
    }
  }, [attachmentUrls, retryTokens]);

  const retryAttachment = React.useCallback((url: string) => {
    fetchedUrls.current.delete(url);
    setFailedUrls((prev) => {
      if (!prev[url]) return prev;
      const next = { ...prev };
      delete next[url];
      return next;
    });
    setRetryTokens((prev) => ({ ...prev, [url]: (prev[url] || 0) + 1 }));
  }, []);

  const releaseTempUrls = (item: PendingItem) => {
    for (const att of item.message.attachments || []) {
      if (att.url.startsWith('blob:')) {
        URL.revokeObjectURL(att.url);
        tempBlobUrls.current.delete(att.url);
      }
    }
  };

  const addFiles = (incoming: FileList | File[]) => {
    setError(null);
    const list = Array.from(incoming);
    if (list.length === 0) return;
    if (list.length + staged.length > MAX_FILES) {
      setError(`You can attach up to ${MAX_FILES} files per message.`);
      return;
    }
    for (const file of list) {
      if (file.size > MAX_FILE_BYTES) {
        setError(`"${file.name}" exceeds the 10 MB limit.`);
        return;
      }
    }
    setStaged((prev) => [...prev, ...list]);
  };

  const runSendTask = async (
    targetKey: string,
    item: PendingItem,
    sender: (body: string, files?: File[]) => Promise<ThreadMessage>,
  ) => {
    try {
      const sent = await sender(item.body, item.files.length ? item.files : undefined);
      if (!sent) throw new Error('Message could not be sent');
      const confirmed: ThreadMessage = { ...sent, isOwn: sent.isOwn ?? true };
      setLocalSentByConv((prev) => {
        const list = prev[targetKey] || [];
        if (list.some((m) => m.id === confirmed.id)) return prev;
        return { ...prev, [targetKey]: [...list, confirmed] };
      });
      setPendingByConv((prev) => {
        const list = prev[targetKey] || [];
        if (!list.some((p) => p.tempId === item.tempId)) return prev;
        return { ...prev, [targetKey]: list.filter((p) => p.tempId !== item.tempId) };
      });
      releaseTempUrls(item);
    } catch (err: any) {
      setPendingByConv((prev) => {
        const list = prev[targetKey] || [];
        if (!list.some((p) => p.tempId === item.tempId)) return prev;
        return {
          ...prev,
          [targetKey]: list.map((p) =>
            p.tempId === item.tempId
              ? { ...p, failed: true, error: err?.message || 'Failed to send message' }
              : p,
          ),
        };
      });
    }
  };

  const enqueueSend = (
    targetKey: string,
    item: PendingItem,
    sender: (body: string, files?: File[]) => Promise<ThreadMessage>,
  ) => {
    const prevQueue = queuesRef.current.get(targetKey) || Promise.resolve();
    const nextQueue = prevQueue.then(
      () => runSendTask(targetKey, item, sender),
      () => runSendTask(targetKey, item, sender),
    );
    queuesRef.current.set(targetKey, nextQueue);
  };

  const handleSend = () => {
    const body = draft.trim();
    const files = staged;
    if ((!body && files.length === 0) || disabled) return;

    const sender = sendMessage;
    const targetKey = convKey;
    tempCounterRef.current += 1;
    const tempId = `temp-${Date.now()}-${tempCounterRef.current}`;
    const optimisticMessage = createOptimisticMessage({
      tempId,
      body,
      files,
      viewerRole,
    });
    for (const att of optimisticMessage.attachments || []) {
      if (att.url.startsWith('blob:')) tempBlobUrls.current.add(att.url);
    }
    const item: PendingItem = {
      tempId,
      body,
      files,
      message: optimisticMessage,
      failed: false,
    };

    setDraft('');
    setStaged([]);
    setError(null);
    setPendingByConv((prev) => ({
      ...prev,
      [targetKey]: [...(prev[targetKey] || []), item],
    }));
    forceScrollBottomRef.current = true;
    scrollToBottom();
    textareaRef.current?.focus();

    enqueueSend(targetKey, item, sender);
  };

  const retryPending = (item: PendingItem) => {
    const sender = sendMessage;
    const targetKey = convKey;
    setPendingByConv((prev) => ({
      ...prev,
      [targetKey]: (prev[targetKey] || []).map((p) =>
        p.tempId === item.tempId ? { ...p, failed: false, error: undefined } : p,
      ),
    }));
    forceScrollBottomRef.current = true;
    enqueueSend(targetKey, item, sender);
  };

  const dismissPending = (item: PendingItem) => {
    const targetKey = convKey;
    setPendingByConv((prev) => {
      const list = prev[targetKey] || [];
      if (!list.some((p) => p.tempId === item.tempId)) return prev;
      return { ...prev, [targetKey]: list.filter((p) => p.tempId !== item.tempId) };
    });
    releaseTempUrls(item);
  };

  const canSend = (draft.trim().length > 0 || staged.length > 0) && !disabled;

  return (
    <div className="flex flex-col h-full min-h-[520px] max-h-[calc(100vh-13rem)] rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
      {(title || onRefresh) && (
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-card">
          <span className="h-9 w-9 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-sm shrink-0">
            {(title || 'M').charAt(0).toUpperCase()}
          </span>
          <div className="flex-1 min-w-0">
            {title && <p className="font-semibold text-sm truncate">{title}</p>}
            {subtitle && <p className="text-xs text-muted-foreground truncate">{subtitle}</p>}
          </div>
          {onRefresh && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label="Refresh messages"
              title="Refresh messages"
            >
              <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
            </Button>
          )}
        </div>
      )}

      <div
        ref={scrollRef}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!disabled) addFiles(e.dataTransfer.files);
        }}
        className={cn(
          'relative flex-1 overflow-y-auto p-4 lg:p-6 space-y-3',
          'bg-[radial-gradient(circle_at_1px_1px,hsl(var(--border))_1px,transparent_0)] [background-size:22px_22px]',
          dragging && 'ring-2 ring-primary ring-inset',
        )}
      >
        {dragging && (
          <div className="absolute inset-3 z-20 rounded-xl border-2 border-dashed border-primary bg-primary/10 backdrop-blur-sm flex items-center justify-center pointer-events-none">
            <div className="flex flex-col items-center gap-2 text-primary">
              <Paperclip className="h-8 w-8" />
              <p className="font-semibold text-sm">Drop files to attach</p>
            </div>
          </div>
        )}
        {showScrollBottom && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="absolute bottom-4 right-4 z-30 h-10 w-10 rounded-full bg-primary text-primary-foreground shadow-lg flex items-center justify-center hover:bg-primary/90 transition-colors"
            aria-label="Scroll to bottom"
          >
            <ChevronDown className="h-5 w-5" />
          </button>
        )}

        {visibleMessages.length === 0 && loadingMessages ? (
          <div className="h-full flex items-center justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-16">
            <span className="h-14 w-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-3">
              <Send className="h-6 w-6" />
            </span>
            <p className="font-semibold text-foreground">No messages yet</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-xs">
              Send a message or attach a file to start the conversation with Marcari23.
            </p>
          </div>
        ) : (
          visibleMessages.map((message, index) => {
            const pendingItem = pendingMap.get(message.id);
            const isSelf = message.senderRole === viewerRole || message.isOwn === true;
            const previous = visibleMessages[index - 1];
            const showDay =
              !previous || formatDay(previous.createdAt) !== formatDay(message.createdAt);
            const attachments = message.attachments || [];
            return (
              <React.Fragment key={message.id}>
                {showDay && (
                  <div className="flex justify-center py-2">
                    <span className="rounded-full bg-muted px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-sm">
                      {formatDay(message.createdAt)}
                    </span>
                  </div>
                )}
                <div
                  className={cn(
                    'flex flex-col max-w-[88%] lg:max-w-[70%]',
                    isSelf ? 'items-end ml-auto' : 'items-start mr-auto',
                  )}
                >
                  {!isSelf && (
                    <span className="text-[11px] font-semibold text-muted-foreground mb-1 px-2">
                      {message.senderName}
                    </span>
                  )}
                  <div
                    className={cn(
                      'rounded-2xl shadow-sm overflow-hidden',
                      isSelf
                        ? 'bg-primary text-primary-foreground rounded-br-sm'
                        : 'bg-card text-foreground border border-border rounded-bl-sm',
                      pendingItem?.failed && 'ring-2 ring-destructive/50',
                      pendingItem && !pendingItem.failed && 'opacity-80',
                    )}
                  >
                    {attachments.length > 0 && (
                      <div className={cn('space-y-2', message.body && 'pb-1')}>
                        {attachments.map((attachment) => {
                          const isLocalBlob = attachment.url.startsWith('blob:');
                          const objectUrl = isLocalBlob
                            ? attachment.url
                            : blobUrls[attachment.url];
                          const failed = !objectUrl && !!failedUrls[attachment.url];
                          const loading = !objectUrl && !failed;
                          if (isImage(attachment)) {
                            return (
                              <button
                                key={attachment.id}
                                type="button"
                                onClick={() => {
                                  if (failed) retryAttachment(attachment.url);
                                  setActiveImageId(attachment.id);
                                }}
                                className="group relative block min-w-[180px] max-w-full p-1 text-left rounded-xl cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                title={`View ${attachment.name}`}
                              >
                                {objectUrl ? (
                                  <>
                                    <img
                                      src={objectUrl}
                                      alt={attachment.name}
                                      className="max-h-64 max-w-full rounded-xl object-cover transition-transform duration-200 group-hover:scale-[1.01]"
                                    />
                                    <span className="pointer-events-none absolute bottom-3 right-3 rounded-lg bg-black/55 p-1.5 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100">
                                      <Maximize2 className="h-3.5 w-3.5" />
                                    </span>
                                  </>
                                ) : (
                                  <div className="h-32 w-48 max-w-full rounded-xl bg-black/10 flex flex-col items-center justify-center gap-2 text-xs">
                                    {loading ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                      <RefreshCw className="h-4 w-4" />
                                    )}
                                    <span>{loading ? 'Loading image…' : 'Could not load · Tap to retry'}</span>
                                  </div>
                                )}
                              </button>
                            );
                          }
                          return (
                            <a
                              key={attachment.id}
                              href={objectUrl || undefined}
                              download={attachment.name}
                              className={cn(
                                'flex items-center gap-3 px-3 py-2.5 min-w-[220px] max-w-[320px]',
                                isSelf
                                  ? 'bg-black/10 hover:bg-black/15'
                                  : 'bg-muted/70 hover:bg-muted',
                              )}
                              title={`Download ${attachment.name}`}
                            >
                              <span
                                className={cn(
                                  'h-9 w-9 rounded-lg flex items-center justify-center shrink-0',
                                  isSelf ? 'bg-white/20' : 'bg-primary/10 text-primary',
                                )}
                              >
                                <AttachmentIcon mime={attachment.mime} />
                              </span>
                              <span className="flex-1 min-w-0">
                                <span className="block text-xs font-semibold truncate">{attachment.name}</span>
                                <span className={cn('block text-[10px]', isSelf ? 'opacity-75' : 'text-muted-foreground')}>
                                  {formatBytes(attachment.size)}
                                </span>
                              </span>
                              {objectUrl ? (
                                <Download className="h-4 w-4 shrink-0 opacity-75" />
                              ) : loading ? (
                                <Loader2 className="h-4 w-4 shrink-0 animate-spin opacity-75" />
                              ) : null}
                            </a>
                          );
                        })}
                      </div>
                    )}
                    {message.body && (
                      <div className="px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words">
                        {message.body}
                      </div>
                    )}
                  </div>
                  <span
                    className={cn(
                      'mt-1 flex items-center gap-1.5 text-[10px] text-muted-foreground px-1.5',
                    )}
                  >
                    {pendingItem?.failed ? (
                      <>
                        <AlertCircle className="h-3 w-3 text-destructive" aria-label="Failed to send" />
                        <span className="text-destructive" title={pendingItem.error}>
                          Not sent
                        </span>
                        <button
                          type="button"
                          onClick={() => retryPending(pendingItem)}
                          className="font-semibold text-primary hover:underline"
                        >
                          Retry
                        </button>
                        <button
                          type="button"
                          onClick={() => dismissPending(pendingItem)}
                          className="hover:text-destructive"
                          aria-label="Discard message"
                          title="Discard message"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </>
                    ) : pendingItem ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" aria-label="Sending" />
                        <span>Sending…</span>
                      </>
                    ) : (
                      <>
                        {formatTime(message.createdAt)}
                        {isSelf &&
                          (message.readAt ? (
                            <CheckCheck className="h-3.5 w-3.5 text-primary" aria-label="Read" />
                          ) : (
                            <Check className="h-3 w-3" aria-label="Sent" />
                          ))}
                      </>
                    )}
                  </span>
                </div>
              </React.Fragment>
            );
          })
        )}
      </div>

      <div className="border-t border-border bg-card p-3 lg:p-4">
        {error && (
          <p className="mb-2 text-xs text-destructive flex items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
              <X className="h-3.5 w-3.5" />
            </button>
          </p>
        )}

        {staged.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-2">
            {staged.map((file, index) => (
              <span
                key={`${file.name}-${index}`}
                className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/60 px-2.5 py-1.5 text-xs max-w-[220px]"
              >
                <AttachmentIcon mime={file.type} />
                <span className="truncate font-medium">{file.name}</span>
                <span className="text-muted-foreground shrink-0">{formatBytes(file.size)}</span>
                <button
                  type="button"
                  onClick={() => setStaged((prev) => prev.filter((_, i) => i !== index))}
                  className="text-muted-foreground hover:text-destructive shrink-0"
                  aria-label={`Remove ${file.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-10 w-10 shrink-0"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach file"
            title="Attach images or files"
          >
            <Paperclip className="h-5 w-5" />
          </Button>

          <div className="relative flex-1">
            {showEmojis && (
              <div ref={emojiRef} className="absolute bottom-full left-0 mb-2 z-30 grid grid-cols-8 gap-1 rounded-xl border border-border bg-card p-2 shadow-lg">
                {EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="h-7 w-7 rounded-md hover:bg-muted text-base leading-none"
                    onClick={() => {
                      setDraft((prev) => prev + emoji);
                      setShowEmojis(false);
                      textareaRef.current?.focus();
                    }}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={textareaRef}
              value={draft}
              disabled={disabled}
              onChange={(e) => setDraft(e.target.value.slice(0, MESSAGE_MAX_LENGTH))}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files || []);
                if (files.length > 0) {
                  e.preventDefault();
                  addFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              rows={1}
              placeholder={disabled ? 'Messaging is unavailable' : 'Write a message or attach a file…'}
              className="w-full resize-none rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/30 disabled:opacity-60 max-h-32"
            />
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-10 w-10 shrink-0"
            ref={emojiButtonRef}
            disabled={disabled}
            onClick={() => setShowEmojis((prev) => !prev)}
            aria-label="Insert emoji"
            title="Emoji"
          >
            <Smile className="h-5 w-5" />
          </Button>

          <Button
            type="button"
            size="icon"
            className="h-10 w-10 shrink-0 rounded-xl"
            disabled={!canSend}
            onClick={handleSend}
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>

        <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground gap-2">
          <span>Enter to send · Shift+Enter for a new line · Drag & drop or attach files (max 10 MB)</span>
          <span className="shrink-0">{draft.length}/{MESSAGE_MAX_LENGTH}</span>
        </div>
      </div>

      {lightboxOpen && currentLightbox && typeof document !== 'undefined'
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={currentLightbox.attachment.name || 'Image preview'}
              className="fixed inset-0 z-[200] flex flex-col bg-black/90 backdrop-blur-sm animate-fade-in select-none"
              onClick={closeLightbox}
            >
              <div
                className="flex items-center justify-between gap-4 px-4 sm:px-6 py-3.5 text-white"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="min-w-0 flex items-center gap-3">
                  <p className="text-sm font-medium truncate max-w-[45vw] sm:max-w-md">
                    {currentLightbox.attachment.name || 'Image'}
                  </p>
                  {lightboxImages.length > 1 && (
                    <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-medium tabular-nums">
                      {activeImageIndex + 1} / {lightboxImages.length}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={downloadCurrentImage}
                    disabled={!currentLightbox.objectUrl}
                    className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white/90 hover:bg-white/15 hover:text-white transition-colors disabled:opacity-40"
                    title="Download image"
                  >
                    <Download className="h-4 w-4" />
                    <span className="hidden sm:inline">Download</span>
                  </button>
                  <button
                    type="button"
                    onClick={closeLightbox}
                    autoFocus
                    className="rounded-xl p-2 text-white/90 hover:bg-white/15 hover:text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                    aria-label="Close preview"
                    title="Close (Esc)"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              <div className="relative flex-1 min-h-0 flex items-center justify-center px-4 pb-4 sm:px-16">
                {lightboxImages.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      showPrevImage();
                    }}
                    className="absolute left-3 sm:left-5 z-10 rounded-full bg-white/10 hover:bg-white/25 p-2.5 text-white transition-colors backdrop-blur-sm"
                    aria-label="Previous image"
                    title="Previous (←)"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                )}

                {currentLightbox.objectUrl ? (
                  <img
                    key={currentLightbox.attachment.id}
                    src={currentLightbox.objectUrl}
                    alt={currentLightbox.attachment.name}
                    onClick={(e) => e.stopPropagation()}
                    className="max-h-full max-w-full object-contain rounded-lg shadow-2xl cursor-default"
                  />
                ) : (
                  <div
                    className="flex flex-col items-center gap-3 text-white/80 text-sm"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {currentLightbox.failed ? (
                      <>
                        <ImageIcon className="h-8 w-8" />
                        <span>Could not load this image</span>
                        <button
                          type="button"
                          onClick={() => retryAttachment(currentLightbox.attachment.url)}
                          className="inline-flex items-center gap-2 rounded-xl bg-white/15 hover:bg-white/25 px-4 py-2 text-xs font-semibold text-white transition-colors"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Retry
                        </button>
                      </>
                    ) : (
                      <>
                        <Loader2 className="h-8 w-8 animate-spin" />
                        <span>Loading image…</span>
                      </>
                    )}
                  </div>
                )}

                {lightboxImages.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      showNextImage();
                    }}
                    className="absolute right-3 sm:right-5 z-10 rounded-full bg-white/10 hover:bg-white/25 p-2.5 text-white transition-colors backdrop-blur-sm"
                    aria-label="Next image"
                    title="Next (→)"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                )}
              </div>

              <div className="pb-4 text-center text-xs text-white/50">
                {lightboxImages.length > 1 ? '← → to browse · Esc to close' : 'Click outside or press Esc to close'}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
};

export default MessageThread;
