import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import { ForbiddenError, NotFoundError, ValidationError } from '../utils/errors';
import { PaginationParams } from '../types';
import NotificationService, { NotificationService as NotificationServiceClass, NotificationType } from './notification.service';
import sellerServiceSingleton from './seller.service';
import messageAttachmentStorage, {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MessageAttachmentResponse,
  StoredMessageAttachment,
} from './message-attachment-storage.service';

export const MESSAGE_MAX_LENGTH = 2000;

interface SellerProfileLike {
  id: string;
  userId: string;
  storeName: string;
  status: string;
}

interface SellerServiceLike {
  requireApprovedSeller: (userId: string) => Promise<SellerProfileLike>;
}

export interface SendMessageInput {
  body?: string;
  files?: Express.Multer.File[];
}

export interface StartConversationInput extends SendMessageInput {
  orderId?: string;
  subject?: string;
}

export class MessageService {
  private prisma: typeof prisma;
  private notifications: NotificationServiceClass;
  private sellerAuth: SellerServiceLike;
  private attachments = messageAttachmentStorage;

  constructor(
    prismaClient: typeof prisma = prisma,
    notificationService: NotificationServiceClass = NotificationService,
    sellerService: SellerServiceLike = sellerServiceSingleton,
  ) {
    this.prisma = prismaClient;
    this.notifications = notificationService;
    this.sellerAuth = sellerService;
  }

  getPrisma() {
    return this.prisma;
  }

  private assertBody(body: unknown, hasAttachments: boolean): string {
    const trimmed = typeof body === 'string' ? body.trim() : '';
    if (!trimmed && !hasAttachments) {
      throw new ValidationError('Message cannot be empty.');
    }
    if (trimmed.length > MESSAGE_MAX_LENGTH) {
      throw new ValidationError(`Message must be at most ${MESSAGE_MAX_LENGTH} characters.`);
    }
    return trimmed;
  }

  private normalizeInput(input: string | SendMessageInput): SendMessageInput {
    return typeof input === 'string' ? { body: input } : input;
  }

  private assertFiles(files?: Express.Multer.File[]): Express.Multer.File[] {
    const list = files || [];
    if (list.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new ValidationError(`You can attach at most ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`);
    }
    return list;
  }

  private async storeAttachments(
    conversationId: string,
    files: Express.Multer.File[],
  ): Promise<StoredMessageAttachment[]> {
    if (files.length === 0) return [];
    const results = await Promise.allSettled(
      files.map((file) => this.attachments.upload(conversationId, file)),
    );
    const stored = results
      .filter((r): r is PromiseFulfilledResult<StoredMessageAttachment> => r.status === 'fulfilled')
      .map((r) => r.value);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
    if (failed) {
      await Promise.all(stored.map((a) => this.attachments.remove(a).catch(() => undefined)));
      throw failed.reason;
    }
    return stored;
  }

  private formatAttachments(
    conversationId: string,
    raw: Prisma.JsonValue | null | undefined,
  ): MessageAttachmentResponse[] {
    if (!Array.isArray(raw)) return [];
    return (raw as unknown as StoredMessageAttachment[])
      .filter((a) => a && typeof a.id === 'string' && typeof a.path === 'string')
      .map((a) => this.attachments.toResponse(conversationId, a));
  }

  private messageData(
    conversationId: string,
    senderUserId: string,
    body: string,
    attachments: StoredMessageAttachment[],
  ) {
    return {
      conversationId,
      senderUserId,
      body,
      ...(attachments.length > 0
        ? { attachments: attachments as unknown as Prisma.InputJsonValue }
        : {}),
    };
  }

