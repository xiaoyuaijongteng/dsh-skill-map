# dsh-skill-map

列出 DeepSeek Harness 在磁盘上能找到的 **所有 skill**，按发现根目录与优先级 `rank` 分组，并指出哪一份真正生效。

它回答三个问题：

- 每个根目录里到底有哪些 skill、描述是什么；
- 同名 skill 谁遮蔽谁，胜出者在哪；
- 哪些条目格式不合规被丢弃，原因是什么。

点开任意一行还能看到它的完整说明与 SKILL.md 原文，给技能改标签，让模型生成一份可手改的「精简版」，以及**直接编辑 SKILL.md**——每次保存或恢复都会先把旧内容快照到插件数据目录，可在面板里查看历史、对比当前与恢复。

三种用法：侧栏面板（DSH Web）、`skill_map` 工具（会话里）、CLI（终端）。

> 当前版本 **0.6.0**（Phase 5 打磨：UI 优化 + 配套插件检测），要求 DSH `^0.3.0-rc.2`（已在 0.3.0-rc.2 实机验证）。

## 面板

左侧栏底部的「技能」图标打开全量清单：

| 区域 | 内容 |
| --- | --- |
| 顶部（固定） | 第一行：`技能总览` + 版本徽标 + 统计（带色点的 生效 / 被遮蔽 / 无效 / 目录数 + 「更新于 HH:MM:SS」）；第二行：搜索框（放大镜图标 + 清空 ×）、「＋ 安装技能」、刷新按钮 |
| 内容区（滚动） | 按 rank 分区；**每个分区默认收起**，点分区头右侧「展开（N）」才显示该区的行（再点「收起」）；每区显示来源、绝对路径、条目数（空目录 / 目录不存在各有标注）；每行状态标签 + 名称 + 两行描述 + 标签 chips（手改过的会带「手改」标记）；筛选时匹配的文字高亮为 `<mark>` |

被遮蔽的行会额外给出胜出者的 `rank` 与路径；无效行给出丢弃原因；某个根目录不存在时该区直接标注「目录不存在」。在筛选框输入内容时，有匹配的分区会自动展开并只显示匹配的行，顶部会显示「筛选「…」：匹配 N 个技能」。列表每 20 秒自动重取一次（手动刷新有 500ms 冷却）。每个分区一次最多渲染 30 行，多出来的用「显示更多（还有 N 个）」分页。点击任意一行进入详情。

### 技能详情（0.3.1，0.4.0 起可编辑与回滚）

详情视图标题栏换成技能名，右侧「← 返回总览」回到列表；顶部统计与筛选框在详情里隐藏。详情分六块，内容随整个面板滚动：

| 区块 | 内容 |
| --- | --- |
| 基本信息 | 名称、状态、路径、rank + 来源、可写性、调用策略（模型/用户可调用）、大小与 sha256、description、whenToUse；底部「编辑 SKILL.md」按钮（不可编辑时置灰并写明原因） |
| 编辑（点编辑后出现） | `description`、`whenToUse`、两个调用开关、正文 Markdown 的多行文本框；「保存到 SKILL.md」「取消」 |
| 标签 | 当前生效标签（自动推断或手动）；10 个固定分类按钮可多选；「保存标签」写入 `tags.manual`，「清空手改」回到自动推断 |
| 精简版 | 尚未生成 / 已过期徽标；「生成精简版」调用默认模型流式输出到可编辑文本框；可手改后「保存精简版」；「重新生成」「重试生成」「取消生成」「清除精简版」 |
| 历史版本 | 该技能的快照列表（新→旧）：时间、`编辑前` / `恢复前` 徽标、大小与前 8 位 hash、「与当前一致」徽标；每行「对比当前」「恢复此版本」 |
| 原文 | `SKILL.md` 全文（等宽、保留空白），只读 |

- 生成不会自动保存：只有用户点「保存精简版」才写入 cache；
- 保存时绑定当前内容的 `sha256`（`sourceHash`），之后 SKILL.md 内容一变就显示「已过期」，旧文本仍在，可手改后重新保存或重新生成；
- 所有写路由（标签 / 精简版 / 生成 / 保存技能 / 恢复）都要求同源 + 自定义头 `x-dsh-skill-map: 1`，详见下文 HTTP 路由。

