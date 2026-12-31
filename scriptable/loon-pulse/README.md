# Loon Pulse · Scriptable 流量小组件

在 iPhone 主屏幕查看 Loon 的分流模式、节点延迟和当月累计用量。三种尺寸均为白色背景，流量图中青色代表直连，紫色代表代理。

<img src="assets/preview.png" width="712" alt="Loon Pulse 小、中、大号组件的示例数据">

- **小号**顶部显示连接状态、延迟和节点名。下方展示本月已用流量及直连、代理明细，中间的细条表示本月直连和代理的用量占比。
- **中号**把流量图和节点信息分成左右两列，列出本月直连和代理用量。
- **大号**在半圆图下方显示本月直连、代理用量，底部显示节点延迟和测速时间。

右下角的 `ver: YYYYMMDDHHmmss` 是按北京时间生成的发布版本，左下角是数据更新时间。

## 安装

1. 在同一台 iPhone 上安装 [Scriptable](https://apps.apple.com/app/id1405459188) 和支持 MCP 的 Loon。启动 Loon 隧道，开启 MCP 本机访问，记下端口和访问令牌。无需开放外部设备访问。
2. 下载 [Loon Pulse 安装包](https://raw.githubusercontent.com/changeCat/proxy-plugins/main/scriptable/loon-pulse/LoonPulse.scriptable)，用 Scriptable 打开并导入。也可以新建脚本，粘贴 [LoonPulse.js 全文](https://raw.githubusercontent.com/changeCat/proxy-plugins/main/scriptable/loon-pulse/LoonPulse.js)，命名为 **Loon Pulse**。两种方法任选其一。
3. 在 Scriptable 运行 **Loon Pulse**，输入端口（默认 `9270`）和令牌。策略组可留空，自动请求间隔默认 30 分钟。点 **保存并预览**，核对分流模式和月累计用量。
4. 在主屏幕添加小号、中号或大号 Scriptable 小组件，长按选择 **编辑小组件**，将 **Script** 设为 **Loon Pulse**，**Parameter** 留空。可在脚本菜单里分别预览三种尺寸。

**更新旧版**时，在 Scriptable 里打开原脚本，用上方最新版 JS 全文替换并保存，运行一次核对右下角版本。旧版的 MCP 设置和流量缓存可以继续使用。

## 自动刷新与省电

点组件主体，选择 **连接、策略组与请求间隔**，在最后一栏填写 **5–1440** 之间的整数分钟。留空恢复默认 **30 分钟**。保存后立即采集一次，已保存的令牌可以留空沿用。

- **间隔建议**　日常查看月用量可保持 30 分钟，更重视省电可设为 60 分钟。频繁切换隧道时可缩短间隔，减少漏计。实际刷新由 [iOS 调度](https://scriptable.app/docs/reference/listwidget/#refreshafterdate)，可能晚于设定时间。
- **共享缓存**　小、中、大号共用最近一次请求时间。间隔内再次运行或预览尺寸只读缓存。离线或鉴权失败也按同一间隔重试，保留上次成功的读数。需要立即读取时选 **刷新并预览**。
- **按需连接**　每轮采集会调用多个 MCP 接口，期间不启动后台轮询或心跳。若 Loon 分配了会话 ID，采集结束或出错时会按 [MCP 规范](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#session-management) 请求结束该会话。服务端可能不支持主动结束。组件不会断开 Loon 隧道。
- **节点测速**　同一节点的自动测速间隔至少 1 小时，检测到新节点时会测速。无法获得结果时显示“未测得”。选 **重新测速并预览** 可立即重测。

## 数据说明

- **本月已用**合计本月记录到的直连和代理流量，包含上传和下载。首次采样会计入本月开始的当前会话用量。此前结束的连接无法补回，两次采样之间重连也可能漏计。跨月未断开时，以新月的第一次读数作为基线。
- **直连 / 代理**与本月已用和占比图使用同一组数据，例如 `20.6GB / 1.6GB` 表示本月记录到的直连用量为 20.6 GB，代理用量为 1.6 GB。两项分别换算成 MB 或 GB，显示值独立四舍五入。重新连接后继续累计。
- **节点**在分流模式下默认模拟匹配 `www.google.com` 的策略，再逐层查找已选节点。模拟匹配不会访问该网站。不同目的地可能走不同节点，可在 **连接、策略组与请求间隔** 中指定要显示的组。
- **连接状态**　右上角“正常”表示上次采集读取到了隧道状态。在中号和大号组件上可点底栏打开 Loon。
- **本机存储**包括钥匙串中的连接设置和 Scriptable 本地目录中的最近读数、节点名及统计记录。脚本只向 `http://127.0.0.1:<端口>/mcp` 发送 MCP 请求。不要把个人令牌写进源码或提交到仓库。

## 版本与离线测试

修改源码后，在仓库根目录运行 `node scriptable/loon-pulse/stamp-version.cjs`，同步发布版本和安装包。

在仓库根目录运行 `node --test scriptable/loon-pulse/test/widget.test.cjs`。测试使用模拟数据，无需连接手机。
