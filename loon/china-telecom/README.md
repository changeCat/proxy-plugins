# 中国电信余量 · Loon

插件管理本人账号的查询 Cookie，配对后由 Scriptable 直接向电信查询话费和流量。同时，打开电信 App 的余额页和套餐余量页时，插件会分别保存该页的余量（分、KB）和数据时间。接口适配依据公开的小组件实现，当前 App 版本、省份和账号是否支持这些接口需在手机上核对。[电信字段参考](https://gist.github.com/braziliany/8409bfbda3c43443dcc489e84e5e714d)

## 安装

1. 使用 Loon 3.5.1 (983) 或更新版本，复制[中国电信余量插件地址](https://raw.githubusercontent.com/changeCat/proxy-plugins/main/loon/china-telecom/china-telecom.plugin)，在 Loon 插件列表中按 URL 添加并启用。Loon 会自动下载配套脚本。
2. 在插件参数设置“小组件配对码”。用密码管理器生成 20–128 位字母数字组合，随后在 Scriptable 中输入同一串。单账号保留默认别名 `default`。
3. 启用 Loon、脚本和 HTTPS 解密，并信任本机的 Loon 证书。先在 Safari 打开 `https://telecom-widget.invalid/v1/health`，应看到 `{"version":1}`。这是 Loon 请求脚本生成的响应。域名使用保留的 `.invalid` 后缀，在插件内映射到回环地址。
4. 将本人用于 `e.dlife.cn` 查询的有效 Cookie 值填入“本人账号查询 Cookie”，保存插件设置，手动运行“保存本人查询凭据”。看到已保存后清空该输入项并保存设置。凭据已写入当前别名的 Loon 本机存储。新凭据按同样步骤覆盖并递增版本。请在本机配置中完成这一步，避免在同步配置或分享的插件文件中保存 Cookie。
5. 运行[配套小组件](../../scriptable/china-telecom/)，配对后直接查询电信。小组件显示“电信查询成功”表示两项查询都收到了可识别的新结果。若还没有可用 Cookie，先在电信 App 内分别打开余额和流量详情，也能测试本机结果读取。

当前适配同一时间使用一个账号。别名是手动设置的存储位置，插件无法识别当前手机号码。切换号码前请先停用插件，为新号码设置单独别名和配对码，再启用并重新打开两个查询页，以免混入原账号的数据。

## 接口及故障判断

| 请求 | 返回 |
| --- | --- |
| `GET /v1/health` | 版本号，可用于单独检查 Loon 本机接口 |
| `GET /v1/credential/china_telecom/{account}` | 当前账号的凭据和版本，配对成功才可读取。未配置返回 404，配对不符返回 403，插件未设配对码返回 503 |
| `GET /v1/usage/china_telecom/{account}` | 需要在请求头提供配对码，别名必须等于插件设置值。返回两项指标，每项含 `value`、`updatedAt` 和 `status` |

独立查询使用固定的 `https://e.dlife.cn/user/balance.do` 和同域的 `/user/package_detail.do`。余额读取 `totalBalanceAvailable`。流量按套餐名称汇总通用条目，排除定向流量，明细无法确认时使用 `totalCommon` 和 `usageCommon`。失败时保留上次确认的通用流量。旧版含定向的历史合计在升级后失效。测试被动结果读取时，可查看 Loon 是否命中“保存电信余量”。

当前版本的凭据来源为手动配置。仅打开电信 App 可以更新已适配页面的余量记录；在 App 中重新登录后，独立查询需要在步骤 4 保存更新的凭据。主动续期流程尚待验证。

可以反馈 App 版本、页面名称、域名、路径、状态码和脱敏字段结构。日志和反馈均应省略完整请求、响应、手机号及认证信息。