### 编辑 SKILL.md 与回滚（0.4.0）

- 表单只改 `description`、`whenToUse`、`disable-model-invocation`（由「允许模型自动调用」开关控制，开启时删除该键）、`user-invocable`（由「允许用户用 /名字 调用」控制）与正文；`name` 只读。frontmatter 里的其他键（`metadata`、自定义键、注释）按行原样保留，写回前会再次校验能解析。
- 保存前先校验 DSH 规则（`description` 非空、开关为布尔值），并把**当前磁盘内容**做一份快照（`编辑前`）；快照失败不写文件。随后用同目录临时文件 + rename 原子替换。
- 保存带乐观锁：请求里的 `sha256` 必须等于磁盘当前内容 hash（即详情加载时的 hash）；你或别的工具在期间改了文件，会得到 409「技能文件已被外部修改，请刷新后重试」。
- 只允许编辑 `active` / `shadowed` 的技能：内置或运行时（rank ≥ 600）、无效/已停用条目、发现根目录之外的路径、符号链接与实际路径逃逸都会 403；Windows 只读属性导致不可写也 403。
- 「历史版本」列出该技能的备份快照，「对比当前」用行级 diff 标出 `+`（当前新增）/ `-`（快照有而当前没有）；「恢复此版本」会先把**当前内容**也快照一份（`恢复前`），再写回快照，所以恢复本身也可撤销。
- 快照存在 `<DSH_HOME>/plugin-data/dsh-skill-map/backups/`，每个 skill 最多 20 份；它们不在技能目录里，不随 SKILL.md 一起被 git 跟踪。
- 保存成功后面板会刷新详情（新 hash、新标签与过期状态）；手动标签在内容变化后清空、精简版变为「已过期」是数据层的既定规则。DSH 的技能索引会在文件变化后失效，下一次模型调用或工具读取会拿到新内容。
- 被遮蔽的同名副本也可以编辑：保存只改这一份文件，不影响胜出的那一份。

![技能面板](docs/panel-0.2.3.png)

滚动后（标题与筛选行固定，只有内容区移动）：

![滚动后](docs/panel-0.2.3-scrolled.png)

> 截图已裁掉左侧栏，路径中的用户名以 `<user>` 代替。

面板不依赖 Remote 服务、不需要打开会话：node 半边注册 `GET /skill-map/catalog.json`，浏览器端只 `fetch` 这份 JSON。Electron 桌面端没有 Web Server，那段路由注册会自动跳过，工具照常可用。

### 安装技能（0.5.0）

列表顶部点「＋ 安装技能」展开安装卡片（再点「收起安装」收起），支持两种来源：

| 来源 | 操作 |
| --- | --- |
| GitHub 仓库 | 填 `owner/repo` 或仓库链接（可带分支、仓库内目录），点「获取技能列表」。下载整个仓库的 ZIP 归档（上限 64 MiB），在临时目录中解析，点「安装这个」前不会写入技能目录 |
| ZIP 文件 | 选择本地 ZIP（上限 16 MiB，解压后 128 MiB / 4000 个条目），同样先点「获取技能列表」查看 |

