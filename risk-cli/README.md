# 开源项目与组件的公开风险分析

## 新版：中国政策与 OSS Compass

默认入口已切换为中国官方政策和机构名单、OSS Compass 官方仓库模型评分。支持 GitHub 和 Gitee。

```powershell
node .\risk-cli\analyze.mjs https://gitee.com/openkylin/community --out risk-reports/openkylin-cn
node .\risk-cli\analyze.mjs https://gitee.com/openkylin/peony --out risk-reports/openkylin-cn
```

政策库使用 data/china-policy.sqlite，首批机构公告及政策出处保存在 data/china-policy.json，当前覆盖为三份公告，后续状态需复核。公开机构关系按项目层面查询。

可持续性评分直接读取 OSS Compass GraphQL 的 latestMetrics 和对应日期的指标明细，保留四项原始模型分数，不额外合成总分。组件依赖层级由 Syft 数据确认，已映射的直接依赖查询其上游仓库官方评分。openKylin 的 community 是治理仓，peony 是桌面文件管理器源码仓，两份样本不代表整个操作系统。旧版历史参数可通过 `--legacy` 入口调用。

以下为旧版工具的历史说明。

## 课堂演示

双击 output/启动仓库分析.cmd，在浏览器首页输入公开 GitHub 仓库地址，点击“开始分析”。页面显示实时进度，完成后可切换两份报告、筛选组件并下载 Markdown 或证据 JSON。网页与命令行默认评估所有能确认并映射的直接依赖上游，每个仓库采集一次。网页结果存入 risk-reports/demo。也可运行 node risk-cli/demo/serve.mjs 后访问 http://127.0.0.1:4173。

在作业目录打开 PowerShell，输入公开 GitHub 仓库地址。本机已配置 Git、Node.js 24、Syft 1.57.2 及名单数据库。

~~~powershell
node .\risk-cli\analyze.mjs https://github.com/testdrivenio/flask-vue-crud
~~~

输出目录默认在 risk-reports。每次扫描生成两份中文 Markdown 报告、原始 sbom.syft.json、标准交换格式 sbom.cdx.json 和评分依据 evidence.json。间接依赖和层级未知的组件保留在清单中。可用 --limit 2 临时限制直接依赖的上游仓库数。

换机运行需安装 Node.js 24、Git、Syft，并在 risk-cli 目录执行 npm ci --ignore-scripts。扫描器优先取环境变量 SYFT_BIN 指定的可执行文件，然后在 Windows 上查找项目内 .tools/syft.exe，最后查找 PATH 中的 syft。可配置 GITHUB_TOKEN 提高 GitHub API 配额。可用 --out 指定输出目录，--rules 指定规则文件。SBOM 失败时组件报告注明原因并返回退出码 2。

## GitHub 请求配额

程序优先读取当前进程的 GITHUB_TOKEN，也支持 GH_TOKEN。未配置时可直接扫描公开仓库。若 GitHub 返回限流的 403 或 429，程序按照响应中的重置时间或 Retry-After 等待并重试同一个请求，每个请求最多重试两次。二级限流未提供具体时间时从一分钟起退避。其他权限错误会保留在报告的采集缺口中。报告单列成功读取的提交、能关联作者账号的提交数，以及资料和组织接口的成功数。令牌无需写入规则文件或报告。[GitHub REST API 配额说明](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)

## 扫描与仓库映射

Syft 扫描 Git 默认分支指定 SHA 的临时工作目录，包括子目录。同一次扫描输出两种格式。组件清单由 Syft 实际发现的内容决定，未固定版本的 Python 要求可能未被列出。声明、测试夹具和开发依赖是否出现取决于仓库内容和具体扫描器，清单不等于线上环境实装清单。原始 Syft JSON 提供发现组件的文件、扫描器及组件间关系。

- npm 使用确切包名和版本查询公共注册表的 repository 字段。核对已知下载来源与可比较的完整性摘要，非公共来源和不一致的摘要会标记失败。缺少来源证明时报告标记为候选。
- Python 使用 PyPI 版本接口，核对规范化包名和版本。优先取 Source Code 或 Repository 等字段，仅在缺少显式源码字段时采用指向 GitHub 仓库首页的主页；候选冲突或缺失则标未知。显式使用其他索引的 requirements 文本不按公共包映射。PyPI 发布者的链接提供仓库候选，所用版本的支持期另行核实。
- npm 从项目节点和 Syft 的 dependency-of 关系确定路径。对根目录 Yarn v1 锁文件，将 package.json 的声明与锁文件的选择器、版本和下载地址逐项核对，包括显式开发依赖。公共 Yarn 镜像包须与 npm 注册表摘要吻合，固定到 GitHub 提交的依赖使用锁文件中的仓库。Python 将根 pyproject.toml 中显式固定的运行时依赖与同目录 Syft 组件核对；仅有 requirements.txt 时保留层级未知。
- 最新的混合仓库示例位于 examples/testdrivenio--flask-vue-crud-be91da59-FR1Cy4。examples/markdown-it 开头的目录是早期 npm 扫描器的历史样本。

## 统一地缘政治名单库

默认文件为 risk-cli/data/geopolitics.sqlite。US-CSL 保存美国商务部综合筛查清单，包括 BIS Entity List、Denied Persons List、OFAC SDN 等原始名单。UN-SC 保存联合国安理会综合清单的组织部分。每条记录保留来源、原始名单名、记录编号、规范名和别名索引。两个来源按快照分别保存；内容相同的下载复用快照。总记录数可以含跨清单重复实体。

