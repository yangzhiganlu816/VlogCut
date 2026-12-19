# 贡献与验证

请先确认仓库许可证与维护者的接收政策。使用独立工程和合成素材。变更附复现步骤、预期和实测、平台、编码器及未验证边界。禁止提交媒体、缓存、私有配置和生成的安装包。

- `packages/core` 存放时间轴与编译契约，`media` 处理 FFmpeg，`server` 负责本地工程与版本事务，`mcp` 负责协议，`cli` 为入口，`apps` 包含 Studio 及 Windows 外壳。
- 默认工具不超过 12、Schema 不超过 2200 tokens。改动注册表后先构建，再运行 `node scripts/sync-schemas.mjs`、重新构建并测试；提交源文件和锁文件。
- 不绕过锁定、预演和版本校验。分开验证视频、声音和人工决定；旧结论失效后不得自动复活。对照 README 验证 CPU、可用 GPU、空工程、非空工程、重开与撤销。新增功能不要依赖开发者本机路径。

Windows CI 的配置示例在 scripts/windows-ci.yml.example，未启用在线工作流。
