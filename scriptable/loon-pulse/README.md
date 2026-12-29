# Loon Pulse · Scriptable 流量小组件

在 iPhone 主屏幕查看 Loon 的分流模式、节点延迟、本次连接流量和当月累计用量。流量图中青色代表直连，紫色代表代理。

<img src="assets/preview.png" width="712" alt="Loon Pulse 小、中、大号组件的示例数据">

- **小号**顶部显示连接状态、延迟和节点名。下方展示本月已用流量、起算日期和本次连接用量，中间的细条表示本月直连和代理的用量占比。
- **中号**把流量图和节点信息分成左右两列，列出本月直连和代理用量。
- **大号**另有测速时间和本次连接的直连、代理明细。

右下角的 `ver: YYYYMMDDHHmmss` 是按北京时间生成的发布版本，左下角是数据更新时间。

## 安装

1. 在同一台 iPhone 上安装 [Scriptable](https://apps.apple.com/app/id1405459188) 和支持 MCP 的 Loon。启动 Loon 隧道，开启 MCP 本机访问，记下端口和访问令牌。无需开放外部设备访问。
2. 下载 [Loon Pulse 安装包](https://raw.githubusercontent.com/changeCat/proxy-plugins/main/scriptable/loon-pulse/LoonPulse.scriptable)，用 Scriptable 打开并导入。也可以新建脚本，粘贴 [LoonPulse.js 全文](https://raw.githubusercontent.com/changeCat/proxy-plugins/main/scriptable/loon-pulse/LoonPulse.js)，命名为 **Loon Pulse**。两种方法任选其一。
3. 在 Scriptable 运行 **Loon Pulse**，输入端口（默认 `9270`）和令牌。策略组可留空。点 **保存并预览**，核对分流模式和本次流量。
4. 在主屏幕添加小号、中号或大号 Scriptable 小组件，长按选择 **编辑小组件**，将 **Script** 设为 **Loon Pulse**，**Parameter** 留空。可在脚本菜单里分别预览三种尺寸。

**更新旧版**时，在 Scriptable 里打开原脚本，用上方最新版 JS 全文替换并保存，运行一次核对右下角版本。旧版的 MCP 设置和流量缓存可以继续使用。

## 数据和刷新

- **本月已用**合计起算日以来 Loon 记录的直连和代理流量，包含上传和下载。例如“12/12 起 22.2 GB”表示从 12 月 12 日开始共记录到 22.2 GB。统计覆盖 Loon 处理的 Wi-Fi 和蜂窝网络流量，套餐余额请以服务商为准。
- **起算日**按本机时间显示，每月重新累计。首次采样会计入本月开始的当前会话用量。此前结束的连接无法补回，两次采样之间重连也可能漏计。跨月未断开时，以新月的第一次读数作为基线。
- **本次连接**从当前 Loon 隧道启动时开始，重新连接后重新计算。两项读数有重叠，无需相加。本次连接的数据来自 `loon_status`，单位按 1024 换算。
- **节点**在分流模式下默认模拟匹配 `www.google.com` 的策略，再逐层查找已选节点。模拟匹配不会访问该网站。不同目的地可能走不同节点，可在 **连接与策略组** 中指定要显示的组。
- **延迟**由 Loon 测试所选节点。无法获得结果时显示“未测得”。点组件主体，选择 **重新测速并预览** 可重试。右上角“正常”表示读取到了隧道状态。
- **刷新**由 iOS 调度，正常时最早约 15 分钟后刷新，连接异常时约 5 分钟后重试。离线时标明缓存时间。点组件主体可手动刷新预览，在中号和大号组件上还可点底栏打开 Loon。
- **本机存储**包括钥匙串中的连接设置和 Scriptable 本地目录中的最近读数、节点名及统计记录。脚本只向 `http://127.0.0.1:<端口>/mcp` 发送 MCP 请求。不要把个人令牌写进源码或提交到仓库。

## 版本与离线测试

修改源码后，在仓库根目录运行 `node scriptable/loon-pulse/stamp-version.cjs`，同步发布版本和安装包。

在仓库根目录运行 `node --test scriptable/loon-pulse/test/widget.test.cjs`。测试使用模拟数据，无需连接手机。