~~~powershell
node .\risk-cli\db.mjs status
node .\risk-cli\db.mjs find "Allied Democratic Forces"
node .\risk-cli\db.mjs history testdrivenio/flask-vue-crud
node .\risk-cli\db.mjs sync
~~~

status 列出当前各原始名单的条数与时间；find 按规范名或别名做归一化精确查询；history 查询已扫描项目的时间、提交和分数；sync 强制从官方数据源更新。常规仓库分析直接查询本地库，快照缺失或上次获取超过 24 小时时尝试更新。单源失败会明确记录，可继续使用该源最后一次成功快照；没有该源的快照时标为未覆盖。保留不同内容的历史快照和各次项目证据。可设置 OSS_RISK_DB 统一改变两个命令的数据库路径，分析命令也支持 --db。

若下载超时，可从官方页面下载完整文件并执行下列任一命令。导入会检查数据格式及 CSL 声明的总数，失败回滚；文件来源由操作者核实。

~~~powershell
node .\risk-cli\db.mjs import US-CSL .\consolidated.json
node .\risk-cli\db.mjs import UN-SC .\consolidated.xml
~~~

库中 snapshots 保存来源、公布时间、获取时间和 SHA-256；entries 和 names 保存实体、清单及别名；project_scans 保存仓库 SHA、组织证据、所用快照、规则结果与分数。适用规则仍由 rules.json 的 projectRules 管理，字段为 id、repository、kind（applicable-policy 或 confirmed-event）、scope、effectiveFrom、可选 effectiveTo、原始 HTTPS 证据 source。

自动筛查对公开公司自述、公开组织账号和已配置的企业域名名称做精确匹配，排除明确标为自然人、船舶或飞机的条目。CSL 中类别缺失的记录仍须复核。同一条组织线索可能命中多个清单，保留每条来源，按最强证据评分。0 表示已覆盖样本无命中；2 或 4 表示贡献者或维护文件所涉及账号的机构关联候选；6 或 10 需要有人工核实的项目规则或已发生事件。未知数据单列。邮箱服务、时区和个人所在地不参与计分。

官方数据说明见[美国 CSL](https://www.trade.gov/consolidated-screening-list) 与[联合国综合清单](https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list)。

## 可持续性如何计分

各项 0–2 分。缺失项取 0–2 的可能区间，分别相加得到总分上下限。所有阈值均为课程原型的初始设计。

| 分项 | 数据与判定 |
|---|---|
| 活动与发布 | 最近 90 天人工日均提交数除以前 365 天的日均值。比值低于 0.4 得 2 分，低于 0.7 得 1 分，其余 0 分。基线不足 20 次或历史被截断时未知。距最近正式 Release 的时间达到最近至多 12 个间隔中位数的 2 或 3 倍，分别取 1 或 2 分，至少需要 3 个间隔。两信号取较高值，缺一项时保留可能上限。仅统计 GitHub Releases。|
| Issue 响应 | 取创建 30–365 天、最近的至多 10 个真人 Issue，排除 PR。统计截至采集时仍无其他真人评论的比例，达到 20% 或 50% 分别为 1 或 2 分；同时报告已回复样本的首响中位数。少于 10 个或响应状态未查全时未知。候选列表扫描至多 200 条，每个 Issue 检查最早 100 条评论。|
| 人员集中 | 近一年第一作者提交占比超过 50% 得 1 分，超过 80% 得 2 分。过滤可识别机器人和合并提交。作者按提交邮箱区分，换邮箱可能低估集中度，应结合样本数解读。|
| 维护困难 | 在根 README 和有协作权限标记的 Issue 作者正文中检索维护者征集或无暇维护声明，显示候选引文。经人工核实后，寻求帮助得 1 分，明确退出或寻求接任得 2 分。|
| 资金压力 | 查找项目内 FUNDING.yml 和公开资金困难声明，赞助入口只作为线索。需人工核实持续支持、资金困难或中断，分别为 0、1、2 分。|

人工核实后，可在规则文件内增加 assessments 对象，以小写 owner/repo 为键，分别设置 maintenance 或 funding；每项包含 points、source 和 quote。例如 points 为 2 时须附对应公开声明的 HTTPS 地址和原文。未录入时保持未知。

按版本查询 npm 弃用声明或 PyPI 撤回状态。上游指标按仓库统计，多包仓库各组件可能共享同一组指标。当前版本支持周期和历史预警提前量均需独立验证。


## 后续改进：间接依赖优先级

先识别实际随产品交付的间接依赖，再优先核查同时被多项直接依赖引用、或已发布弃用与停止维护声明的上游。在小项目上对照全量核查结果，比较高风险仓库覆盖率、API 请求次数和耗时，再确定优先级阈值。

录屏或批处理时可设置 OSS_GITHUB_RATE_LIMIT_MODE=report。遇到限流后，工具在恢复时间前跳过 GitHub REST 请求，并在报告中列出缺失依据；Git、Syft 和包注册表仍继续采集。默认模式按 GitHub 给出的时间等待。

## 验证

~~~powershell
node --test .\risk-cli\checks.test.mjs
~~~

测试包括真实 Syft 双生态扫描、间接路径、上游元数据冲突与缺失、数据库快照导入及回滚、跨源别名查询、规则候选和已发生事件的区分。
