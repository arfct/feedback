// Types for feedback.js. Copy both files into the app together.

export interface FeedbackMeta {
  version?: string;
  build?: string;
  platform?: string;
  osVersion?: string;
  device?: string;
  userAgent?: string;
  locale?: string;
  route?: string;
  uptime?: number | string;
}

export interface FeedbackSent {
  issue: string;
  number: number;
  as: "sender" | "artifact-feedback";
}

export declare class ArtifactFeedback extends HTMLElement {
  /** Returns the app's current screen; canvas apps set this. */
  capture: (() => Promise<Blob | null>) | null;
  /** Merged over the default meta (platform, user agent, locale, route, uptime). */
  meta: FeedbackMeta | (() => FeedbackMeta) | null;
  open(): Promise<void>;
  close(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    "artifact-feedback": ArtifactFeedback;
  }
  interface HTMLElementEventMap {
    "feedback-sent": CustomEvent<FeedbackSent>;
  }
}
