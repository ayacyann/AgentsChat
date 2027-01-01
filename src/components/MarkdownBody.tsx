import { Children, isValidElement, memo, useMemo, useState, type ReactNode } from "react";
import Markdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { supportsHighlight, tokenizeCode } from "./codeHighlight";
import "./MarkdownBody.css";
import "./codeHighlight.css";

type MarkdownBodyProps = Omit<Options, "remarkPlugins" | "skipHtml"> & {
  className?: string;
  id?: string;
  "aria-live"?: "off" | "assertive" | "polite";
};

function textContent(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textContent).join("");
  if (isValidElement(node)) return textContent(node.props.children);
  return "";
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const child = Children.toArray(children).find(isValidElement);
  const className = child && isValidElement(child) ? String((child.props as { className?: string }).className || "") : "";
  const match = /language-([^\s]+)/.exec(className);
  const language = match?.[1] || "代码";
  const code = textContent(children).replace(/\n$/, "");
  const highlighted = useMemo(
    () => (supportsHighlight(language) ? tokenizeCode(code, language) : null),
    [code, language],
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="markdown-code-block">
      <div className="markdown-code-head">
        <span>{language}</span>
        <button type="button" onClick={() => void copy()} aria-label={`复制${language}代码`}>
          {copied ? "已复制" : "复制代码"}
        </button>
      </div>
      <pre>
        {highlighted ? (
          <code className={`language-${language}`}>
            {highlighted.map((tok, idx) =>
              tok.kind === "plain" ? tok.value : (
                <span key={idx} className={`tok-${tok.kind}`}>{tok.value}</span>
              ),
            )}
          </code>
        ) : (
          children
        )}
      </pre>
    </div>
  );
}

function SafeLink({ href, children }: { href?: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const safeHref = href && /^https?:\/\//i.test(href) ? href : undefined;
  if (!safeHref) return <span>{children}</span>;
  const onClick = async () => {
    try {
      await navigator.clipboard.writeText(safeHref);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      className="markdown-safe-link"
      title={copied ? "已复制链接" : `点击复制链接：${safeHref}`}
      onClick={() => void onClick()}
    >
      {children}
      {copied ? "（已复制）" : ""}
    </button>
  );
}

const BASE_COMPONENTS: Components = { pre: CodeBlock, a: SafeLink };
const BASE_REMARK_PLUGINS = [remarkGfm];

export const MarkdownBody = memo(function MarkdownBody({ className, id, "aria-live": ariaLive, components, ...props }: MarkdownBodyProps) {
  const mergedComponents = useMemo(
    () => (components ? { ...BASE_COMPONENTS, ...(components as Components) } : BASE_COMPONENTS),
    [components],
  );
  const markdown = (
    <Markdown
      {...props}
      components={mergedComponents}
      remarkPlugins={BASE_REMARK_PLUGINS}
      skipHtml
    />
  );
  return className ? <div id={id} className={className} aria-live={ariaLive}>{/* markdown is intentionally wrapped for stable styling */}{markdown}</div> : markdown;
});
