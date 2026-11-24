export interface WorkspaceNote {
  id: string; scope: "site"; route: string; entry: string; device: "desktop" | "phone"; theme: "light" | "dark";
  x: number; y: number; text: string; iteration: string; created_at: string; hasSnapshot?: boolean;
  wholePage?: true; w?: number; h?: number; strokes?: { x: number; y: number }[][];
  anchor?: string; anchorX?: number; anchorY?: number; scrollContainer?: string; scrollX?: number; scrollY?: number;
  scrollLeft?: number; scrollTop?: number;
}
export interface WorkspaceDraft {
  id: string; number: number; iteration: string; requestId: string; mode: "combined" | "separate";
  noteIds: string[]; created_at: string; repository?: string; title: string; body: string; githubUrl?: string;
}
export interface Workspace { notes: WorkspaceNote[]; issues: WorkspaceDraft[]; removed: string[] }
export function newWorkspace(): Workspace;
export function workspaceState(store: Workspace, iteration: string, archived?: boolean): {
  notes: (WorkspaceNote & { issueId?: string; githubUrl?: string; snapshotUrl?: string })[];
  issues: Omit<WorkspaceDraft, "requestId">[];
};
export function applyWorkspaceAction(store: Workspace, input: unknown, config: {
  iteration: string; origin: string; repository?: string | null; publish?: (draft: WorkspaceDraft) => Promise<string>;
}): Promise<void>;
export function imageType(bytes: Uint8Array): "image/png" | "image/jpeg" | null;
