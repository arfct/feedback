/** Describe the host page currently visible to the reviewer. */
export interface FeedbackView {
  route: string;
  device: "desktop" | "phone";
  theme: "light" | "dark";
  /** Optional safe same-origin path (including query/hash) for reopening feedback. */
  entry?: string;
}

export class FeedbackStudio extends HTMLElement {
  getView?: () => FeedbackView;
  /** Update the host's real preview and resolve when the new view is ready to capture. */
  setView?: (view: FeedbackView) => void | Promise<void>;
  /** Optional override for hosts that provide their own viewport capture. */
  capture?: () => Promise<Blob | null>;
  open(noteId?: string): Promise<void>;
  close(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    "feedback-studio": FeedbackStudio;
  }
}
