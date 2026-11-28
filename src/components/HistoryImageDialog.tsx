import { useEffect, useRef, useState, useId } from "react";
import { Download, X } from "lucide-react";
import { download } from "../storage";
export function HistoryImageDialog({
  title,
  image,
  filename,
  onClose,
}: {
  title: string;
  image: Blob;
  filename: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(image);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [image]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="history-image-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <div className="history-image-view">
        <header>
          <h2 id={titleId}>{title}</h2>
          <button
            className="history-action"
            onClick={() => download(image, filename)}
          >
            <Download size={14} /> Download PNG
          </button>
          <button
            className="icon-button"
            aria-label="Close bracket image"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </header>
        <div className="history-image-scroll">
          <img src={url || undefined} alt={title} />
        </div>
      </div>
    </dialog>
  );
}
