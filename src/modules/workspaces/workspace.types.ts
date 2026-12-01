export interface WorkspaceData {
  id: string;
  name: string;
  key: string | null;
  taskCount: number;
  isPrivate: boolean;
  createdById: string;
  sortOrder: number;
  createdAt: Date;
}
