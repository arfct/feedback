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

export type FeedbackSent =
  | {
      as: "sender" | "relay";
      issue: string;
      number: number;
      /** The filed issue's title. Relays older than this field omit it. */
      title?: string;
      review?: string;
      screenshot?: "attachment" | "branch" | "missing" | "none";
      reviewLinked?: boolean;
      /** Send and assign only: the login the relay asked GitHub to assign. */
      assignee?: string;
      /** Send and assign only: false when GitHub filed the issue without the assignee. */
      assigned?: boolean;
    }
  | {
      /** Kept by the relay, with no GitHub issue to link. */
      as: "inbox";
      /** Where it went when that isn't the relay's inbox, such as "discord". */
      adapter?: string;
      /** The inbox entry's ID. */
      entry: string;
      /** The per-product report number. */
      number: number;
      title: string;
      screenshot: "stored" | "none";
      issue?: undefined;
    }
  | {
      as: "local";
      review: string;
      issue: string;
      number: number;
      screenshot?: "local" | "none";
    };

export declare class FeedbackWidget extends HTMLElement {
  /** Returns the app's current screen; canvas apps set this. */
  capture: (() => Promise<Blob | null>) | null;
  /** Merged over the default meta (platform, user agent, locale, route, uptime). */
  meta: FeedbackMeta | (() => FeedbackMeta) | null;
  open(): Promise<void>;
  /** Opens GitHub sign-in, for a developer menu when the product's `signIn` setting is false. */
  signIn(): Promise<void>;
  close(): void;
}

/** Compatibility alias for existing embeds. */
export declare class ArtifactFeedback extends FeedbackWidget {}

declare global {
  interface HTMLElementTagNameMap {
    "artifact-feedback": ArtifactFeedback;
    "feedback-widget": FeedbackWidget;
  }
  interface HTMLElementEventMap {
    "feedback-sent": CustomEvent<FeedbackSent>;
  }
}
