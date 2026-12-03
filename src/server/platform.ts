/**
 * 运行平台抽象：Cloudflare Workers 与 Node(Docker) 分别实现
 */
export type SqlValue = string | number | null | boolean | undefined | Uint8Array;

export interface Stmt {
  sql: string;
  params?: SqlValue[];
}

export interface DB {
  all<T = Record<string, any>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  first<T = Record<string, any>>(sql: string, params?: SqlValue[]): Promise<T | null>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number; lastId: number }>;
  /** 原子批量执行（事务） */
  batch(stmts: Stmt[]): Promise<void>;
}

export interface StoredObject {
  body: ReadableStream | ArrayBuffer | Uint8Array;
  contentType: string;
}

export interface Storage {
  put(key: string, data: ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
}

export interface Platform {
  name: "cloudflare" | "node";
  db: DB;
  storage: Storage;
  sendMail(smtp: SmtpConfig, msg: MailMessage): Promise<void>;
  /** 在请求结束后继续执行的任务（Workers 的 waitUntil） */
  waitUntil(p: Promise<unknown>): void;
  /** 获取客户端真实 IP（各平台可信来源不同，不能直接信任任意请求头） */
  clientIp(c: { req: { header(name: string): string | undefined }; env?: any }): string;
}

export type AppEnv = {
  Variables: {
    platform: Platform;
    adminId: number;
  };
};
