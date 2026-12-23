# OSS Supply Chain Risk

面向国产开源项目的软件供应链风险分析原型，支持 GitHub 和 Gitee 仓库，生成中国政策协作风险报告、Syft SBOM 和 OSS Compass 可持续性评价报告。

## 运行

安装 Node.js 24 或更新版本、Git 和 Syft，确保在终端可以调用它们。

```powershell
cd risk-cli
npm ci --ignore-scripts
cd ..
node risk-cli/demo/serve.mjs
```

在浏览器访问 http://127.0.0.1:4173/，或通过命令行运行：

```powershell
node risk-cli/analyze.mjs https://gitee.com/openkylin/peony
```

公开 API 认证可通过进程环境变量 GITEE_ACCESS_TOKEN 和 GITHUB_TOKEN 配置。Windows 启动脚本提供隐藏输入。

项目当前为课程原型。中国政策库基于首批三份公告的机构记录，OSS Compass 分数保留其原始模型结果和统计日期。Linux 软件包的运行时依赖识别和政策覆盖仍需完善。

详细说明见 [risk-cli/README.md](risk-cli/README.md)。
