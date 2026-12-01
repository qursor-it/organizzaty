import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { toast } from "sonner";

export interface ImageUploadConfig {
  entityType: string;
  entityId: string;
  clientId?: string;
}

const MAX_CLIENT_BYTES = 50 * 1024 * 1024;

async function uploadImage(
  file: File,
  config: ImageUploadConfig,
): Promise<string | null> {
  if (file.size > MAX_CLIENT_BYTES) {
    toast.error(`"${file.name}" è troppo grande (max 50 MB)`);
    return null;
  }

  const toastId = toast.loading(`Caricamento "${file.name}"…`);
  try {
    const fd = new FormData();
    fd.set("file", file);
    fd.set("entityType", config.entityType);
    fd.set("entityId", config.entityId);
    if (config.clientId) fd.set("clientId", config.clientId);

    const res = await fetch("/api/v1/attachments", { method: "POST", body: fd });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      const msg =
        (body as { error?: { message?: string } } | null)?.error?.message ??
        "Caricamento immagine non riuscito";
      toast.error(msg, { id: toastId });
      return null;
    }
    const json = (await res.json()) as { data: { id: string } };
    toast.success(`"${file.name}" caricato`, { id: toastId });
    return `/api/v1/attachments/${json.data.id}/preview`;
  } catch {
    toast.error("Caricamento immagine non riuscito", { id: toastId });
    return null;
  }
}

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/");
}

export const ImageUploadPlugin = Extension.create<{ imageUpload: ImageUploadConfig | undefined }>({
  name: "imageUpload",

  addOptions() {
    return { imageUpload: undefined };
  },

  addProseMirrorPlugins() {
    const config = this.options.imageUpload;
    if (!config) return [];

    const editor = this.editor;

    return [
      new Plugin({
        key: new PluginKey("imageUpload"),
        props: {
          handlePaste(_, event) {
            const items = (event as ClipboardEvent).clipboardData?.items;
            if (!items) return false;
            const images = Array.from(items).filter(
              (item): item is DataTransferItem =>
                item.kind === "file" && item.type.startsWith("image/"),
            );
            if (images.length === 0) return false;

            event.preventDefault();
            for (const item of images) {
              const file = item.getAsFile();
              if (!file) continue;
              void uploadImage(file, config).then((src) => {
                if (src) editor.chain().focus().setImage({ src }).run();
              });
            }
            return true;
          },

          handleDrop(_, event) {
            const files = (event as DragEvent).dataTransfer?.files;
            if (!files || files.length === 0) return false;
            const images = Array.from(files).filter(isImageFile);
            if (images.length === 0) return false;

            event.preventDefault();
            for (const file of images) {
              void uploadImage(file, config).then((src) => {
                if (src) editor.chain().focus().setImage({ src }).run();
              });
            }
            return true;
          },
        },
      }),
    ];
  },
});

export async function uploadImageFromPicker(
  editor: { chain: () => { focus: () => { setImage: (attrs: { src: string }) => { run: () => void } } } },
  config: ImageUploadConfig,
): Promise<void> {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const src = await uploadImage(file, config);
    if (src) editor.chain().focus().setImage({ src }).run();
  };
  input.click();
}
