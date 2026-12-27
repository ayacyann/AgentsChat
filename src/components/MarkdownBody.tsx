import { Children, isValidElement, useState, type ReactNode } from "react";
import Markdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import "./MarkdownBody.css";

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
      <pre>{children}</pre>
    </div>
  );
}

export function MarkdownBody({ className, id, "aria-live": ariaLive, components, ...props }: MarkdownBodyProps) {
  const markdown = (
    <Markdown
      {...props}
      components={{ pre: CodeBlock, ...(components as Components) }}
      remarkPlugins={[remarkGfm]}
      skipHtml
    />
  );
  return className ? <div id={id} className={className} aria-live={ariaLive}>{/* markdown is intentionally wrapped for stable styling */}{markdown}</div> : markdown;
}
