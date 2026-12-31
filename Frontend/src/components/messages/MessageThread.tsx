import * as React from 'react';
import {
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
  Image as ImageIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { fetchAuthenticatedBlob, type MessageAttachment, type ThreadMessage } from '@/lib/api';

interface MessageThreadProps {
  messages: ThreadMessage[];
  viewerRole: 'admin' | 'seller';
  sendMessage: (body: string, files?: File[]) => Promise<ThreadMessage>;
  disabled?: boolean;
  title?: string;
  subtitle?: string;
  onRefresh?: () => void;
  refreshing?: boolean;
}

const MESSAGE_MAX_LENGTH = 2000;
const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const EMOJIS = ['😊', '👍', '🙏', '✅', '📦', '📸', '📄', '💬', '🔥', '❤️', '🚚', '💰', '⏰', '❓', '🎉', '🤝'];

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
  disabled = false,
  title,
  subtitle,
  onRefresh,
  refreshing = false,
}) => {
  const [draft, setDraft] = React.useState('');
  const [staged, setStaged] = React.useState<File[]>([]);
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [showEmojis, setShowEmojis] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [blobUrls, setBlobUrls] = React.useState<Record<string, string>>({});
  const [loadingUrls, setLoadingUrls] = React.useState<Record<string, boolean>>({});

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const emojiRef = React.useRef<HTMLDivElement>(null);
  const emojiButtonRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!showEmojis) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        emojiRef.current && !emojiRef.current.contains(target) &&
        emojiButtonRef.current && !emojiButtonRef.current.contains(target)
      ) {
        setShowEmojis(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showEmojis]);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const ownedUrls = React.useRef<string[]>([]);
  const [userScrolled, setUserScrolled] = React.useState(false);
  const [showScrollBottom, setShowScrollBottom] = React.useState(false);

  const SCROLL_NEAR_BOTTOM_PX = 120;

  const isNearBottom = () => {
    const el = scrollRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_NEAR_BOTTOM_PX;
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    setUserScrolled(false);
    setShowScrollBottom(false);
  };

  const handleScroll = () => {
    const near = isNearBottom();
    setUserScrolled(!near);
    setShowScrollBottom(!near);
  };

  React.useEffect(() => {
    return () => {
      for (const url of ownedUrls.current) URL.revokeObjectURL(url);
    };
  }, []);

  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => el.removeEventListener('scroll', handleScroll);
  }, []);

  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!userScrolled || isNearBottom()) {
      el.scrollTop = el.scrollHeight;
      setShowScrollBottom(false);
    } else {
      setShowScrollBottom(true);
    }
  }, [messages, userScrolled]);

  const attachmentUrls = React.useMemo(
    () => [...new Set(messages.flatMap((m) => (m.attachments || []).map((a) => a.url)))],
    [messages],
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
        })
        .catch(() => {
          fetchedUrls.current.delete(url);
        })
        .finally(() => {
          setLoadingUrls((prev) => ({ ...prev, [url]: false }));
        });
    }
  }, [attachmentUrls]);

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

  const handleSend = async () => {
    const body = draft.trim();
    const files = staged;
    if ((!body && files.length === 0) || sending || disabled) return;
    setSending(true);
    setError(null);
    try {
      const sent = await sendMessage(body, files.length ? files : undefined);
      if (sent) {
        setDraft('');
        setStaged([]);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  const canSend = (draft.trim().length > 0 || staged.length > 0) && !sending && !disabled;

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

        {messages.length === 0 ? (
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
          messages.map((message, index) => {
            const isSelf = message.senderRole === viewerRole || message.isOwn === true;
            const previous = messages[index - 1];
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
                    )}
                  >
                    {attachments.length > 0 && (
                      <div className={cn('space-y-2', message.body && 'pb-1')}>
                        {attachments.map((attachment) => {
                          const objectUrl = blobUrls[attachment.url];
                          const loading = loadingUrls[attachment.url];
                          if (isImage(attachment)) {
                            return (
                              <a
                                key={attachment.id}
                                href={objectUrl || undefined}
                                target="_blank"
                                rel="noreferrer"
                                className="block p-1"
                                title={attachment.name}
                              >
                                {objectUrl ? (
                                  <img
                                    src={objectUrl}
                                    alt={attachment.name}
                                    className="max-h-64 max-w-full rounded-xl object-cover"
                                  />
                                ) : (
                                  <div className="h-32 w-48 rounded-xl bg-black/10 flex items-center justify-center gap-2 text-xs">
                                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-4 w-4" />}
                                    <span>{loading ? 'Loading…' : 'Image unavailable'}</span>
                                  </div>
                                )}
                              </a>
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
                      'mt-1 flex items-center gap-1 text-[10px] text-muted-foreground px-1.5',
                    )}
                  >
                    {formatTime(message.createdAt)}
                    {isSelf &&
                      (message.readAt ? (
                        <CheckCheck className="h-3.5 w-3.5 text-primary" aria-label="Read" />
                      ) : (
                        <Check className="h-3 w-3" aria-label="Sent" />
                      ))}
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
            disabled={disabled || sending}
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
            disabled={disabled || sending}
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
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>

        <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground gap-2">
          <span>Enter to send · Shift+Enter for a new line · Drag & drop or attach files (max 10 MB)</span>
          <span className="shrink-0">{draft.length}/{MESSAGE_MAX_LENGTH}</span>
        </div>
      </div>
    </div>
  );
};

export default MessageThread;
