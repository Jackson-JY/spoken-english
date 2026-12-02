/// <reference path="./ali-oss.d.ts" />
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type OssClient from 'ali-oss';

export interface StoredObject {
  buffer: Buffer;
  size: number;
  contentType: string;
}

export interface StorageDriver {
  readonly name: 'local' | 'oss';
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject>;
  delete(key: string): Promise<void>;
}

export class LocalStorageDriver implements StorageDriver {
  readonly name = 'local' as const;
  private readonly root: string;

  constructor(directory: string) {
    this.root = resolve(directory);
  }

  async put(key: string, data: Buffer, _contentType: string): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, data, { mode: 0o600 });
  }

  async get(key: string): Promise<StoredObject> {
    const path = this.pathFor(key);
    const [buffer, metadata] = await Promise.all([readFile(path), stat(path)]);
    return { buffer, size: metadata.size, contentType: contentTypeForKey(key) };
  }

  async delete(key: string): Promise<void> {
    try { await unlink(this.pathFor(key)); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private pathFor(key: string): string {
    if (!key || key.includes('\0')) throw new Error('Invalid storage key');
    const path = resolve(this.root, key);
    if (path !== this.root && !path.startsWith(`${this.root}${sep}`)) throw new Error('Storage key escapes the private root');
    return path;
  }
}

export class OssStorageDriver implements StorageDriver {
  readonly name = 'oss' as const;
  private constructor(private readonly client: OssClient) {}

  static async create(environment: NodeJS.ProcessEnv = process.env): Promise<OssStorageDriver> {
    const endpoint = environment.OSS_ENDPOINT;
    const bucket = environment.OSS_BUCKET;
    const accessKeyId = environment.OSS_ACCESS_KEY;
    const accessKeySecret = environment.OSS_SECRET_KEY;
    if (!endpoint || !bucket || !accessKeyId || !accessKeySecret) {
      throw new Error('OSS storage requires OSS_ENDPOINT, OSS_BUCKET, OSS_ACCESS_KEY and OSS_SECRET_KEY');
    }
    const { default: OSS } = await import('ali-oss');
    const client = new OSS({ endpoint: normalizeOssEndpoint(endpoint), region: regionFromEndpoint(endpoint), bucket, accessKeyId, accessKeySecret, secure: true, timeout: 60000 });
    return new OssStorageDriver(client);
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    assertOssKey(key);
    await this.client.put(key, data, { mime: contentType, headers: { 'Cache-Control': 'private, no-store' } });
  }

  async get(key: string): Promise<StoredObject> {
    assertOssKey(key);
    const result = await this.client.get(key);
    const buffer = Buffer.isBuffer(result.content) ? result.content : Buffer.from(result.content as unknown as ArrayBuffer);
    const contentType = typeof result.res.headers['content-type'] === 'string' ? result.res.headers['content-type'] : contentTypeForKey(key);
    return { buffer, size: buffer.length, contentType };
  }

  async delete(key: string): Promise<void> {
    assertOssKey(key);
    await this.client.delete(key);
  }
}

export async function createStorageDriver(environment: NodeJS.ProcessEnv = process.env): Promise<StorageDriver> {
  const driver = environment.STORAGE_DRIVER || 'local';
  if (driver === 'oss') return OssStorageDriver.create(environment);
  if (driver !== 'local') throw new Error(`Unsupported STORAGE_DRIVER: ${driver}; use local or oss`);
  return new LocalStorageDriver(environment.LOCAL_STORAGE_DIR || './storage');
}

function assertOssKey(key: string): void {
  if (!key || key.startsWith('/') || key.includes('..') || key.includes('\\')) throw new Error('Invalid OSS key');
}

function normalizeOssEndpoint(endpoint: string): string {
  return /^https?:\/\//.test(endpoint) ? endpoint : `https://${endpoint}`;
}

function regionFromEndpoint(endpoint: string): string {
  const match = endpoint.match(/oss-([a-z0-9-]+?)(?:-internal)?\.aliyuncs\.com/);
  return match?.[1] ? `oss-${match[1]}` : 'oss-cn-hangzhou';
}

function contentTypeForKey(key: string): string {
  if (key.endsWith('.wav')) return 'audio/wav';
  if (key.endsWith('.mp4') || key.endsWith('.m4a')) return 'audio/mp4';
  if (key.endsWith('.webm')) return 'audio/webm';
  if (key.endsWith('.ogg')) return 'audio/ogg';
  return 'application/octet-stream';
}
