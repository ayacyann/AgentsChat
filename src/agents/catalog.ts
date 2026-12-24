export const families = {
  deepseek: {
    name: "DeepSeek",
    match: /deepseek|deep-seek|深度求索/i,
    protocol: "OpenAI Chat Completions",
    engine: "dsh",
  },
  gpt: {
    name: "GPT",
    match: /gpt|codex|openai|(?:^|[-_/])(?:astra|sol)(?:$|[-_])/i,
    protocol: "Codex · OpenAI Responses",
    engine: "codex",
  },
  claude: {
    name: "Claude",
    match: /claude|anthropic|sonnet|opus|haiku/i,
    protocol: "Anthropic Messages",
    engine: "claude",
  },
  gemini: {
    name: "Gemini",
    match: /gemini|antigravity|helium|neon/i,
    protocol: "Antigravity / Gemini CLI",
    engine: "antigravity",
  },
  qwen: {
    name: "千问",
    match: /qwen|千问|tongyi/i,
    protocol: "Qwen Code",
    engine: "qwen",
  },
  glm: {
    name: "GLM",
    match: /glm|智谱|zhipu/i,
    protocol: "智谱 ZCode",
    engine: "zcode",
  },
  kimi: {
    name: "Kimi",
    match: /kimi|moonshot|月之暗面/i,
    protocol: "Kimi Code",
    engine: "kimi",
  },
  minimax: {
    name: "MiniMax",
    match: /mini[-_ ]?max|海螺|abab|稀宇/i,
    protocol: "MiniMax Code",
    engine: "minimax",
  },
  grok: {
    name: "Grok",
    match: /grok|xai/i,
    protocol: "Grok Build",
    engine: "grok",
  },
  doubao: {
    name: "豆包",
    match: /doubao|豆包|seed[-_ ]?(?:code|[0-9])/i,
    protocol: "TRAE CLI",
    engine: "trae",
  },
  ernie: {
    name: "文心",
    match: /ernie|文心|baidu/i,
    protocol: "百度 Zulu",
    engine: "zulu",
  },
  mistral: {
    name: "Mistral",
    match: /mistral|mixtral|codestral|devstral|magistral/i,
    protocol: "Mistral Vibe",
    engine: "vibe",
  },
  hunyuan: {
    name: "混元",
    match: /hunyuan|yuanbao|混元|元宝/i,
    protocol: "OpenAI 兼容网关",
    engine: "direct",
  },
  llama: {
    name: "Llama",
    match: /llama|meta-ai/i,
    protocol: "OpenAI 兼容网关",
    engine: "direct",
  },
  gemma: {
    name: "Gemma",
    match: /gemma/i,
    protocol: "OpenAI 兼容网关",
    engine: "direct",
  },
  perplexity: {
    name: "Perplexity",
    match: /perplexity|sonar/i,
    protocol: "Perplexity Computer",
    engine: "perplexity",
  },
} as const;
export type Family = keyof typeof families;
export type Mood =
  | "default"
  | "thinking"
  | "working"
  | "success"
  | "error"
  | "sleep";
export const familyIds = Object.keys(families) as Family[];
export function familyFor(model: string) {
  const parts = model.split("/").reverse();
  for (const part of parts) {
    const id = familyIds.find((k) => families[k].match.test(part));
    if (id) return id;
  }
}
export function defaultName(model: string) {
  const id = model.split("/").pop() || model;
  if (id === "deepseek-v4.1-flash") return "DeepSeek V4.1 Flash";
  if (id === "glm-5.3-flash") return "GLM 5.3 Flash";
  return id;
}