  private async touchConversation(conversationId: string) {
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });
  }

  private notificationPreview(body: string, attachments: StoredMessageAttachment[]): string {
    if (body) return body.slice(0, 160);
    if (attachments.length === 1) return `Sent an attachment: ${attachments[0].name}`;
    return `Sent ${attachments.length} attachments`;
  }

  private async resolveOrderSellers(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        items: { select: { product: { select: { sellerId: true } } } },
      },
    });
    if (!order) {
      throw new NotFoundError('Order not found');
    }
    const sellerIds = [...new Set(order.items.map((i) => i.product.sellerId).filter(Boolean))] as string[];
    return { order, sellerIds };
  }

  private async unreadCounts(conversationIds: string[], viewerUserId: string): Promise<Map<string, number>> {
    if (conversationIds.length === 0) {
      return new Map();
    }
    const grouped = await this.prisma.message.groupBy({
      by: ['conversationId'],
      where: {
        conversationId: { in: conversationIds },
        senderUserId: { not: viewerUserId },
        readAt: null,
      },
      _count: { _all: true },
    });
    return new Map(grouped.map((g) => [g.conversationId, g._count._all]));
  }

  private async conversationBundle(conversation: {
    id: string;
    orderId: string | null;
    sellerId: string;
    subject: string | null;
  }) {
    const [order, seller] = await Promise.all([
      conversation.orderId
        ? this.prisma.order.findUnique({
            where: { id: conversation.orderId },
            select: { id: true, orderNumber: true },
          })
        : Promise.resolve(null),
      this.prisma.sellerProfile.findUnique({
        where: { id: conversation.sellerId },
        select: { id: true, storeName: true },
      }),
    ]);
    return {
      conversation: {
        id: conversation.id,
        orderId: conversation.orderId,
        orderNumber: order?.orderNumber ?? conversation.orderId,
        subject: conversation.subject,
        seller: seller ? { id: seller.id, storeName: seller.storeName } : { id: conversation.sellerId, storeName: 'Seller' },
      },
    };
  }

  private async enrichMessages(
    conversation: { id: string; orderId: string | null; sellerId: string; subject?: string | null },
    messages: any[],
    currentUserId?: string,
  ) {
    const senderIds = [...new Set(messages.map((m) => m.senderUserId))] as string[];
    const [order, seller, senders] = await Promise.all([
      conversation.orderId
        ? this.prisma.order.findUnique({
            where: { id: conversation.orderId },
            select: { id: true, orderNumber: true, status: true },
          })
        : Promise.resolve(null),
      this.prisma.sellerProfile.findUnique({
        where: { id: conversation.sellerId },
        select: { id: true, storeName: true, userId: true },
      }),
      senderIds.length > 0
        ? this.prisma.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, role: true } })
        : Promise.resolve([]),
    ]);
    const roleById = new Map(senders.map((u) => [u.id, u.role]));

    return {
      conversation: {
        id: conversation.id,
        orderId: conversation.orderId,
        subject: conversation.subject ?? null,
      },
      order: order ? { id: order.id, orderNumber: order.orderNumber, status: order.status } : null,
      seller: seller ? { id: seller.id, storeName: seller.storeName } : null,
      messages: messages.map((m) => {
        const isAdmin = roleById.get(m.senderUserId) === 'ADMIN';
        return {
          id: m.id,
          body: m.body,
          senderUserId: m.senderUserId,
          senderRole: isAdmin ? 'admin' : 'seller',
          senderName: isAdmin ? 'Marcari23 Admin' : seller?.storeName || 'Seller',
          readAt: m.readAt,
          createdAt: m.createdAt,
          attachments: this.formatAttachments(conversation.id, m.attachments),
          isOwn: currentUserId ? m.senderUserId === currentUserId : undefined,
        };
      }),
    };
  }

  private lastMessagePreview(
    last: { id: string; body: string; senderUserId?: string; sender?: { role: string }; attachments?: Prisma.JsonValue } | null,
    fromSeller: boolean,
  ) {
    if (!last) return null;
    const attachments = this.formatAttachments('', last.attachments);
    return {
      id: last.id,
      body: last.body,
      fromSeller,
      attachmentCount: attachments.length,
      preview: last.body || (attachments.length ? `Sent ${attachments.length} attachment${attachments.length > 1 ? 's' : ''}` : ''),
      createdAt: (last as any).createdAt,
    };
  }

  private async notifyAdmins(
    conversation: { id: string; orderId: string | null },
    storeName: string,
    preview: string,
    messageId: string,
    orderNumber?: string | null,
  ) {
    const admins = await this.prisma.user.findMany({
      where: { role: 'ADMIN' },
      select: { id: true },
    });
    await Promise.all(
      admins.map((admin) =>
        this.notifications.create({
          userId: admin.id,
          type: NotificationType.MESSAGE,
          title: `New message from ${storeName}`,
          body: conversation.orderId
            ? `New message regarding Order ${orderNumber}: ${preview}`
            : preview,
          ...(conversation.orderId ? { orderId: conversation.orderId } : {}),
          conversationId: conversation.id,
          messageId,
        }),
      ),
    );
  }

  // ---------------------------------------------------------------------
  // ADMIN (router-level authorize('ADMIN'))
  // ---------------------------------------------------------------------

  async listOrderConversations(adminUserId: string, orderId: string) {
    const { order, sellerIds } = await this.resolveOrderSellers(orderId);

    const sellers = await this.prisma.sellerProfile.findMany({
      where: { id: { in: sellerIds }, status: 'APPROVED' },
      select: { id: true, storeName: true },
    });

    const conversations = await this.prisma.conversation.findMany({
      where: { orderId },
      include: {
        seller: { select: { id: true, storeName: true, userId: true } },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, body: true, senderUserId: true, createdAt: true, attachments: true },
        },
      },
    });

    const unreadMap = await this.unreadCounts(conversations.map((c) => c.id), adminUserId);

    return {
      order: { id: order.id, orderNumber: order.orderNumber, status: order.status },
      sellers: sellers.map((s) => ({ id: s.id, storeName: s.storeName })),
      conversations: conversations.map((c) => {
        const last = c.messages[0] || null;
        const fromSeller = last ? last.senderUserId === c.seller.userId : false;
        return {
          id: c.id,
          sellerId: c.sellerId,
          seller: { id: c.seller.id, storeName: c.seller.storeName },
          lastMessage: this.lastMessagePreview(last, fromSeller),
          unreadCount: unreadMap.get(c.id) || 0,
        };
      }),
    };
  }

  /** GET /admin/conversations — all seller conversations (direct + order). */
  async listAdminConversations(adminUserId: string, params: PaginationParams = {}) {
    const page = Math.max(1, Math.floor(params.page || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(params.limit || 50)));
    const skip = (page - 1) * limit;

    const [conversations, total] = await Promise.all([
      this.prisma.conversation.findMany({
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
        include: {
          seller: { select: { id: true, storeName: true, userId: true } },
          order: { select: { id: true, orderNumber: true, status: true } },
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, body: true, senderUserId: true, createdAt: true, attachments: true },
          },
        },
      }),
      this.prisma.conversation.count(),
    ]);

    const unreadMap = await this.unreadCounts(conversations.map((c) => c.id), adminUserId);

    return {
      conversations: conversations.map((c) => {
        const last = c.messages[0] || null;
        const fromSeller = last ? last.senderUserId === c.seller.userId : false;
        return {
          id: c.id,
          kind: c.orderId ? 'order' : 'direct',
          orderId: c.orderId,
          orderNumber: c.order?.orderNumber ?? null,
          orderStatus: c.order?.status ?? null,
          subject: c.subject ?? null,
          seller: { id: c.seller.id, storeName: c.seller.storeName },
          updatedAt: c.updatedAt,
          lastMessage: this.lastMessagePreview(last, fromSeller),
          unreadCount: unreadMap.get(c.id) || 0,
        };
      }),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async getOrCreateConversation(orderId: string, sellerId: string) {
    const { sellerIds } = await this.resolveOrderSellers(orderId);
    if (!sellerIds.includes(sellerId)) {
      throw new ForbiddenError('This seller is not associated with the order.');
    }

    const profile = await this.prisma.sellerProfile.findUnique({
      where: { id: sellerId },
      select: { id: true, storeName: true, status: true },
    });
    if (!profile) {
      throw new NotFoundError('Seller not found.');
    }
    if (profile.status !== 'APPROVED') {
      throw new ForbiddenError('Seller account is not active.');
    }

    const existing = await this.prisma.conversation.findUnique({
      where: { orderId_sellerId: { orderId, sellerId } },
    });
    if (existing) {
      return this.conversationBundle(existing);
    }

    try {
      const created = await this.prisma.conversation.create({ data: { orderId, sellerId } });
      return this.conversationBundle(created);
    } catch (err: any) {
      if (err && err.code === 'P2002') {
        const createdElsewhere = await this.prisma.conversation.findUnique({
          where: { orderId_sellerId: { orderId, sellerId } },
        });
        if (createdElsewhere) {
          return this.conversationBundle(createdElsewhere);
        }
      }
      throw err;
    }
  }

  async getAdminConversationMessages(adminUserId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conversation) {
      throw new NotFoundError('Conversation not found.');
    }
    const [messages, unreadMap] = await Promise.all([
      this.prisma.message.findMany({
        where: { conversationId },
        orderBy: { createdAt: 'asc' },
      }),
      this.unreadCounts([conversation.id], adminUserId),
    ]);
    const enriched = await this.enrichMessages(conversation, messages, adminUserId);
    return {
      ...enriched,
      unreadCount: unreadMap.get(conversation.id) || 0,
    };
  }

  async sendAdminMessage(adminUserId: string, conversationId: string, payload: string | SendMessageInput) {
    const input = this.normalizeInput(payload);
    const files = this.assertFiles(input.files);
    const body = this.assertBody(input.body, files.length > 0);
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { order: { select: { orderNumber: true } }, seller: { select: { userId: true, storeName: true } } },
    });
    if (!conversation) {
      throw new NotFoundError('Conversation not found.');
    }

    const attachments = await this.storeAttachments(conversationId, files);
    const message = await this.prisma.message.create({
      data: this.messageData(conversationId, adminUserId, body, attachments),
    });

    const [, , enriched] = await Promise.all([
      this.touchConversation(conversationId),
      this.notifications.create({
        userId: conversation.seller.userId,
        type: NotificationType.MESSAGE,
        title: 'New message from Marcari23 Admin',
        body: conversation.order
          ? `New message regarding Order ${conversation.order.orderNumber}: ${this.notificationPreview(body, attachments)}`
          : this.notificationPreview(body, attachments),
        ...(conversation.orderId ? { orderId: conversation.orderId } : {}),
        conversationId,
        messageId: message.id,
      }),
      this.enrichMessages(conversation, [message], adminUserId),
    ]);
    return enriched.messages[0];
  }

  async markAdminConversationRead(adminUserId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conversation) {
      throw new NotFoundError('Conversation not found.');
    }
    const now = new Date();
    const [result] = await Promise.all([
      this.prisma.message.updateMany({
        where: { conversationId, senderUserId: { not: adminUserId }, readAt: null },
        data: { readAt: now },
      }),
      this.prisma.notification.updateMany({
        where: { userId: adminUserId, type: NotificationType.MESSAGE, conversationId, readAt: null },
        data: { readAt: now },
      }),
    ]);
    return { updated: result.count };
  }

  // ---------------------------------------------------------------------
  // SELLER (authenticated + requireApprovedSeller, ownership from profile)
  // ---------------------------------------------------------------------

  private async requireSellerProfile(userId: string) {
    return this.sellerAuth.requireApprovedSeller(userId);
  }

  /**
   * Seller initiates a direct conversation with Marcari23 admin or starts an
   * order conversation on one of their own orders, sending the first message.
   */
  async sellerStartConversation(userId: string, input: StartConversationInput) {
    const files = this.assertFiles(input.files);
    const body = this.assertBody(input.body, files.length > 0);
    const profile = await this.requireSellerProfile(userId);
    const subject = typeof input.subject === 'string' ? input.subject.trim().slice(0, 120) || null : null;

    let conversation: { id: string; orderId: string | null; sellerId: string; subject: string | null };
    let orderNumber: string | null = null;

    if (input.orderId) {
      const { order, sellerIds } = await this.resolveOrderSellers(input.orderId);
      if (!sellerIds.includes(profile.id)) {
        throw new ForbiddenError('This order does not contain products from your store.');
      }
      orderNumber = order.orderNumber;
      const existing = await this.prisma.conversation.findUnique({
        where: { orderId_sellerId: { orderId: input.orderId, sellerId: profile.id } },
      });
      conversation = existing || await this.prisma.conversation.create({
        data: { orderId: input.orderId, sellerId: profile.id },
      });
    } else {
      conversation = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`direct-conversation:${profile.id}`}))`;
        const existing = await tx.conversation.findFirst({
          where: { sellerId: profile.id, orderId: null },
        });
        if (existing) return existing;
        return tx.conversation.create({
          data: { sellerId: profile.id, subject: subject || 'General inquiry' },
        });
      });
    }

    const attachments = await this.storeAttachments(conversation.id, files);
    const message = await this.prisma.message.create({
      data: this.messageData(conversation.id, userId, body, attachments),
    });

    const [full] = await Promise.all([
      this.prisma.conversation.findUniqueOrThrow({
        where: { id: conversation.id },
        include: { messages: { orderBy: { createdAt: 'asc' } } },
      }),
      this.touchConversation(conversation.id),
      this.notifyAdmins(
        conversation,
        profile.storeName,
        this.notificationPreview(body, attachments),
        message.id,
        orderNumber,
      ),
    ]);
    const enriched = await this.enrichMessages(full, full.messages, userId);
    return {
      ...enriched,
      message,
      unreadCount: 0,
    };
  }

  async listSellerConversations(userId: string, params: PaginationParams = {}) {
    const profile = await this.requireSellerProfile(userId);
    const page = Math.max(1, Math.floor(params.page || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(params.limit || 20)));
    const skip = (page - 1) * limit;

    const [conversations, total] = await Promise.all([
      this.prisma.conversation.findMany({
        where: { sellerId: profile.id },
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
        include: {
          order: { select: { id: true, orderNumber: true, status: true } },
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, body: true, senderUserId: true, createdAt: true, attachments: true },
          },
        },
      }),
      this.prisma.conversation.count({ where: { sellerId: profile.id } }),
    ]);

    const unreadMap = await this.unreadCounts(conversations.map((c) => c.id), profile.userId);

    return {
      conversations: conversations.map((c) => {
        const last = c.messages[0] || null;
        return {
          id: c.id,
          kind: c.orderId ? 'order' : 'direct',
          orderId: c.orderId,
          orderNumber: c.order?.orderNumber ?? null,
          orderStatus: c.order?.status ?? null,
          subject: c.subject ?? null,
          updatedAt: c.updatedAt,
          lastMessage: this.lastMessagePreview(last, last ? last.senderUserId !== profile.userId : false),
          unreadCount: unreadMap.get(c.id) || 0,
        };
      }),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getSellerConversationMessages(userId: string, conversationId: string) {
    const profile = await this.requireSellerProfile(userId);
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, sellerId: profile.id },
    });
    if (!conversation) {
      throw new NotFoundError('Conversation not found.');
    }
    const [messages, unreadMap] = await Promise.all([
      this.prisma.message.findMany({
        where: { conversationId },
        orderBy: { createdAt: 'asc' },
      }),
      this.unreadCounts([conversation.id], userId),
    ]);
    const enriched = await this.enrichMessages(conversation, messages, userId);
    return {
      ...enriched,
      unreadCount: unreadMap.get(conversation.id) || 0,
    };
  }

  async sendSellerReply(userId: string, conversationId: string, payload: string | SendMessageInput) {
    const input = this.normalizeInput(payload);
    const files = this.assertFiles(input.files);
    const body = this.assertBody(input.body, files.length > 0);
    const profile = await this.requireSellerProfile(userId);
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, sellerId: profile.id },
      include: { order: { select: { orderNumber: true } } },
    });
    if (!conversation) {
      throw new NotFoundError('Conversation not found.');
    }

    const attachments = await this.storeAttachments(conversationId, files);
    const message = await this.prisma.message.create({
      data: this.messageData(conversationId, userId, body, attachments),
    });

    const [, , enriched] = await Promise.all([
      this.touchConversation(conversationId),
      this.notifyAdmins(
        conversation,
        profile.storeName,
        this.notificationPreview(body, attachments),
        message.id,
        conversation.order?.orderNumber,
      ),
      this.enrichMessages(conversation, [message], userId),
    ]);
    return enriched.messages[0];
  }

  async markSellerConversationRead(userId: string, conversationId: string) {
    const profile = await this.requireSellerProfile(userId);
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, sellerId: profile.id },
    });
    if (!conversation) {
      throw new NotFoundError('Conversation not found.');
    }
    const now = new Date();
    const [result, byConversation, bySupportConversation] = await Promise.all([
      this.prisma.message.updateMany({
        where: { conversationId, senderUserId: { not: userId }, readAt: null },
        data: { readAt: now },
      }),
      this.prisma.notification.updateMany({
        where: { userId, type: NotificationType.MESSAGE, conversationId, readAt: null },
        data: { readAt: now },
      }),
      this.prisma.notification.updateMany({
        where: { userId, type: NotificationType.MESSAGE, supportConversationId: conversationId, readAt: null },
        data: { readAt: now },
      }),
    ]);

    return {
      updated: result.count,
      notificationsUpdated: byConversation.count + bySupportConversation.count,
    };
  }

  async authorizeAttachmentAccess(userId: string, role: string, conversationId: string, attachmentId: string) {
    let conversation: { id: string; sellerId: string } | null;
    if (role === 'ADMIN') {
      conversation = await this.prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { id: true, sellerId: true },
      });
    } else {
      const profile = await this.requireSellerProfile(userId);
      conversation = await this.prisma.conversation.findFirst({
        where: { id: conversationId, sellerId: profile.id },
        select: { id: true, sellerId: true },
      });
    }
    if (!conversation) {
      throw new NotFoundError('Conversation not found.');
    }

    const messages = await this.prisma.message.findMany({
      where: { conversationId, attachments: { not: Prisma.JsonNull } },
      select: { attachments: true },
    });
    for (const message of messages) {
      const parsed = this.formatAttachments(conversationId, message.attachments);
      const match = parsed.find((a) => a.id === attachmentId);
      if (match) {
        const raw = Array.isArray(message.attachments)
          ? (message.attachments as unknown as StoredMessageAttachment[]).find((a) => a?.id === attachmentId)
          : undefined;
        if (!raw) throw new NotFoundError('Attachment not found.');
        return raw;
      }
    }
    throw new NotFoundError('Attachment not found.');
  }
}

export default new MessageService();
