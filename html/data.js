(function (global) {
  'use strict';

  var data = {
    meta: {
      brand: 'CrewVela',
      brandZh: '协帆',
      subtitle: '本地 Agent 工作台',
      project: 'AgentsChat',
      version: '0.5.6',
      channel: 'Windows 开发预览版',
      stack: ['React', 'Markdown', 'Tauri'],
      defaultTheme: 'Claude 杏子橙 · 浅色',
      demoNotice: '本地静态演示 · 未连接后端服务，展示数据源自仓库真实能力',
      sourceFiles: ['README.md', 'package.json', 'src/brand.ts', 'src/agents/catalog.ts', 'src/agents/team.ts', 'src/botGroupTasks.ts', 'src/components/Roundtable.tsx']
    },
    stats: [
      { value: '21', unit: '种', label: '本机 CLI 与 API 直连' },
      { value: '15', unit: '种', label: '支持 Magpie 或自定义供应商' },
      { value: '10', unit: '秒', label: '默认心跳检查间隔' },
      { value: '360', unit: '秒', label: '连续无新输出才提醒' },
      { value: '180', unit: '秒', label: '成员主动汇报基准' },
      { value: '1–5', unit: '名', label: '独立审查成员' }
    ],
    categories: [
      { id: 'all', label: '全部' },
      { id: 'collaboration', label: '项目协作' },
      { id: 'review', label: '审查闭环' },
      { id: 'models', label: '模型接入' },
      { id: 'reliability', label: '长任务与可靠性' },
      { id: 'remote', label: '远端项目' }
    ],
    features: [
      {
        id: 'multi-agent',
        title: '多 Agent 项目协作',
        category: 'collaboration',
        tag: '项目协作',
        summary: '主控按项目目标拆分工作，在获准模型池中选择执行者；先核对分工，再看文件差异、测试结果与审查意见，最后确认写入。',
        points: ['主控拆解目标并选择执行者', '核对分工后再执行', '人工确认后写入文件'],
        source: 'README.md'
      },
      {
        id: 'cli-and-api',
        title: '21 种本机 CLI 与 API 直连',
        category: 'models',
        tag: '模型接入',
        summary: '已接入 21 种本机 CLI 和 API 直连，其中 15 种支持由应用指定 Magpie 或自定义供应商。',
        points: ['覆盖 11 个模型家族', '可接入本机 CLI 与 API 直连', '15 种支持 Miagpie 或自定义供应商'],
        source: 'README.md / package.json'
      },
      {
        id: 'draft-review-final',
        title: '起草-审查-定稿三阶段闭环',
        category: 'review',
        tag: '审查闭环',
        summary: '团队按起草、审查、定稿推进；1–5 名独立审查成员看到同一份初稿，不读取彼此建议，只处理文本、不执行工具。',
        points: ['五种固定审查视角', '同一初稿、独立审查', '主控汇总意见后定稿'],
        source: 'src/agents/team.ts'
      },
      {
        id: 'heartbeat',
        title: '长任务心跳与实时输出',
        category: 'reliability',
        tag: '长任务',
        summary: '默认每 10 秒检查一次本机进程或请求；连续 360 秒没有新输出才会提醒；成员主动汇报基准为 180 秒，可按任务规模调整。',
        points: ['提醒或成员汇报填 0 即关闭', '不再按对话耗时终止 CLI 或直连生成', '可手动停止任务'],
        source: 'README.md'
      },
      {
        id: 'live-conversation',
        title: '实时协作对话与公开摘要',
        category: 'collaboration',
        tag: '实时可见',
        summary: '项目顶部的实时协作对话把用户和主控放在右侧，把成员的公开回报、任务状态与最终答复放在左侧。',
        points: ['成员主动汇报只含任务状态、耗时和公开状态', '不读取隐藏思考', '实时预览不写入项目文件'],
        source: 'README.md'
      },
      {
        id: 'ssh-remote',
        title: 'SSH 远端项目协同',
        category: 'remote',
        tag: '远端项目',
        summary: '读取本机 ~/.ssh/config 中的命名 Host，支持项目专用配置与菜单编辑；只保存路径，不传输私钥。',
        points: ['使用 BatchMode 运行', '连接超时 8 秒、保活 30 秒', '兼容 Windows OpenSSH'],
        source: 'README.md'
      },
      {
        id: 'local-settings',
        title: '本机设置与独立开关',
        category: 'reliability',
        tag: '本机设置',
        summary: '心跳检查、成员汇报和提醒可分别设置，填 0 即关闭；设置保存在本机，适用于所有会话和项目。',
        points: ['心跳、汇报、提醒分别可调', '设置只保存在本机', '跨会话和项目生效'],
        source: 'README.md'
      },
      {
        id: 'task-state',
        title: '任务依赖与状态追踪',
        category: 'collaboration',
        tag: '任务状态',
        summary: '圆桌任务包含 open、in_progress、completed 手动状态，并结合 queued、running、waiting_approval、waiting_answer、waiting_action、failed、cancelled、interrupted、unknown 等运行与等待状态。',
        points: ['任务可带负责人、依赖与关联消息', '结果记录来源消息位置', '运行态与等待态由任务系统保存'],
        source: 'src/botGroupTasks.ts'
      }
    ],
    roundtable: {
      title: '多 Agent 圆桌协作演练',
      notice: '本地静态演示 · 未连接后端服务；分步脚本仅用于展示真实协作流程',
      description: '按 起草 → 审查 → 定稿 的真实团队流程演示；审查成员独立查看同一份初稿，不执行工具。',
      actors: [
        { id: 'lead', name: '项目主控', role: '拆解目标、选择执行者、汇总审查' },
        { id: 'author', name: '起草成员', role: '按目标和约束产出初稿' },
        { id: 'reviewer', name: '独立审查成员（1–5 名）', role: '按专属视角审查同一份初稿' },
        { id: 'user', name: '你', role: '核对分工、差异、测试与审查意见，确认写入' }
      ],
      steps: [
        {
          id: 'brief',
          stage: '项目准备',
          tone: 'clay',
          actor: '项目主控',
          status: '待核对分工',
          title: '拆分目标，核对分工',
          summary: '主控按项目目标拆分工作，并在获准模型池中选择执行者；你可以先核对分工，再开始执行。',
          details: ['任务可设置负责人、依赖和关联消息', '先确认分工与依赖关系', '再进入起草阶段'],
          messages: [
            { from: '项目主控', side: 'right', text: '已拆分任务并给出候选执行者，请先核对分工。' },
            { from: '你', side: 'right', text: '分工确认后进入起草。' }
          ],
          note: '演示状态：此处为本地静态脚本，不会真正调用模型。'
        },
        {
          id: 'draft',
          stage: '起草',
          tone: 'blue',
          actor: '起草成员',
          status: '起草中',
          title: '起草成员产出初稿',
          summary: '被选中的起草成员按任务目标产出初稿，作为后续独立审查的共同输入。',
          details: ['只处理文本，不执行工具', '初稿交给全部审查成员', '审查成员看不到彼此建议'],
          messages: [
            { from: '起草成员', side: 'left', text: '初稿已产出，等待独立审查。' }
          ],
          note: '演示状态：起草内容为流程示意，不连接模型。'
        },
        {
          id: 'review',
          stage: '审查',
          tone: 'amber',
          actor: '独立审查成员',
          status: '独立审查中',
          title: '1–5 名成员独立审查同一初稿',
          summary: '审查成员各自拿到同一份初稿，看不到彼此建议；只处理文本，不执行工具。其他成员的回复只作参考材料，不能更改自己的角色。',
          details: ['复核事实和计算，检查需求覆盖。', '找出遗漏的边界条件、错误路径和反例。', '审视方案的可行性、成本与风险。', '从使用者的角度检查清晰度与可操作性。', '以验收人员的视角列出尚未验证的结论。'],
          messages: [
            { from: '独立审查成员', side: 'left', text: '已按各自视角提交审查意见，等待主控汇总。' }
          ],
          note: '演示状态：审查意见为流程示意，展示独立审查规则。'
        },
        {
          id: 'finalize',
          stage: '定稿',
          tone: 'green',
          actor: '项目主控',
          status: '定稿',
          title: '主控汇总意见并定稿',
          summary: '主控汇总审查意见，修订并形成定稿；审查成员的回复只作为参考材料，不会改变各自角色。',
          details: ['合并事实、边界、风险与验收意见', '形成可执行的最终答复', '保留审查与回复记录'],
          messages: [
            { from: '项目主控', side: 'right', text: '审查意见已合并，定稿等待人工确认。' }
          ],
          note: '演示状态：定稿为流程示意，不写入项目文件。'
        },
        {
          id: 'accept',
          stage: '人工确认',
          tone: 'clay',
          actor: '你',
          status: '等待人工确认',
          title: '核对差异与测试，确认写入',
          summary: '先核对分工、文件差异、测试结果和审查意见，再决定是否确认写入；实时预览不写入项目文件。',
          details: ['核对文件差异与测试结果', '查看审查意见与未验证结论', '由你确认后写入'],
          messages: [
            { from: '你', side: 'right', text: '已核对差异和审查意见，确认写入。' }
          ],
          note: '演示状态：确认写入为流程示意，本页面不会修改文件。'
        }
      ]
    },
    lenses: [
      '复核事实和计算，检查需求覆盖。',
      '找出遗漏的边界条件、错误路径和反例。',
      '审视方案的可行性、成本与风险。',
      '从使用者的角度检查清晰度与可操作性。',
      '以验收人员的视角列出尚未验证的结论。'
    ],
    roles: [
      { name: '项目主控', duty: '按项目目标拆分工作，在获准模型池中选择执行者，并汇总审查意见。' },
      { name: '起草成员', duty: '按任务目标与约束产出初稿，供独立审查成员共同查看。' },
      { name: '独立审查成员', duty: '1–5 名，按五种固定视角独立审查同一初稿，不读取彼此建议，不执行工具。' },
      { name: '项目协调器', duty: '根据任务规模自动缩短或延长成员主动汇报的复核间隔。' },
      { name: '你', duty: '核对分工、文件差异、测试结果与审查意见，最后确认写入。' }
    ],
    families: [
      { id: 'deepseek', name: 'DeepSeek', protocol: 'OpenAI Chat Completions', engine: 'dsh', aliases: ['DeepSeek', '深度求索'] },
      { id: 'gpt', name: 'GPT', protocol: 'Codex · OpenAI Responses', engine: 'codex', aliases: ['GPT', 'Codex', 'OpenAI'] },
      { id: 'claude', name: 'Claude', protocol: 'Anthropic Messages', engine: 'claude', aliases: ['Claude', 'Anthropic'] },
      { id: 'gemini', name: 'Gemini', protocol: 'Antigravity / Gemini CLI', engine: 'antigravity', aliases: ['Gemini', 'Antigravity'] },
      { id: 'qwen', name: '千问', protocol: 'Qwen Code', engine: 'qwen', aliases: ['千问', 'Qwen', '通义'] },
      { id: 'glm', name: 'GLM', protocol: '智谱 ZCode', engine: 'zcode', aliases: ['GLM', '智谱', 'Zhipu'] },
      { id: 'kimi', name: 'Kimi', protocol: 'Kimi Code', engine: 'kimi', aliases: ['Kimi', 'Moonshot', '月之暗面'] },
      { id: 'minimax', name: 'MiniMax', protocol: 'MiniMax Agent', engine: 'minimax', aliases: ['MiniMax', '海螺', 'abab', '稀宇'] },
      { id: 'grok', name: 'Grok', protocol: 'Grok', engine: 'grok', aliases: ['Grok', 'xAI'] },
      { id: 'doubao', name: '豆包', protocol: '豆包', engine: 'doubao', aliases: ['豆包', '火山'] },
      { id: 'ernie', name: '文心', protocol: '文心', engine: 'ernie', aliases: ['文心', 'ERNIE', '一言'] }
    ],
    commands: [
      { id: 'install', label: '安装依赖', command: 'npm install', note: '在仓库根目录执行，安装项目依赖。', source: '快速开始' },
      { id: 'dev', label: '浏览器开发预览', command: 'npm run dev', note: 'package.json 的 dev 脚本执行 vite，用于浏览器开发预览。', source: 'package.json' },
      { id: 'start', label: '启动本地服务', command: 'npm start', note: '执行 node scripts/agentschat-server.mjs。', source: 'package.json' }
    ],
    faq: [
      { q: '这个宣传页连接了真实后端吗？', a: '没有。当前页面是本地静态演示，未连接后端服务；3D 物理舞台、圆桌分步演练和命令复制都属于前端交互。展示数据来自仓库文档与源码，真实工作台需按项目指南启动后使用。', source: '本页面 / README.md' },
      { q: 'AgentsChat 是什么？', a: 'AgentsChat 是 CrewVela · 协帆 对应的仓库工程，当前为 Windows 开发预览版 0.5.6，基于 React、Markdown 与 Tauri 构建，定位为本地 Agent 工作台。', source: 'README.md / package.json / src/brand.ts' },
      { q: '支持哪些模型接入？', a: '当前已接入 21 种本机 CLI 和 API 直连，其中 15 种支持由应用指定 Magpie 或自定义供应商。模型家族目录包含 DeepSeek、GPT、Claude、Gemini、千问、GLM、Kimi、MiniMax、Grok、豆包、文心。', source: 'README.md / src/agents/catalog.ts' },
      { q: '独立审查如何保证独立性？', a: '审查阶段可选择 1–5 名成员。每名成员看到同一份初稿，但看不到其他成员的建议；审查成员只处理文本、不执行工具，其他成员的回复只作参考材料，不能更改自己的角色。', source: 'src/agents/team.ts' },
      { q: '长任务会自动按耗时强杀吗？', a: '不会。AgentsChat 不再按对话耗时终止 CLI 或直连生成，也不会因提醒再次发送请求；可以手动停止。默认每 10 秒检查一次，连续 360 秒无新输出才提醒，成员主动汇报基准为 180 秒，相关阈值填 0 即关闭。客户端、网络或供应商仍可能中断任务。', source: 'README.md' },
      { q: '实时预览会写入项目文件吗？', a: '实时预览不写入项目文件。项目协作中先核对分工，再查看文件差异、测试结果和审查意见，最后由你确认写入。', source: 'README.md' },
      { q: 'SSH 远端项目如何处理密钥？', a: '读取本机 ~/.ssh/config 中的命名 Host，支持项目专用配置与菜单编辑；只保存路径，不传输私钥。连接使用 BatchMode，设置 8 秒连接超时与 30 秒保活，并兼容 Windows OpenSSH。', source: 'README.md' },
      { q: '如何开始使用？', a: '先按快速开始命令安装依赖并启动本地开发预览或本地服务，再从应用左侧的「打开项目」进入多 Agent 开发。当前页面只提供命令复制和静态演示，不能代替真实启动。', source: 'README.md / package.json' }
    ],
    notices: {
      demo: '本地静态演示 · 未连接后端服务，展示数据源自仓库真实能力',
      roundtable: '本地静态演示 · 未连接后端服务；分步脚本仅用于展示真实协作流程',
      physics: '3D 舞台为本地前端模拟，不调用模型、不写入项目文件',
      copy: '复制只在当前浏览器内进行'
    }
  };

  if (data.roundtable && data.roundtable.steps && data.roundtable.steps[2]) {
    data.roundtable.steps[2].lenses = data.lenses;
  }

  global.PROMO_DATA = data;
})(typeof window !== 'undefined' ? window : this);
