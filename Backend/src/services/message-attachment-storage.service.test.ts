import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { after, before } from 'node:test';

import { STORAGE_NAMESPACE, resolveStoragePath, storageConfig } from '../config/storage';
import localFileStorage from './local-file-storage.service';
import messageAttachmentStorage, { MAX_ATTACHMENT_BYTES } from './message-attachment-storage.service';
import { BadRequestError, NotFoundError } from '../utils/errors';

before(async () => {
  fs.rmSync(storageConfig.root, { recursive: true, force: true });
  await localFileStorage.ensureReady();
});

after(() => {
  fs.rmSync(storageConfig.root, { recursive: true, force: true });
});

function makeFile(originalname: string, mimetype: string, size = 8): Express.Multer.File {
  return {
    originalname,
    mimetype,
    buffer: Buffer.alloc(size, 65),
  } as Express.Multer.File;
}

test('upload stores attachments privately with sanitized names and unique ids', async () => {
  const first = await messageAttachmentStorage.upload('conv-1', makeFile('Invoice 2026.pdf', 'application/pdf'));
  const second = await messageAttachmentStorage.upload('conv-1', makeFile('Invoice 2026.pdf', 'application/pdf'));

  assert.notEqual(first.id, second.id);
  assert.equal(first.name, 'Invoice-2026.pdf');
  const absolute = resolveStoragePath(STORAGE_NAMESPACE.messageAttachments, first.path);
  assert.equal(fs.statSync(absolute).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(absolute).length, 8);
});

test('upload rejects empty, oversized, dangerous and unsupported files', async () => {
  await assert.rejects(
    () => messageAttachmentStorage.upload('conv-1', makeFile('empty.pdf', 'application/pdf', 0)),
    BadRequestError,
  );
  await assert.rejects(
    () => messageAttachmentStorage.upload('conv-1', makeFile('huge.pdf', 'application/pdf', MAX_ATTACHMENT_BYTES + 1)),
    BadRequestError,
  );
  await assert.rejects(
    () => messageAttachmentStorage.upload('conv-1', makeFile('payload.exe', 'application/octet-stream')),
    /not allowed/,
  );
  await assert.rejects(
    () => messageAttachmentStorage.upload('conv-1', makeFile('script.html', 'text/html')),
    BadRequestError,
  );
});

test('downloadUrl points at the guarded conversation attachment route', () => {
  const url = messageAttachmentStorage.downloadUrl('conv-1', 'att-1');
  assert.equal(url, '/conversations/conv-1/attachments/att-1');
});

test('toResponse never exposes the private storage path', () => {
  const stored = {
    id: 'att-1',
    name: 'photo.png',
    mime: 'image/png',
    size: 12,
    path: 'conv-1/att-1-photo.png',
  };
  const response = messageAttachmentStorage.toResponse('conv-1', stored);
  assert.deepEqual(response, {
    id: 'att-1',
    name: 'photo.png',
    mime: 'image/png',
    size: 12,
    url: '/conversations/conv-1/attachments/att-1',
  });
});

test('open streams stored files inline for images and as downloads for other types', async () => {
  const image = await messageAttachmentStorage.upload('conv-2', makeFile('photo.png', 'image/png'));
  const doc = await messageAttachmentStorage.upload('conv-2', makeFile('archive.zip', 'application/zip'));

  const imageStream = await messageAttachmentStorage.open(image);
  assert.equal(imageStream.inline, true);
  assert.equal(imageStream.size, 8);
  imageStream.stream.destroy();

  const docStream = await messageAttachmentStorage.open(doc);
  assert.equal(docStream.inline, false);
  docStream.stream.destroy();

  await messageAttachmentStorage.remove(image);
  await assert.rejects(() => messageAttachmentStorage.open(image), NotFoundError);
});
