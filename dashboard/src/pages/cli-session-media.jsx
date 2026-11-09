import React, { useContext, useEffect, useState } from "react";
import {
  Copy,
  FileText,
  FolderOpen,
  Maximize2,
  Minimize2,
  Image as ImageIcon,
} from "lucide-react";
import { SessionActionsContext } from "./cli-session-lazy";
import { SessionDialog } from "./cli-session-controls";
import { shortPath } from "./cli-session-tools";
import { copy } from "../lib/copy";

export function PathChip({ path, children, projectRelative = true }) {
  const actions = useContext(SessionActionsContext);
  let local = path;
  try {
    if (path.startsWith("file:")) {
      const url = new URL(path);
      local = decodeURIComponent(url.pathname);
      if (/^\/[A-Z]:/i.test(local)) local = local.slice(1);
    }
  } catch {
    /* An invalid file URL remains copyable as plain text. */
  }
  return (
    <span className="cs-path-chip" title={local}>
      <button
        type="button"
        aria-label={copy("clisessions.copy_file_path", { path: local })}
        onClick={() => actions.onCopy?.(local)}
      >
        <FileText size={12} />
        <span className="truncate">
          {children ||
            shortPath(local, projectRelative ? actions.projectDir : null) ||
            local}
        </span>
      </button>
      <button
        type="button"
        aria-label={copy("clisessions.reveal")}
        disabled={!actions.reveal}
        onClick={() => actions.reveal?.(local)}
      >
        <FolderOpen size={12} />
      </button>
    </span>
  );
}

export function TranscriptImage({ image, index = 0, remote = false }) {
  const actions = useContext(SessionActionsContext);
  const [url, setUrl] = useState(image.dataUrl || null),
    [failed, setFailed] = useState(false),
    [open, setOpen] = useState(false),
    [actual, setActual] = useState(false),
    [copyError, setCopyError] = useState(false);
  const [remoteAllowed, setRemoteAllowed] = useState(false);
  useEffect(() => {
    let alive = true,
      objectUrl;
    if (image.dataUrl) {
      setUrl(image.dataUrl);
      return;
    }
    if (remote) {
      if (remoteAllowed) setUrl(image.url);
      return;
    }
    if (!actions.readImage || (!image.imageRef && !image.path)) return;
    actions
      .readImage(image)
      .then((value) => {
        objectUrl = value;
        if (alive) setUrl(value);
        else URL.revokeObjectURL(value);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    image.dataUrl,
    image.imageRef?.id,
    image.path,
    image.url,
    remote,
    remoteAllowed,
    actions.readImage,
  ]);
  const alt = image.alt || copy("clisessions.image.alt", { count: index + 1 });
  const copyImage = async () => {
    try {
      let blob = await (await fetch(url)).blob();
      if (blob.type !== "image/png") {
        const bitmap = await createImageBitmap(blob);
        try {
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext("2d").drawImage(bitmap, 0, 0);
          blob = await new Promise((resolve, reject) =>
            canvas.toBlob(
              (value) =>
                value
                  ? resolve(value)
                  : reject(new Error("Image copy is unavailable")),
              "image/png",
            ),
          );
        } finally {
          bitmap.close();
        }
      }
      await navigator.clipboard.write([
        new ClipboardItem({ [blob.type]: blob }),
      ]);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  };
  if (remote && !remoteAllowed) {
    return (
      <button
        type="button"
        className="cs-button"
        onClick={() => setRemoteAllowed(true)}
      >
        <ImageIcon size={14} />
        {copy("clisessions.image.load_remote")}
      </button>
    );
  }
  if (!url || failed) {
    return (
      <span className="inline-flex items-center gap-1 text-xs cs-muted">
        <ImageIcon size={13} />
        {copy(
          failed
            ? "clisessions.image.unavailable"
            : image.oversized
              ? "clisessions.image.oversized"
              : "clisessions.loading",
        )}
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        className="mt-2 block max-w-full rounded-lg"
        aria-label={copy("clisessions.image.preview")}
        onClick={() => {
          setOpen(true);
          setActual(false);
        }}
      >
        <img
          src={url}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(true)}
          className="max-h-48 max-w-full rounded-lg"
        />
      </button>
      <SessionDialog
        wide
        open={open}
        title={alt}
        onClose={() => setOpen(false)}
      >
        <div className="mb-2 flex justify-end gap-1">
          <button
            type="button"
            className="cs-icon"
            aria-label={copy(
              actual ? "clisessions.image.fit" : "clisessions.image.actual",
            )}
            onClick={() => setActual(!actual)}
          >
            {actual ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button
            type="button"
            className="cs-icon"
            aria-label={copy("clisessions.image.copy")}
            onClick={() => void copyImage()}
          >
            <Copy size={16} />
          </button>
        </div>
        <div className="max-h-[65vh] overflow-auto">
          <img
            src={url}
            alt={alt}
            className={
              actual
                ? "max-w-none"
                : "mx-auto max-h-[65vh] max-w-full object-contain"
            }
          />
        </div>
        {copyError ? (
          <p role="alert" className="mt-2 cs-danger-text">
            {copy("clisessions.copy_failed")}
          </p>
        ) : null}
      </SessionDialog>
    </>
  );
}
