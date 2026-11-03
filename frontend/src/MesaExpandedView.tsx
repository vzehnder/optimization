import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export function MesaExpandedView({
  title,
  children,
}: {
  title: string;
  children: (expandButton: ReactNode) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.className = "mesa-panel-host";
    return element;
  });
  const slot = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const dialogId = useId();

  useLayoutEffect(() => {
    slot.current?.appendChild(host);
    return () => host.remove();
  }, [host]);

  useLayoutEffect(() => {
    if (!expanded) {
      if (restoreFocus.current) trigger.current?.focus();
      restoreFocus.current = false;
      return;
    }
    const modal = dialog.current!;
    const originalSlot = slot.current!;
    // Move the portal host, keeping the chart's zoom and table state mounted.
    modal.appendChild(host);
    modal.showModal();
    trigger.current?.focus();
    restoreFocus.current = true;
    const restore = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Capture before the chart handles Escape to preserve its selected period.
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
    };
    modal.addEventListener("keydown", restore, true);
    return () => {
      modal.removeEventListener("keydown", restore, true);
      modal.close();
      originalSlot.appendChild(host);
    };
  }, [expanded, host]);

  return (
    <>
      <div ref={slot} className="mesa-panel-slot" />
      <dialog
        ref={dialog}
        id={dialogId}
        className="mesa-expanded-dialog"
        aria-label={`Vista ampliada · ${title}`}
        onCancel={(event) => {
          event.preventDefault();
          setExpanded(false);
        }}
      />
      {createPortal(
        children(
          <button
            ref={trigger}
            type="button"
            className="mesa-expand-button"
            aria-label={`${expanded ? "Restaurar" : "Ampliar"} ${title}`}
            aria-expanded={expanded}
            aria-controls={dialogId}
            aria-haspopup="dialog"
            title={
              expanded ? "Volver a la mesa (Escape)" : "Ampliar esta vista"
            }
            onClick={() => setExpanded(!expanded)}
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path
                d={
                  expanded
                    ? "M1 5h4V1m6 0v4h4M1 11h4v4m6 0v-4h4"
                    : "M5 1H1v4m10-4h4v4M1 11v4h4m6 0h4v-4"
                }
              />
            </svg>
            {expanded ? "Restaurar" : "Ampliar"}
          </button>,
        ),
        host,
      )}
    </>
  );
}
