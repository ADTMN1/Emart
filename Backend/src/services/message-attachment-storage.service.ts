import path from 'path';
import { randomUUID } from 'crypto';
import { STORAGE_NAMESPACE } from '../config/storage';
import localFileStorage, { StorageError } from './local-file-storage.service';
import { BadRequestError, NotFoundError } from '../utils/errors';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'application/zip',
  'application/x-zip-compressed',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/octet-stream',
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/webm',
  'audio/wav',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.msi', '.dll', '.scr', '.com', '.pif',
  '.js', '.mjs', '.html', '.htm', '.svg', '.php', '.py', '.rb', '.jar',
]);

const INLINE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
  'text/plain',
]);

export interface StoredMessageAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  path: string;
}

export interface MessageAttachmentResponse {
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
}

export interface MessageAttachmentStream {
  stream: ReturnType<typeof localFileStorage.createReadStream>;
  size: number;
  mime: string;
  filename: string;
  inline: boolean;
}

export class MessageAttachmentStorageService {
  private sanitizeFilename(filename: string): string {
    const base = path.basename(filename || '').replace(/[^a-zA-Z0-9._-]/g, '-');
    const cleaned = base.replace(/\.{2,}/g, '.').replace(/-{2,}/g, '-').replace(/^[.-]+/, '');
    return cleaned.slice(0, 120) || 'file';
  }

  private validateFile(file: Express.Multer.File): void {
    if (!file?.buffer || file.buffer.length === 0) {
      throw new BadRequestError('The uploaded file is empty.');
    }
    if (file.buffer.length > MAX_ATTACHMENT_BYTES) {
      throw new BadRequestError(
        `Attachment exceeds the maximum size of ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.`,
      );
    }
    if ((file.originalname || '').includes('\0')) {
      throw new BadRequestError('Invalid attachment filename.');
    }
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (BLOCKED_EXTENSIONS.has(ext)) {
      throw new BadRequestError(`Files with the ${ext} extension are not allowed.`);
    }
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestError('This file type is not allowed. Allowed: images, PDF, Office documents, text, archives, audio and video.');
    }
  }

  async upload(conversationId: string, file: Express.Multer.File): Promise<StoredMessageAttachment> {
    this.validateFile(file);
    const id = randomUUID();
    const filename = this.sanitizeFilename(file.originalname);
    const storagePath = `${conversationId}/${id}-${filename}`;

    try {
      await localFileStorage.write(STORAGE_NAMESPACE.messageAttachments, storagePath, file.buffer);
    } catch (error) {
      console.error('Message attachment upload error:', error);
      if (error instanceof StorageError) {
        throw new BadRequestError('Failed to upload attachment. Please try again.');
      }
      throw error;
    }

    return {
      id,
      name: filename,
      mime: file.mimetype,
      size: file.buffer.length,
      path: storagePath,
    };
  }

  async remove(attachment: Pick<StoredMessageAttachment, 'path'>): Promise<void> {
    await localFileStorage.remove(STORAGE_NAMESPACE.messageAttachments, attachment.path);
  }

  async open(attachment: StoredMessageAttachment): Promise<MessageAttachmentStream> {
    const stats = await localFileStorage.stat(STORAGE_NAMESPACE.messageAttachments, attachment.path);
    if (!stats) {
      throw new NotFoundError('Attachment is no longer available in storage.');
    }
    return {
      stream: localFileStorage.createReadStream(STORAGE_NAMESPACE.messageAttachments, attachment.path),
      size: stats.size,
      mime: attachment.mime,
      filename: attachment.name,
      inline: INLINE_MIME_TYPES.has(attachment.mime),
    };
  }

  toResponse(
    conversationId: string,
    attachment: StoredMessageAttachment,
  ): MessageAttachmentResponse {
    return {
      id: attachment.id,
      name: attachment.name,
      mime: attachment.mime,
      size: attachment.size,
      url: this.downloadUrl(conversationId, attachment.id),
    };
  }

  downloadUrl(conversationId: string, attachmentId: string): string {
    return `/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(attachmentId)}`;
  }
}

export default new MessageAttachmentStorageService();
