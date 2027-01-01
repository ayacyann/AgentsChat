import { useCallback, useRef, useState } from "react";
import { Sheet } from "./projects/Theme";

export type ConfirmRequest = {
  title: string;
  message?: string;
  lines?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};

export function ConfirmSheet({
  request,
  onConfirm,
  onCancel,
}: {
  request: ConfirmRequest;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const lines = request.lines ?? (request.message ? request.message.split("\n") : []);
  return (
    <Sheet
      title={request.title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" onClick={onCancel}>
            {request.cancelLabel ?? "取消"}
          </button>
          <button
            type="button"
            className={request.danger ? "danger strong" : "strong"}
            autoFocus
            onClick={onConfirm}
          >
            {request.confirmLabel ?? "确定"}
          </button>
        </>
      }
    >
      <div className="confirm-sheet-body">
        {lines.filter(Boolean).map((line, i) => (
          <p key={i} className={i === 0 ? undefined : "caption"}>
            {line}
          </p>
        ))}
      </div>
    </Sheet>
  );
}

export function useConfirm() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const settle = useCallback((value: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setRequest(null);
    resolve?.(value);
  }, []);

  const confirm = useCallback((next: ConfirmRequest) => {
    if (resolverRef.current) {
      resolverRef.current(false);
    }
    setRequest(next);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  const modal = request ? (
    <ConfirmSheet
      request={request}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  ) : null;

  return { confirm, modal };
}
