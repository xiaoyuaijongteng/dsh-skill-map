/**
 * Rule-based skill tagger for dsh-skill-map (Phase 1).
 *
 * The vocabulary is a fixed 10-class list. Inference is deterministic and
 * dependency-free: each class owns keywords, matched against the name (weight 3),
 * description + whenToUse (weight 1 each) and — when provided — the body
 * (weight 0.5). The best class always wins; a second class is added only when it
 * scores at least 60% of the best one. Nothing matched falls back to 其他.
 *
 * Auto tags are stored in the plugin cache; user-edited ("manual") tags live
 * beside them and are never overwritten by this module.
 */

export const TAG_CATEGORIES = [
  '文档处理',
  '前端设计',
  '后端与运维',
  '数据分析',
  '科研检索',
  '内容创作',
  '编码协作',
  '工具集成',
  '安全审计',
  '其他',
]

export const FALLBACK_TAG = '其他'

/** Chinese keywords are matched as substrings; ASCII keywords use token boundaries. */
const KEYWORDS = {
  文档处理: [
    'docx', 'pptx', 'xlsx', 'odt', 'word', 'excel', 'powerpoint', 'slides', 'spreadsheet', 'pdf', 'document',
    'docs', 'office', 'markdown', 'document_render', 'document_convert',
    '文档', '表格', '幻灯片', '演示', '排版', '排版格式', '转换格式',
  ],
  前端设计: [
    'frontend', 'front-end', 'css', 'tailwind', 'html', 'react', 'vue', 'svelte', 'angular', 'ui', 'ux',
    'figma', 'design', 'prototype', 'theme', 'typography', 'animation', 'layout',
    '前端', '设计', '原型', '界面', '样式', '主题', '组件', '动画', '布局', '可视化',
  ],
  后端与运维: [
    'backend', 'server', 'nginx', 'docker', 'kubernetes', 'k8s', 'linux', 'deploy', 'deployment', 'devops',
    'ci', 'cd', 'database', 'postgres', 'mysql', 'redis', 'sql', 'shell', 'port', 'daemon',
    '后端', '服务端', '部署', '运维', '容器', '数据库', '服务器', '终端', '进程', '端口',
  ],
  数据分析: [
    'analytics', 'analysis', 'analyze', 'statistics', 'pandas', 'numpy', 'chart', 'plot', 'dataset', 'etl',
    '数据', '分析', '统计', '图表', '指标', '报表', '清洗',
  ],
  科研检索: [
    'arxiv', 'pubmed', 'paper', 'literature', 'research', 'scholar', 'academic', 'citation', 'doi', 'survey',
    '论文', '文献', '学术', '科研', '检索', '引用', '综述', '实验',
  ],
  内容创作: [
    'writing', 'write', 'copywriting', 'blog', 'article', 'story', 'lyrics', 'song', 'music', 'poem',
    'translation', 'translate', 'podcast', 'image', 'video', 'email',
    '写作', '文案', '歌词', '歌曲', '音乐', '故事', '小说', '翻译', '创作', '播客', '脚本',
    '图片', '视频', '绘画', '生图', '邮件',
  ],
  编码协作: [
    'code', 'coding', 'refactor', 'debug', 'debugging', 'test', 'tests', 'testing', 'git', 'review', 'lint',
    'compile', 'programming', 'developer', 'sdk', 'worktree', 'pull-request',
    '编码', '编程', '代码', '重构', '调试', '测试', '审查', '评审', '合并', '分支', '函数', '依赖',
    '打包', '编译', '开发',
  ],
  工具集成: [
    'mcp', 'plugin', 'integration', 'cli', 'github', 'gitlab', 'notion', 'feishu', 'slack', 'webhook',
    'automation', 'browser', 'cdp', 'api', 'command', 'command-line', 'terminal', 'install', 'config', 'model',
    '插件', '集成', '命令行', '自动化', '浏览器', '连接', '同步', '通知', '接口', '安装', '配置', '快捷键', '模型',
  ],
  安全审计: [
    'security', 'vulnerability', 'audit', 'pentest', 'exploit', 'malware', 'sandbox', 'permission', 'acl',
    'privacy', 'injection', 'credential', 'token', 'risk',
    '安全', '漏洞', '审计', '权限', '沙箱', '渗透', '攻击', '隐私', '防护', '凭据', '隔离', '风险', '审查',
  ],
}

function isAsciiKeyword(keyword) {
  return /^[a-z0-9][a-z0-9/+#._-]*$/.test(keyword)
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Whether `keyword` occurs in `text` (case-insensitive, token-safe for ASCII). */
export function hasKeyword(text, keyword) {
  if (!text) return false
  const haystack = String(text).toLowerCase()
  if (!isAsciiKeyword(keyword)) return haystack.includes(keyword)
  const pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(keyword)}(?:s|es)?(?![a-z0-9])`)
  return pattern.test(haystack)
}

function scoreFields(fields) {
  const scores = new Map()
  for (const [text, weight] of fields) {
    if (!text) continue
    for (const category of TAG_CATEGORIES) {
      if (category === FALLBACK_TAG) continue
      const words = KEYWORDS[category]
      for (const word of words) {
        if (hasKeyword(text, word)) {
          scores.set(category, (scores.get(category) ?? 0) + weight)
        }
      }
    }
  }
  return scores
}

/**
 * Infer tags for one skill from its text fields.
 * @param {{name?: string|null, displayName?: string|null, description?: string|null,
 *          whenToUse?: string|null, body?: string|null}} skill
 * @returns {string[]} stable, de-duplicated tag list; always at least one entry.
 */
export function inferTags(skill = {}) {
  const fields = [
    [skill.name ?? skill.displayName ?? '', 3],
    [skill.description ?? '', 1],
    [skill.whenToUse ?? '', 1],
  ]
  if (skill.body) fields.push([skill.body, 0.5])

  const scores = scoreFields(fields)
  const ranked = [...scores.entries()]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1] || TAG_CATEGORIES.indexOf(a[0]) - TAG_CATEGORIES.indexOf(b[0]))
  if (ranked.length === 0) return [FALLBACK_TAG]

  const [best, bestScore] = ranked[0]
  const tags = [best]
  const second = ranked[1]
  if (second && second[1] >= bestScore * 0.6) tags.push(second[0])
  return tags
}
