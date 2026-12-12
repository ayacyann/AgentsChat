import { useLayoutEffect, useRef } from "react";
import { history, historyKeymap, standardKeymap } from "@codemirror/commands";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

interface Props {
  label: string;
  initialText: string;
  lineEnding: "\n" | "\r\n";
  line: number | null;
  column: number;
  saving: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
  onUnavailable: (error: unknown) => void;
}

const theme = EditorView.theme({
  "&": { height: "100%" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { overflow: "auto", font: "inherit" },
  ".cm-content": { padding: "12px 16px", caretColor: "currentColor" },
  ".cm-line": { padding: "0" },
});

const accessMode = new Compartment();
const access = (locked: boolean) => [
  EditorState.readOnly.of(locked), EditorView.editable.of(!locked),
  EditorView.contentAttributes.of({ "aria-readonly": String(locked) }),
];

/** Only mounted for a single editing session. The viewport is virtualized,
 * but selection, undo and save always operate on the complete document. */
export function LargeSourceEditor(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>();
  const current = useRef(props);
  current.current = props;

  useLayoutEffect(() => {
    if (!host.current) return;
    const { initialText, lineEnding, line, column, label, saving } = current.current;
    try {
      const view = new EditorView({
        parent: host.current,
        doc: initialText,
        extensions: [
          theme, EditorState.tabSize.of(2), history(), accessMode.of(access(saving)),
          keymap.of([
            { key: "Mod-s", run: () => { if (!current.current.saving) current.current.onSave(); return true; } },
            ...standardKeymap, ...historyKeymap,
          ]),
          EditorView.contentAttributes.of({ "aria-label": label, "aria-multiline": "true" }),
          // A single multi-line insertText can become several DOM mutations
          // in Chromium. Apply it to the document directly so an offscreen
          // line break at the viewport boundary cannot be lost on re-read.
          EditorView.domEventHandlers({
            beforeinput(event, editor) {
              if (event.inputType !== "insertText" || event.isComposing || !event.cancelable
                  || !event.data || !/[\r\n]/.test(event.data)) return false;
              event.preventDefault();
              if (!editor.state.readOnly) {
                editor.dispatch(editor.state.replaceSelection(event.data), { scrollIntoView: true, userEvent: "input.type" });
              }
              return true;
            },
          }),
          EditorView.updateListener.of(update => {
            if (update.docChanged) current.current.onChange(update.state.doc.sliceString(0, undefined, lineEnding));
          }),
        ],
      });
      editor.current = view;
      if (line) {
        const row = view.state.doc.line(Math.min(line, view.state.doc.lines));
        const anchor = Math.min(row.to, row.from + Math.max(0, column - 1));
        view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
        view.focus();
      }
    } catch (reason) {
      current.current.onUnavailable(reason);
    }
    return () => {
      editor.current?.destroy();
      editor.current = undefined;
    };
  }, []);

  useLayoutEffect(() => {
    const view = editor.current;
    if (view && view.state.readOnly !== props.saving) {
      view.dispatch({ effects: accessMode.reconfigure(access(props.saving)) });
    }
  }, [props.saving]);

  return <div ref={host} className="file-preview-editor file-preview-large-editor" />;
}
