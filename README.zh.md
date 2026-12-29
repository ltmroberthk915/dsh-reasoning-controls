# 高级推理控制

[English](README.md) · 社区版 **v0.4.8** · `dsh-reasoning-controls` · DSH Desktop 0.4.0-rc.1

在 DSH 的模型卡里配置模型能力，在对话的模型菜单里调整推理强度。OpenAI GPT‑6.2 Sol 和 Astra 还可按模型保存 Standard 或 Pro，单独切换当前会话的推理档位。

## 安装

1. 如果正在使用 `dsh-openai-reasoning-controls`、Better Reasoning Effort 或独立的推理模式补丁，请先停用它们。请勿同时启用多个写入推理模式或接管同一模型卡的插件。
2. 在 DSH 桌面端的插件管理中从 npm 添加 [`dsh-reasoning-controls`](https://www.npmjs.com/package/dsh-reasoning-controls)，或选择从 [GitHub 下载的安装包](https://github.com/ltmroberthk915/dsh-reasoning-controls/releases/download/v0.4.8/dsh-reasoning-controls-0.4.8.tgz)。启用后在“我的”里确认“高级推理控制”运行中。命令行用户可在目标配置中运行 `dsh plugin add dsh-reasoning-controls@0.4.8`。
3. 旧版保存在模型行的模式、档位、默认值继续有效。滑块开关和记忆优先使用新版设置，首次读取会回看旧版的本地偏好，不修改旧值。

## 使用

- **模型能力**　在“设置 → 模型”编辑提供商，展开模型选项。可手动编辑推理等级和输入类型。“自动适配”使用[模型知识库](docs/supported-models.md)和协议识别结果，可能向已配置的提供商查询模型目录。建议值直接填入支持的官方控件，可再修改。点模型卡的“保存”生效，点“取消”丢弃草稿。校验未通过时不会提交待写入的模式。
- **推理模式**　在已声明的 `gpt-6.2-sol` 或 `gpt-6.2-astra` 模型卡中选择继承默认、Standard 或 Pro。只有 OpenAI 官方端点的流式 Responses 请求应用这个选择。继承不添加模式字段，Pro 可能增加耗时和费用。不会自动添加模型。
- **会话档位**　打开输入框的模型菜单，直接拖动最下方的滑块。滑钮靠近档位时会提前吸附，拉开即可继续滑动。滑轨内实时预览档位。松手后吸附到最近的档位，“推理等级”同步更新。也可按上下键移到滑块，用左右键调档。蓝紫色马赛克轨道随档位填充，开启系统“减少动态效果”后亮点保持静止。支持的档位取自模型目录，和原生菜单同步。可选档位不足两个时滑块隐藏。可在模型设置底部关闭滑块。
- **恢复**　选择“继承默认”并保存可清除模式设置。停用插件会撤下插件控件和请求修正，已保存的 DSH 原生档位会保留。

以下预览使用示例数据离线渲染。

![原生模型卡中的推理模式和默认档位](docs/advanced-model-card.png)

![会话模型菜单中的滑块](docs/advanced-slider.png)

## 兼容范围

推荐 Sol 和 Astra 配置 `low / medium / high / xhigh / max`。这两款模型不支持关闭推理。旧映射中的 `minimal` 按 `low` 发送，`none`、`off` 和 `auto` 省略显式强度，由服务端选择默认值。不会自动重写用户的模型表。

仅对明确声明并经宿主核实的官方 Sol / Astra 流式请求进行兼容处理。Pro 把 SDK 纯档位更新的最后一个值放在顶层，保留消息、工具和其他更新。Standard 和继承保留受支持的动态档位。Chat Completions、Codex 和第三方网关不走上述改写。DSH 缺少逐模型插槽和请求体扩展点，当前使用设置页内的局部挂接和请求执行期间的临时 fetch 包装。升级 DSH 或 SDK 后应复测。

默认关闭后台自动填充、输入类型自动补写、强制档位和 User-Agent 改写。本地模型目录查询与开关信息走 DSH Connection 的所有者接口。服务端能否接受具体参数取决于实际模型和账号。本版验证使用模拟凭据、内存截获和本地回环，未发起线上推理。

## 开发与来源

使用 Node 22.19 或 24，运行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build` 和 `npm pack --ignore-scripts`。桌面 SDK 离线验证说明见 [English](README.md#offline-checks)。[版本记录](CHANGELOG.md)

基于 [HaoyueQin / Better Reasoning Effort v0.5.4](https://github.com/HaoyueQin/dsh-better-reasoning-effort/tree/2d68b65cc641cd85e95384c859a2bc3de23d9e08) 独立维护。合入 [v0.5.6](https://github.com/HaoyueQin/dsh-better-reasoning-effort/tree/5bd8a31f481ddd0fbfbf4b8fb3e0e67577ceca6a) 的模型库、官方档位填写和回归用例。滑块源自 [HanaAyane / dsh-reasoning-effort](https://github.com/HanaAyane/dsh-reasoning-effort)。保留原作者署名与 [MIT 许可](LICENSE)。社区项目，与 DeepSeek 和 OpenAI 无官方隶属关系。