- 预览列表里每个有效技能一行，点「安装这个」只装它；ZIP 里有多个有效技能时还有「安装全部有效技能（N 个）」按钮；无效条目会列出跳过原因。目录穿越（zip-slip）、符号链接条目、绝对路径等不安全条目会被列为跳过，不会写入。
- 安装位置三选一：**全局** `~/.dsh/skills`（rank 400）、**当前工作区** `<项目根>/.dsh/skills`（rank 100，项目根由 `cwd` 向上找 `.git` 或回退 `cwd`）、**自定义目录**（绝对路径）。选过的目标会被记住为下次默认（`settings.json` 的 `defaultTarget` / `defaultCustomDir`），自定义目录不在技能发现根里时安装后不会出现在清单中。
- 目标目录已有同名技能（已生效或被遮蔽都算）时不覆盖，结果里列出「冲突」；要换版本请先手动处理旧目录。安装成功的条目在 `cache.json` 里记录 `origin`（`github` 含 owner/repo/branch/url/directory，或 `zip` 含 zipFileName/directory，以及 `installedAt`），并立刻按规则打标签、刷新清单。
- 安装只是把文件复制进技能根目录：DSH 的技能索引发现文件变化后自动失效，下一次模型调用或 `skill_map` / 面板请求即可看到新技能；无需重启。
- GitHub 归档走 `https://github.com/<owner>/<repo>/archive/refs/heads/<branch>.zip`，先试 `main` 再试 `master`（或你在列表里选好的分支）；网络不可达/仓库不存在时面板会给出可读错误。下载与解压逻辑移植自 [sulfide2085/dsh-skill-manager](https://github.com/sulfide2085/dsh-skill-manager)（MIT），改成零依赖实现（`lib/install.js`）。测试用的 `DSH_SKILL_MAP_GITHUB_BASE` 可把归档地址指向本地服务。

### 配套插件检测与界面优化（0.6.0）

`cache.json` 同目录的清单响应里多了 `peers`（`{ profiles, peers }`）：node 半边读当前 profile 的依赖与 `node_modules` 里装着的包，如果发现别的技能管理器插件，会在面板顶部显示一条提示。它只读不写、只是提示，不会替你卸载任何东西：

| 检测到的包 | 判定 | 含义 |
| --- | --- | --- |
| `dsh-plugin-skill-manager-gui` | **编辑冲突** | 它也会编辑同一批 `SKILL.md`，两边同时改有互相覆盖的风险，建议只保留一个 |
| `dsh-skill-manager`（含 `lib/skill-repo.js` / `lib/skill-zip.js`） | 已兼容 | sulfide2085/dsh-skill-manager；停用靠改名为 `SKILL.md.disabled`，本面板能识别这种停用态，可共存 |
| `dsh-skill-manager`（含 `lib/provider.js`） | 仅提示 | CLAPEILL/dsh-skill-manager 会以独立 provider 注册隐藏技能，认知上可能与本面板的「文件系统全量」不同 |
| `@wisdoverse/dsh-skills-manager` | 仅提示 | Wisdoverse/dsh-skills-manager-plugin，自带 triggers/hooks 等扩展字段来源 |
| 同名的 `dsh-skill-manager` 但目录结构分不出是哪家 | 模糊（ambiguous） | 不猜，只标记「有同名插件，无法判断来源」 |

界面细节（0.6.0）：标题栏统计改成带颜色圆点的数字 + 「更新于」时间戳；搜索框带放大镜与清空按钮；名称/描述里匹配关键词高亮；每个分区最多先渲染 30 行（分页按钮「显示更多（还有 N 个）」）；空目录与目录不存在有不同标注；手动刷新有 500ms 冷却。`lib/peers.js` 是零依赖实现，用 `DSH_PROFILE_DIR` / `DSH_PROFILE` 或扫描 `DSH_HOME/profiles/*` 收集 profile 依赖。

## 安装

### 本地路径（推荐，当前用法）

1. 打开 DSH Web → 左下角 **插件**；
2. **添加插件** → 本地路径填 `C:\Users\q123q\Documents\playai\dsh-skill-map`；
3. 重启 `dsh web`（插件清单在启动时读取，客户端 bundle 也在这时取）；
4. 左侧栏出现「技能」图标；面板标题旁应显示 `v0.6.0`。

### 直接改 profile

`%USERPROFILE%\.dsh\profiles\web\package.json`：

```json
{
  "dependencies": { "dsh-skill-map": "link:C:/Users/q123q/Documents/playai/dsh-skill-map" },
  "dsh": { "profile": { "bundles": ["...", "dsh-skill-map"] } }
}
```

## CLI

```powershell
node bin/cli.js                          # 扫当前目录
node bin/cli.js --cwd C:\proj            # 指定项目根
node bin/cli.js --custom ~/my-skills     # 额外扫描目录（可重复）
node bin/cli.js --format json            # 机器可读
node bin/cli.js --max-desc 60            # 截断描述长度
```

## 工具参数 `skill_map`

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `cwd` | string | 会话工作区 | 项目根目录，用于推导 `.dsh/skills`、`.agents/skills` 等 |
| `customDirs` | string[] | `[]` | 额外扫描的目录，可重复 |
| `format` | `markdown` \| `json` | `markdown` | 输出格式 |

## 发现规则与优先级

| rank | 来源 | 目录 |
| --- | --- | --- |
| 100 | project-dsh | `<cwd>/.dsh/skills` |
| 200 | project-agents | `<cwd>/.agents/skills` |
| 300 | custom | `--custom` / `customDirs` 指定 |
| 400 | user-dsh | `~/.dsh/skills` |
| 500 | user-agents | `~/.agents/skills` |
| 600 | runtime | 插件内嵌、运行时注册的 provider（**列不出来**） |

- 只扫一层：`<name>/SKILL.md` 或 `<name>.md`；
- 以 `.` 开头的条目、平铺的 `SKILL.md`、没有 `SKILL.md` 的子目录都忽略；
- frontmatter 必须有 `name`（kebab-case）与 `description`；`disable-model-invocation` / `user-invocable` 只能写布尔值，写错整条丢弃；
- 同名冲突：rank 小者胜，同 rank 内先扫描到者胜；
- 停用态：`SKILL.md.disabled`（或 `<name>.md.disabled`）记为 `已停用`，不参与遮蔽、也不算生效（0.3.0 起）。

## 数据层

插件自己的数据全部在 `<DSH_HOME>/plugin-data/dsh-skill-map/`（`DSH_HOME` 缺省 `~/.dsh`；`DSH_SKILL_MAP_DATA_DIR` 可整目录覆盖，测试用）：

| 文件 | 内容 |
| --- | --- |
| `cache.json` | schema v1。key = `绝对路径::name`；每条记 `sha256/mtimeMs/size`、`tags { auto, manual }`、`summary`（`{ text, sourceHash, model, updatedAt, state: ready\|stale }` 或 `null`）、`origin`（安装来源，Phase 4 写入）、`writability`（`writable` / `readonly`）、`firstSeenAt/lastSeenAt` |
| `settings.json` | `{ version: 1, defaultTarget: 'user-dsh', defaultCustomDir? }`，安装卡片记住的默认目标 |
| `backups/<sha1(key)[:20]>/` | 每个 skill 一份快照目录：`<ISO 时间戳>-<op>[-n].md` + `index.json`，滚动保留 20 份（0.4.0 起：每次保存/恢复前由服务端写入） |

缓存同步发生在每次清单请求（面板 `GET /skill-map/catalog.json` 或工具 `skill_map`）时，规则如下：

- `tags.auto`：每次按当前文本重算（规则启发式，见下）；
- `tags.manual`：内容 `sha256` 未变则保留，内容一变即清空（自动标签继续生效）；
- `summary.state`：`sourceHash` 与当前 `sha256` 一致为 `ready`，否则 `stale`；
- 缓存读写失败不会让清单失败：工具/面板的 `cacheError` 字段会回显错误，退回只读合并。

**规则标签**：固定 10 类（`文档处理 / 前端设计 / 后端与运维 / 数据分析 / 科研检索 / 内容创作 / 编码协作 / 工具集成 / 安全审计 / 其他`）。关键词匹配权重：名称 3，`description` 与 `whenToUse` 各 1，正文 0.5；最高分必选，第二类仅当 ≥ 最高分 × 60% 才加；无命中归「其他」。英文按词边界（允许复数 `-s/-es`），中文按子串。启发式结果只作初稿，人工标签草稿（Phase 2 UI）存在 `tags.manual`。

**HTTP 路由**（全部 `auth: 'required'`，`Cache-Control: no-store`）：

| 路由 | 返回 |
| --- | --- |
| `/skill-map/catalog.json` | 面板清单：`generatedAt`、`dataDir`、`cacheError`、`cwd`、`projectRoot`、`totals`、`roots[]`（含 `disabled` 计数）、`peers`（0.6.0 起，见上）；每个 skill 带 `key/sha256/mtimeMs/size/tags/summary/origin/writability` |
| `/skill-map/skill?path=<清单里的绝对路径>` | GET/HEAD，懒加载单个 skill：`{ ok, path, frontmatter, body, raw, meta }`；`path` 必须命中当前清单（否则 404），缺 `path` 为 400，其它方法 405 |
| `POST /skill-map/tags` | `{ key, tags: string[] }` 覆盖手动标签；未知标签 400、未知 key 404，返回 `{ ok, key, tags }` |
| `POST /skill-map/summary` | `{ key, text }` 保存精简版（trim 后写入，`sourceHash` 取当前 sha256）；`{ key, clear: true }` 清除；空文本 400 |
| `POST /skill-map/summary/generate` | `{ key }` 调默认模型生成精简版，**不落盘**；返回 NDJSON 流：`start` → `delta`* → `done`（`{ text, sourceHash, provider, model }`）或出错时的 `error`；缺 llm 服务 503 |
| `POST /skill-map/skill/save` | `{ key, sha256, edit: { description, whenToUse, modelInvocable, userInvocable, body } }` → `{ ok, key, unchanged, sha256, backup }`。`sha256` 与磁盘当前不一致 409；`description` 空、开关非布尔 400；状态/只读/符号链接等 403；`unchanged: true` 时不写文件也不建快照 |
| `GET /skill-map/skill/history?key=<key>` | 该技能的备份列表（新→旧）：`{ ok, key, currentSha, items[] }`，每条带 `current`（hash 与磁盘一致时 true）；加 `&file=<快照文件名>` 返回单个快照 `{ ok, file, text, item }`；文件名格式不符 400，未知 key/快照 404 |
| `POST /skill-map/skill/restore` | `{ key, file }` → 把当前内容先快照（`restore` 操作）再写回该快照；返回 `{ ok, key, file, unchanged, sha256, backup }`；与当前相同则 `unchanged: true` |
| `GET /skill-map/install/options` | 返回 `{ ok, destinations: [{ target, label, path }], defaultTarget, defaultCustomDir, limits: { maxUploadZipBytes, maxArchiveBytes, maxZipEntries, maxExtractedBytes, requestTimeoutMs } }`；POST 405 |
| `POST /skill-map/install/preview` | `{ source: 'github', spec, branch?, directory? }` 或 `{ source: 'zip', zipBase64, zipFileName? }` → 返回 `{ ok, source, owner, repo, branch }` 或 `{ ok, source, zipFileName }`，加 `skills: [{ name, description, directory, valid, reason? }]`；不落盘。ZIP 无效 400，网络/仓库错误 404/502 |
| `POST /skill-map/install` | 同上来源参数 + `{ target: 'user-dsh' \| 'project' \| 'custom', destDir?, directory? }` → 把有效技能复制进目标技能根；返回 `{ ok, source, target, destRoot, installed, conflicts, skipped, skippedEntries }`。`directory` 同时用于 ZIP（按预览里的目录只装一个）；自定义目标缺 `destDir` 或非绝对路径 400 |

GET 路由注册显式写 `auth: 'required'`：DSH ≥ 0.2.2-rc.2 默认就是 required，旧写法依赖默认值；这些路由会暴露本机路径，绝不对匿名开放。无认证的 `curl` 访问 401 属正常（浏览器同源会话自带凭据）。

写路由（`tags` / `summary` / `summary/generate` / `skill/save` / `skill/restore`）额外要求：`x-dsh-skill-map: 1` 自定义头、`sec-fetch-site` 为 `same-origin`/`none`、`origin` 与 `host` 一致；否则 403。请求体上限 48 KB，非对象/坏 JSON 400。生成时优先用 `agentDefaultModel.currentSelection()` 的 `provider/model`（有 `reasoningEffort` 一并带上），`maxTokens: 1024`，超时 120 秒；客户端断开则中止模型流。断流或模型以 error/aborted 结束都会以 `error` 事件结束，`done` 只在拿到完整文本时发送。

## 已知局限

- **rank 600 / `provider=runtime` 的 skill 列不出来**：它们不在文件系统里（例如插件内嵌的 `skills/`、其他运行时 provider 注册的），只能看到模型目录里实际生效的名字。
- Windows 上符号链接目标失效时该条目会被跳过（和 provider 行为一致），不会报错。
- 只按文件系统规则推断遮蔽关系；若某插件用 `customSkillDirs` 指向了本工具不知道的目录，需要手动用 `--custom` 补上才能看到。
- 规则标签是关键词启发式，会误判/漏判，只当草稿；可用详情页的手动标签覆盖（手动标签在内容变化后清空，回到自动推断）。
- 精简版由模型生成、用户保存；模型可能概括错或加入原文没有的内容，保存前请核对。生成时原文超过 24000 字符只送前 24000 字符。
- 详情页的「原文」是不解析 Markdown 的等宽文本，不是富文本渲染；SD 卡式的长文阅读体验有限。
- 编辑表单只覆盖 `description` / `whenToUse` / 两个调用开关 / 正文；`name` 与 frontmatter 里其他键（`metadata` 等）不在表单里（原样保留，属性值里的引号/转义风格在重写后可能变成双引号）。
- 备份快照保存在插件数据目录，最多 20 份且不随技能目录被 git 跟踪；需要长期留存的旧版本请自行另存。
- 历史快照是整份 SKILL.md，不做多文件或目录级回滚；「精简版」的缓存与标签手改仍没有历史（它们的写入不是文件）。
- 更新检查与停用（`SKILL.md.disabled` 的重命名开关）界面仍未提供；安装遇到同名冲突只报告、不提供覆盖按钮。
- 配套插件检测是启发式（profile 的 `package.json` 与 `node_modules` 布局），同名包分不清来源时只标 `ambiguous`，不会阻止安装或运行。

## 排查

侧栏没有出现「技能」图标时，按顺序查：

1. `dsh-skill-map` 是否真的进了 `%USERPROFILE%\.dsh\profiles\web\package.json` 的 `dsh.profile.bundles`（插件页添加后需要重启 `dsh web` 才生效）；
2. 浏览器直接打开 `http://127.0.0.1:3080/skill-map/catalog.json`：能返回 JSON 说明 node 半边正常，问题在浏览器半边；返回 404 说明插件没启用；**用 `curl` 打开返回 401 是正常的**（路由要求已认证会话，浏览器里登录后 fetch 自带凭据）；
3. 面板标题右边应有 `v<版本>` 徽标。看不到徽标、或版本号比 `package.json` 小，说明浏览器还在跑旧 bundle——强刷（Ctrl+Shift+R）；仍不对就重启 `dsh web`（客户端 bundle 在服务启动时取，热更只在 `pnpm run dev:web` 同时运行时生效）；
4. 打开 DevTools Console，看 `[dsh-skill-map]` 或模块加载相关报错（`__ModuleLoader__` 缺 `react` 一般会在整页加载阶段就炸，不会只缺这一个图标）；
5. Electron 桌面端没有 Web Server，侧栏面板按设计不出现——那里用 `skill_map` 工具或 `node bin/cli.js`。

## 开发

```powershell
cd C:\Users\q123q\Documents\playai\dsh-skill-map
npm test                        # 下面七条串起来跑
node scripts/check-manifest.mjs # manifest 闸门：dsh.client.platform / ./client / inject 形状
node scripts/smoke.mjs          # 23 项：扫描器（含 .disabled）+ 工具定义，0 依赖，临时目录造夹具
node scripts/smoke-edit.mjs     # 45 项：frontmatter 重写、校验、幂等、原子写与扫描往返
node scripts/smoke-install.mjs  # 61 项：ZIP 解析与安全限制、归档发现、安装/单技能/冲突、GitHub 下载重试与 main→master 回退
node scripts/smoke-peers.mjs    # 19 项：配套插件检测（冲突 / 已兼容 / 仅提示 / 模糊 / 多 profile / 坏 package.json）
node scripts/smoke-client.mjs   # 185 项：bundle 装载、槽位注册、面板渲染、高度贴合、滚动契约、11 条 HTTP 路由（CSRF/乐观锁/流式生成/错误路径/安装预览与落盘、真实 HTTP 往返）、详情/编辑/安装卡片辅助函数、高亮/分页/配套提示
node scripts/smoke-store.mjs    # 44 项：标签规则、缓存合并/失效、手动标签、精简版写入与过期、备份轮转、settings
node bin/cli.js --cwd .         # 直接看当前工作区
```

工具定义零依赖：`lib/index.js` 手写 `ToolDefinition`，其中两份原始 JSON Schema 由 `scripts/compile-schema.mjs`（一次性生成器，需真实 `@deepseek-ai/dsh-tools`）产出后硬编码，因此本包安装位置不需要能解析到 `@deepseek-ai/*` 运行时包。

node 半边文件：`lib/index.js`（工具 + 路由 + 详情）、`lib/scan.js`（发现/遮蔽/停用/渲染）、`lib/edit.js`（frontmatter 写回、校验与原子写）、`lib/tags.js`（规则标签）、`lib/store.js`（cache/settings/backups，零依赖）、`lib/install.js`（ZIP 解析、GitHub 归档下载与技能安装，零依赖）、`lib/peers.js`（配套技能管理器插件检测，零依赖）。浏览器半边仍只 `require('react')`，不碰任何 `@deepseek-ai/*` 客户端包（DSH 0.3 已升到 React 19，宿主模块表只提供 `react` / `react/jsx-runtime` 等）。

浏览器半边 `lib/client.js` 是手写的 CommonJS bundle（`window.__ModuleLoader__.load`），不经过打包器：`react` 从宿主模块表取，样式与组件全部自带。它只注册两个槽位：

| 槽位 | 注册内容 | 作用 |
| --- | --- | --- |
| `main` | `{ name: 'main', key: 'skill-map' }` | 主面板本体 |
| `sidebar.panellist` | `{ id: 'skill-map', order: 30, label: '技能' }` + 图标组件 | 左侧栏入口，点击选中同名 `main` 面板 |

`package.json` 里对应声明 `dsh.client.platform = "web"`、`dsh.client.inject` 指向 layout 与 sidebar 两个包（必须先进图），并导出 `./client`。

面板滚动（0.2.3 定位的真因）：`.dsh-skills-body` 是列向 flex 容器，而分区 `.dsh-skills-root` 带着 `overflow: hidden`。列向 flex 子项默认 `flex-shrink: 1`，且 `overflow` 非 `visible` 会关掉自动最小尺寸，于是分区被压得比内容还矮、把行裁掉——内容看起来「少了一半」，而 body 的 `scrollHeight` 恰好等于 `clientHeight`，滚动条根本不存在，滚轮自然没反应。修法是分区 `flex: 0 0 auto`（不参与收缩），body 才真正溢出并可滚。

`fitPanelHeight()` 只是第二道保险：`main` 槽位用 `display: contents` 包装，`height: 100%` 其实能解析到 `.pI_x6G_centerCol` 的确定高度，但换成别的宿主布局就不一定了，所以仍从根元素往上找最近的裁剪祖先，用它算出的可用高度写行内 `height`；窗口 resize 与父容器尺寸变化都会重算。

## 变更记录

- **0.6.0**：Phase 5 打磨与 UI 优化——清单响应新增 `peers`（配套插件检测：编辑冲突 / 已兼容 / 仅提示 / 模糊），面板顶部提示；标题栏统计改成带色点 + 「更新于」时间戳；搜索框带放大镜和清空按钮，匹配文字高亮；每个分区一次最多渲染 30 行并有「显示更多（还有 N 个）」分页；空目录 / 目录不存在各有标注；手动刷新 500ms 冷却。新增 `lib/peers.js` 与 `scripts/smoke-peers.mjs`（19 项）；smoke-client 172 → 185 项。
- **0.5.0**：Phase 4 安装技能——面板顶部「＋ 安装技能」卡片：GitHub 仓库（`owner/repo` 或链接，可选分支/目录，下载归档上限 64 MiB）与本地 ZIP（上限 16 MiB，解压后 128 MiB / 4000 条目），先预览有效/无效技能再安装（单个或全部），三种安装目标（全局 / 当前工作区 / 自定义目录，记住上次选择为默认），绝不覆盖同名冲突，安装来源写入 `origin`；新增 `lib/install.js`（移植自 sulfide2085/dsh-skill-manager，MIT，零依赖）与路由 `/skill-map/install/options`、`/skill-map/install/preview`、`/skill-map/install`；新增 `scripts/smoke-install.mjs`（61 项），smoke-client 141 → 172 项（11 条路由 + 安装卡片）。
- **0.4.1**：分区默认收起——每个 rank 分区默认只显示头部（rank、来源、路径、条目数），用头部右侧「展开（N）」/「收起」按钮展开该分区；有筛选关键词时匹配的分区自动展开（按钮隐藏）。smoke-client 新增 8 项折叠/按钮/搜索自动展开断言（133 → 141 项）。
- **0.4.0**：Phase 3 编辑与回滚——详情页可编辑并保存 SKILL.md（frontmatter 受管字段 + 正文，保留其他键，写前校验、`sha256` 乐观锁、同目录临时文件原子写），保存/恢复前自动快照旧内容（滚动 20 份），历史列表 + 行级 diff（LCS）+ 可撤销的恢复；新增 `lib/edit.js` 与路由 `/skill-map/skill/save`、`/skill-map/skill/history`、`/skill-map/skill/restore`（均 `auth: 'required'` + 同源/CSRF 校验）；权限边界（内置 rank≥600 只读、无效/停用不可编、符号链接与越界拒绝、只读文件拒绝）；新增 `scripts/smoke-edit.mjs`（45 项）；smoke-client 94 → 133 项（测试改用隔离的临时 DSH_HOME 夹具，不再依赖本机真实技能）。
- **0.3.1**：Phase 2 面板详情与精简版——点击行进入详情（基本信息 / 标签 / 精简版 / SKILL.md 原文），可手改标签（`POST /skill-map/tags`），按需调用默认模型流式生成精简版（`POST /skill-map/summary/generate`，NDJSON，不自动保存），可编辑后保存或清除（`POST /skill-map/summary`），内容变化后自动标为过期；写路由带自定义头 + 同源校验；行上显示标签 chips；smoke-client 94 项、smoke-store 44 项。
- **0.3.0**：Phase 1 数据层——`cache.json`（规则标签 / summary 状态 / 来源 / 可写性 / hash）、10 类规则标签器 `lib/tags.js`、备份仓库（滚动 20 份）与 settings、懒加载详情路由 `/skill-map/skill`、两条路由显式 `auth: 'required'`；`engines.dsh` 提升为 `^0.3.0-rc.2`，并在 0.3.0-rc.2 实机上核对了侧栏/主面板注册（`Slots.listSubTree` 两个槽位均 active）、面板数据渲染、`webServer.register` 的 `auth` 代码路径；扫描器识别 `.disabled` 停用态；新增 `smoke-store.mjs`（36 项）。
- **0.2.3**：修真正导致「滚不动」的 flex 收缩——分区加 `flex: 0 0 auto`，不再被压窄裁掉行、body 才产生滚动条。已在真实 Chromium 里用 CDP 核对（1440×900：body `scrollHeight` 2429 > `clientHeight` 806，`scrollTop` 可移动到 600）。
- **0.2.2**：标题旁加版本徽标，用于判断浏览器跑的是不是新 bundle；新增 `fitPanelHeight()` 高度贴合作为兜底。
- **0.2.1**：根容器改 `box-sizing: border-box; height: 100%; overflow: hidden`，标题与筛选行固定，只有内容区滚动。
- **0.2.0**：新增浏览器半边——左侧栏「技能」图标与主面板。
- **0.1.0**：node 侧 `skill_map` 工具、扫描器与 CLI。

## 许可

本地内部工具，未发布到 npm；如需分发再补 LICENSE。
