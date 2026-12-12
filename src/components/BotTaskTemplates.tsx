import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowBendUpLeft, BookmarkSimple, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import {
  fillTaskTemplate, taskTemplateClient, templateFromMessage, templateParameters,
  type BotTaskTemplate, type BotTaskTemplateInput,
} from "../botTaskTemplates";
import type { BotMessage, BotScope } from "../botsClient";
import { useTranslation } from "../useInterfaceLanguage";
import { LocalizedErrorText } from "./LocalizedErrorText";
import "../styles/bot-search-templates.css";

type Props = {
  scope: BotScope;
  source?: BotMessage;
  archived: boolean;
  onUse: (text: string) => void;
  onJump: (id: string) => void;
};

type View = { kind: "list" }
  | { kind: "edit"; draft: BotTaskTemplateInput }
  | { kind: "use"; template: BotTaskTemplate; values: ReadonlyMap<string, string> };

const LIST: View = { kind: "list" };

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function BotTaskTemplates(props: Props) {
  const { scope, source } = props;
  // Changing the scope or opening a different source invalidates an in-flight
  // read and starts the editor with the correct user message.
  return <ScopedTemplates key={JSON.stringify([scope.kind, scope.id, source?.id])} {...props} />;
}

function ScopedTemplates({ scope, source, archived, onUse, onJump }: Props) {
  const t = useTranslation();
  const [view, setView] = useState<View>(() => source?.text.trim() && !archived
    ? { kind: "edit", draft: templateFromMessage(source) }
    : LIST);
  const [items, setItems] = useState<BotTaskTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [removeId, setRemoveId] = useState<string>();
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const mounted = useRef(false);
  const mutation = useRef(false);
  const loadSequence = useRef(0);
  const stableScope = useMemo<BotScope>(() => ({ kind: scope.kind, id: scope.id }), [scope.kind, scope.id]);

  function readTemplates() {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError("");
    void taskTemplateClient.list(stableScope).then(rows => {
      if (sequence === loadSequence.current) setItems(rows);
    }).catch(reason => {
      if (sequence === loadSequence.current) setLoadError(message(reason));
    }).finally(() => {
      if (sequence === loadSequence.current) setLoading(false);
    });
  }

  useEffect(() => {
    mounted.current = true;
    readTemplates();
    return () => {
      mounted.current = false;
      ++loadSequence.current;
    };
  }, [stableScope]);

  function navigate(next: View) {
    setError("");
    setRemoveId(undefined);
    setNotice("");
    setView(next);
  }

  async function perform<T>(write: () => Promise<T>, applied: (value: T) => void) {
    if (mutation.current || loading) return;
    mutation.current = true;
    ++loadSequence.current;
    setPending(true);
    setError("");
    try {
      const value = await write();
      if (mounted.current) applied(value);
    } catch (reason) {
      if (mounted.current) setError(message(reason));
    } finally {
      mutation.current = false;
      if (mounted.current) setPending(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (archived || view.kind !== "edit") return;
    const title = view.draft.title.trim();
    const prompt = view.draft.prompt.trim();
    if (!title || !prompt || Array.from(title).length > 80 || Array.from(prompt).length > 12_000) {
      setError(t("请输入模板名称和任务指令，名称不超过 80 字，指令不超过 12000 字。"));
      return;
    }
    void perform(() => taskTemplateClient.save(stableScope, { ...view.draft, title, prompt }), saved => {
      setItems(rows => [saved, ...rows.filter(item => item.id !== saved.id)]);
      navigate(LIST);
      setNotice(t("模板已保存"));
    });
  }

  function remove(template: BotTaskTemplate) {
    void perform(() => taskTemplateClient.remove(stableScope, template), () => {
      setItems(rows => rows.filter(item => item.id !== template.id));
      setRemoveId(undefined);
      setNotice(t("模板已删除"));
    });
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (archived || view.kind !== "use") return;
    try {
      onUse(fillTaskTemplate(view.template.prompt, view.values));
    } catch (reason) {
      setError(message(reason));
    }
  }

  const parameters = view.kind === "use" ? templateParameters(view.template.prompt) : [];
  const ready = view.kind === "use" && parameters.every(name => Boolean(view.values.get(name)?.trim()));
  let preview: string | undefined;
  let previewError = "";
  if (ready) {
    try {
      preview = fillTaskTemplate(view.template.prompt, view.values);
    } catch (reason) {
      previewError = message(reason);
    }
  }

  return (
    <section className="bot-product-pane bot-task-templates" aria-label={t("任务模板")}>
      {error && <div className="bot-product-error" role="alert"><LocalizedErrorText source={error} /></div>}
      {notice && <p className="bot-product-result-meta" role="status">{notice}</p>}

      {view.kind !== "list" && (
        <button type="button" className="bot-product-link bot-product-back"
          disabled={pending} onClick={() => navigate(LIST)}>
          <ArrowBendUpLeft size={14} aria-hidden="true" />{t("返回模板列表")}
        </button>
      )}

      {view.kind === "edit" && (
        <form className="bot-product-form" onSubmit={save}>
          <h4>{t(view.draft.expectedRevision === undefined ? "收藏任务模板" : "编辑任务模板")}</h4>
          <label>{t("模板名称")}
            <input
              autoFocus required value={view.draft.title} disabled={pending || archived}
              onChange={event => {
                const title = event.target.value;
                setView({ kind: "edit", draft: { ...view.draft, title } });
              }}
            />
          </label>
          <label>{t("任务指令")}
            <textarea
              required rows={7} value={view.draft.prompt} disabled={pending || archived}
              onChange={event => {
                const prompt = event.target.value;
                setView({ kind: "edit", draft: { ...view.draft, prompt } });
              }}
            />
          </label>
          <p className="bot-muted">{t("使用 {{项目}} 这样的占位符，下次使用时再填写。")}</p>
          <div className="bot-product-actions">
            <button type="button" className="btn secondary" disabled={pending} onClick={() => navigate(LIST)}>
              {t("取消")}
            </button>
            <button type="submit" className="btn primary" disabled={pending || loading || archived}>
              {t(pending ? "正在保存…" : "保存模板")}
            </button>
          </div>
        </form>
      )}

      {view.kind === "use" && (
        <form className="bot-product-form" onSubmit={apply}>
          <h4>{view.template.title}</h4>
          {parameters.map((name, index) => (
            <label key={name}>{name}
              <input
                autoFocus={index === 0} required value={view.values.get(name) ?? ""}
                onChange={event => {
                  const values = new Map(view.values);
                  values.set(name, event.target.value);
                  setView({ ...view, values });
                  setError("");
                }}
              />
            </label>
          ))}
          <div className="bot-product-preview">
            <strong>{t("指令预览")}</strong>
            <pre>{preview ?? view.template.prompt}</pre>
            {previewError && <span className="bot-product-error" role="alert"><LocalizedErrorText source={previewError} /></span>}
          </div>
          <p className="bot-muted">{t("填入输入框后，可修改并手动发送。")}</p>
          <div className="bot-product-actions">
            <button type="submit" className="btn primary" disabled={!ready || !preview || archived}>
              {t("填入输入框")}
            </button>
          </div>
        </form>
      )}

      {view.kind === "list" && (
        <>
          <div className="bot-product-row bot-product-toolbar">
            <span>{t("当前会话的任务模板")}</span>
            <button
              type="button" className="btn secondary" disabled={archived || loading || pending}
              onClick={() => navigate({ kind: "edit", draft: { id: crypto.randomUUID(), title: "", prompt: "" } })}
            >
              <Plus size={15} aria-hidden="true" />{t("新建模板")}
            </button>
          </div>
          {archived && <p className="bot-muted">{t("恢复群聊后可以编辑或使用模板。")}</p>}
          {loading && <p className="bot-product-result-meta" role="status">{t("正在读取模板…")}</p>}
          {!loading && !loadError && items.length === 0
            && <p className="bot-product-result-meta">{t("可以收藏聊天里的任务，也可以新建模板。")}</p>}
          <ul className="bot-product-results" aria-label={t("当前会话的任务模板")} aria-busy={loading}>
            {items.map(template => (
              <li key={template.id} className="bot-product-template">
                <span className="bot-product-template-title">
                  <BookmarkSimple size={18} aria-hidden="true" />
                  <strong>{template.title}</strong>
                </span>
                {removeId === template.id ? (
                  <div className="bot-product-confirm">
                    <span>{t("删除这个模板？")}</span>
                    <button type="button" className="btn secondary" disabled={pending}
                      onClick={() => { setRemoveId(undefined); setError(""); }}>{t("取消")}</button>
                    <button type="button" className="btn secondary" disabled={pending || loading}
                      onClick={() => remove(template)}>{t(pending ? "正在删除…" : "确认删除")}</button>
                  </div>
                ) : (
                  <>
                    <p className="bot-product-template-snippet">{template.prompt}</p>
                    <div className="bot-product-actions">
                      {template.sourceMessageId && (
                        <button type="button" className="bot-product-link" disabled={pending}
                          onClick={() => onJump(template.sourceMessageId!)}>{t("原消息")}</button>
                      )}
                      <span className="bot-product-action-spacer" />
                      <button type="button" className="bot-product-icon" disabled={pending || archived}
                        aria-label={t("编辑模板")} title={t("编辑模板")}
                        onClick={() => navigate({
                          kind: "edit",
                          draft: {
                            id: template.id,
                            title: template.title,
                            prompt: template.prompt,
                            sourceMessageId: template.sourceMessageId,
                            expectedRevision: template.revision,
                          },
                        })}
                      ><PencilSimple size={15} aria-hidden="true" /></button>
                      <button type="button" className="bot-product-icon" disabled={pending}
                        aria-label={t("删除模板")} title={t("删除模板")}
                        onClick={() => { setError(""); setNotice(""); setRemoveId(template.id); }}
                      ><Trash size={15} aria-hidden="true" /></button>
                      <button type="button" className="btn secondary" disabled={pending || archived}
                        onClick={() => navigate({ kind: "use", template, values: new Map() })}
                      >{t("用模板")}</button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {loadError && (
        <div className="bot-product-error" role="alert">
          <LocalizedErrorText source={loadError} />
          <button type="button" className="bot-product-link" disabled={loading || pending}
            onClick={readTemplates}>{t("重新读取模板")}</button>
        </div>
      )}
    </section>
  );
}
