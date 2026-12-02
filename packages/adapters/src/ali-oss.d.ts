declare module 'ali-oss' {
  export default class OssClient {
    constructor(options: {
      endpoint: string;
      region: string;
      bucket: string;
      accessKeyId: string;
      accessKeySecret: string;
      secure: boolean;
      timeout: number;
    });
    put(key: string, data: Buffer, options?: { mime?: string; headers?: Record<string, string> }): Promise<unknown>;
    get(key: string): Promise<{ content: Buffer | ArrayBuffer; res: { headers: Record<string, string | string[] | undefined> } }>;
    delete(key: string): Promise<unknown>;
  }
}
