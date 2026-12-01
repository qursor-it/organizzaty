// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { READ_ONLY_REASON, ReadOnlyProvider } from "@/components/read-only/read-only-context";

import { TaskDetail, type TaskView } from "./task-detail";

// Action e pannelli pesanti (next-auth, editor collaborativo): fuori scope, mock.
vi.mock("./actions", () => ({
  updateTaskAction: vi.fn(),
  archiveTaskAction: vi.fn(),
  addTimeEntryAction: vi.fn(),
  uploadTaskImageAction: vi.fn(),
  deleteTaskImageAction: vi.fn(),
}));
vi.mock("../../progetti/actions", () => ({ createProjectInlineAction: vi.fn() }));
vi.mock("@/components/editor/rich-field", () => ({
  RichField: (props: { editable?: boolean }) => <div data-testid="rich-field" data-editable={String(props.editable)} />,
}));
vi.mock("@/app/dashboard/_components/comments-section", () => ({
  CommentsSection: (props: { canComment?: boolean }) => <div data-testid="comments" data-can-comment={String(props.canComment)} />,
}));
vi.mock("@/app/dashboard/_components/subtasks-panel", () => ({
  SubtasksPanel: () => <button type="button">Aggiungi subtask</button>,
}));
vi.mock("@/app/dashboard/_components/task-notes-panel", () => ({ TaskNotesPanel: () => null }));
vi.mock("@/app/dashboard/_components/attachment-section", () => ({
  AttachmentSection: (props: { canUpload: boolean; canDelete: boolean }) => (
    <div data-testid="attachments" data-can-upload={String(props.canUpload)} data-can-delete={String(props.canDelete)} />
  ),
}));
vi.mock("@/app/dashboard/_components/task-time-tracking", () => ({ TaskTimeTrackingButton: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);

const TASK: TaskView = {
  id: "t1",
  code: "HUB-1",
  title: "Task di prova",
  description: null,
  status: "todo",
  priority: "medium",
  type: null,
  assignedToId: null,
  clientId: null,
  projectId: null,
  startDate: null,
  dueDate: null,
  estimatedHours: null,
  actualHours: 0,
  workspaceId: null,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
};

function renderDetail(readOnly: boolean) {
  return render(
    <ReadOnlyProvider readOnly={readOnly}>
      <TaskDetail
        task={TASK}
        users={[]}
        workspaces={[]}
        clients={[]}
        projects={[]}
        entries={[]}
        comments={[]}
        subtasks={[]}
        notes={[]}
        attachments={[]}
        canManageAttachments
        currentUserId="u1"
        canDeleteAny={false}
        path="/dashboard/task/HUB-1"
        boardBasePath="/dashboard/kanban"
      />
    </ReadOnlyProvider>,
  );
}

describe("TaskDetail in sola lettura", () => {
  it("titolo, descrizione, allegati, commenti, campi e Elimina sono spenti e la ragione e' visibile", () => {
    renderDetail(true);
    expect((screen.getByLabelText("Titolo") as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.getByTestId("rich-field").dataset.editable).toBe("false");
    expect(screen.getByTestId("attachments").dataset.canUpload).toBe("false");
    expect(screen.getByTestId("attachments").dataset.canDelete).toBe("false");
    expect(screen.getByTestId("comments").dataset.canComment).toBe("false");
    expect((screen.getByLabelText("Scadenza") as HTMLInputElement).matches(":disabled")).toBe(true);
    expect((screen.getByRole("button", { name: "Aggiungi subtask" }) as HTMLButtonElement).matches(":disabled")).toBe(true);
    const del = screen.getByRole("button", { name: "Elimina" }) as HTMLButtonElement;
    expect(del.disabled).toBe(true);
    expect(del.title).toBe(READ_ONLY_REASON);
    expect(screen.getByRole("note").textContent).toBe(READ_ONLY_REASON);
  });

  it("fuori dalla sola lettura tutto resta attivo", () => {
    renderDetail(false);
    expect((screen.getByLabelText("Titolo") as HTMLTextAreaElement).readOnly).toBe(false);
    expect(screen.getByTestId("rich-field").dataset.editable).toBe("true");
    expect(screen.getByTestId("attachments").dataset.canUpload).toBe("true");
    expect((screen.getByLabelText("Scadenza") as HTMLInputElement).matches(":disabled")).toBe(false);
    expect((screen.getByRole("button", { name: "Elimina" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("note")).toBeNull();
  });
});
