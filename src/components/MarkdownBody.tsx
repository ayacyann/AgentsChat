import Markdown, { type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

type MarkdownBodyProps = Omit<Options, "remarkPlugins" | "skipHtml"> & {
  className?: string;
};

export function MarkdownBody({ className, ...props }: MarkdownBodyProps) {
  const markdown = <Markdown {...props} remarkPlugins={[remarkGfm]} skipHtml />;
  return className ? <div className={className}>{markdown}</div> : markdown;
}
