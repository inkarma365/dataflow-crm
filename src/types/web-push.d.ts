// web-push 4 ships no type declarations (and @types/web-push targets v3's default export).
// Only what src/server/push.ts uses, checked against node_modules/web-push/src.
declare module "web-push" {
  export type PushSubscriptionJson = {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  };

  export type SendResult = { statusCode: number; body: string; headers: Record<string, string> };

  export type RequestOptions = {
    TTL?: number;
    urgency?: "very-low" | "low" | "normal" | "high";
    topic?: string;
    timeout?: number;
    headers?: Record<string, string>;
  };

  export class WebPushError extends Error {
    statusCode: number;
    headers: Record<string, string>;
    body: string;
    endpoint: string;
  }

  export function setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  export function sendNotification(
    subscription: PushSubscriptionJson,
    payload?: string | Buffer | null,
    options?: RequestOptions,
  ): Promise<SendResult>;
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
}
