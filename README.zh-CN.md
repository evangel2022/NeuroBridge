# NeuroBridge Studio

[English](README.md) · **简体中文**

**一个用于探索真实 EEG 数据与交互式解剖脑模型的桌面工作站 —— 附带可检查、可验证、可复现的按受试者运动想象分类器。**

| | |
| --- | --- |
| **开发者** | **Lei Meng** |
| **电子邮箱** | **evangel2022@163.com** |
| 许可证 | [Apache-2.0](LICENSE) |
| 版本 | 0.1.0 · Developer Preview |
| 平台 | Windows 11 x64 |

[![BrainTwin Studio —— 真实录制 EEG 驱动 3D 脑模型](docs/demo/02-braintwin-real-eeg.png)](docs/demo/02-braintwin-real-eeg.png)

NeuroBridge Studio 回放录制的 EEG 文件，提取频段特征，对运动想象进行分类，并用实测的头皮数据驱动一个逼真的 3D 脑模型。全部在本机运行，不向任何服务器发送数据。

> **这是研究与演示工具，不是医疗设备。**
> 它不能读取思想，不提供任何临床建议。
> 3D 叠加层是**传感器空间示意**，不是脑源定位。
> 在看到任何内容下结论前，请先阅读 [SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md)。

---

## 目录

- [功能](#功能)
- [数据链路](#数据链路)
- [快速开始](#快速开始)
- [数字，如实陈述](#数字如实陈述)
- [这不是什么](#这不是什么)
- [开发](#开发)
- [第三方资产与许可证](#第三方资产与许可证)
- [文档](#文档)
- [状态](#状态)

---

## 功能

### 交互式 3D BrainTwin

包含 19 个解剖结构的三维脑模型（BodyParts3D，CC BY 4.0），支持真实光照、旋转/缩放/平移、结构拾取、解剖树、隐藏/隔离，以及六个具名解剖视图。

![BrainTwin Studio](docs/screenshots/02-braintwin-studio-1920x1080.png)

### 真实 EEG，而非演示动画

加载 PhysioNet EDF+ 录制文件后，脑模型响应的是**该文件电极上实测的**频段功率 —— δ θ α β γ —— 以 20 Hz 刷新。

![Signal Lab](docs/screenshots/03-signal-lab-1920x1080.png)

### 对不确定性诚实的分类器

CSP + 收缩 LDA，按受试者训练。当决策边界裕度不足时，面板显示 **Uncertain — rejected（不确定 —— 已拒绝）**，而不是硬猜一个标签。

| 接受的预测 | 拒识状态 |
| --- | --- |
| ![](docs/demo/04-panel-classification.png) | ![](docs/demo/08-rejection-state.png) |

### 频谱分析

Welch 功率谱密度、频段阴影、五个积分频段功率、逐通道对比与实时频谱。

![Frequency Analysis](docs/screenshots/04-frequency-analysis-1920x1080.png)

---

## 数据链路

```
   EDF / EDF+ 文件                            内置合成信号发生器
   (PhysioNet eegmmidb)                      (确定性，可复现)
          │                                          │
          └──────────────┬───────────────────────────┘
                         ▼
             Python 侧车进程  (py/nb_eeg/)
             ├── EDF 解析与校验
             ├── 陷波 · 零相位带通 · 重参考
             ├── 伪迹检测
             ├── Welch PSD → 五个频段功率
             └── CSP + 收缩 LDA  → 标签、裕度、拒识
                         │  stdio 上的行分隔 JSON
                         ▼
             Rust / Tauri 桥接  (src-tauri/src/lib.rs)
                         │  异步 Tauri 命令
                         ▼
             React 界面  (src/)
             ├── ReplayController  → 传输控制、预取、延迟统计
             ├── frameAdapter      → 传感器空间 → 叠加层映射
             └── three.js 场景     → 脑表面、电极、相机
```

重量级 DSP 在**独立的 Python 进程中**运行，界面永不阻塞。实测：60 FPS 渲染，
p95 帧往返延迟约 11 ms。

---

## 快速开始

```bash
# 1. 检查环境
python scripts/doctor.py

# 2. 安装 Python 依赖（BSD-3-Clause）
python -m pip install -r requirements.txt

# 3. 运行桌面应用（预编译版）或自行构建
.\neurobridge-studio.exe
# 或从源码构建：
npm install && npm run tauri:build

# 4. 获取一小份真实 EEG 样本（约 10 MB，已验证 SHA-256）
python scripts/fetch_eegmmidb.py --subjects 4,7 --runs R03,R07
```

然后：**BrainTwin Studio → EEG data source → S004 / R03 → Load recording → Play**。

完整说明见 [INSTALL.md](INSTALL.md) · 五分钟上手见 [QUICKSTART.md](QUICKSTART.md) ·
从源码构建见 [BUILD.md](BUILD.md)

---

## 数字，如实陈述

| 指标 | 数值 |
| --- | --- |
| 跨会话平衡准确率 | **0.6546** |
| 同会话平衡准确率 | 0.6906 *（弱证据 —— 试次时间相关）* |
| 研究目标 | ≥ 0.70 —— **未达到** |
| 受试者 / 试次 | 16 / 600 |
| 个体显著受试者 | 16 人中的 3 人 |

数据来自 PhysioNet EEG 运动/运动想象数据集（ODC-By 1.0），左手 vs 右手想象任务，
留一 run 交叉验证。

**为什么没达到 0.70：** 运动想象的可解码性个体差异极大。S004 达 0.897；S003 恰好
在随机水平 0.500。平均即 0.6546。**没有为了让数字好看而做任何调参** —— 详见
[SCIENTIFIC-LIMITATIONS.md](SCIENTIFIC-LIMITATIONS.md) §1。

自行复现：[EXPERIMENT-REPRODUCIBILITY.md](EXPERIMENT-REPRODUCIBILITY.md)

---

## 这不是什么

- ❌ **不是脑源定位。** 脑模型上的高亮显示的是头皮电极实测的频段功率，投影到最近的
  解剖区域。左侧顶叶"亮起"**不**代表左侧顶叶在激活。
- ❌ **不是医疗设备。** 无诊断、无治疗、不可用于临床。
- ❌ **不能读心。** 它只对一个人、基于录制的研究数据，区分两种想象的手部动作。
- ❌ **不接管实时硬件。** 它回放文件；不读取任何 EEG 设备。

---

## 开发

```bash
npm test                                         # 38 个 TypeScript 测试
cd py && python -m pytest tests -q               # 48 个 Python 测试
cargo test --manifest-path src-tauri/Cargo.toml  # 10 个 Rust 测试
```

**技术栈：** Tauri 2 · React 19 · TypeScript · three.js / React Three Fiber ·
ECharts · Tailwind CSS 4 · Python 3.11+（scipy、scikit-learn、pyedflib）

```
src/          React 界面、3D 场景、EDF 解析器、回放控制器
py/nb_eeg/    DSP、分段、CSP+LDA、校准、实验运行器
src-tauri/    Rust 外壳 + Python 侧车桥接
scripts/      环境诊断、数据集下载、审计、验证
docs/         模型溯源、许可审计、截图
```

---

## 第三方资产与许可证

| 资产 | 许可证 | 署名 |
| --- | --- | --- |
| **解剖模型**（BodyParts3D 4.0） | **CC BY 4.0** | © 日本生命科学数据库中心（DBCLS） |
| 模型加工（organui/brain-3d） | MIT | © OrganUI 贡献者 |
| PhysioNet EEGMMIDB（可选数据） | ODC-By 1.0 | Schalk, G. (2009) |
| Python 依赖（numpy、scipy、scikit-learn、pyedflib） | BSD-3-Clause | — |
| Rust / npm 依赖 | MIT / Apache-2.0 / ISC | — |

> **解剖模型不受 Apache-2.0 许可证覆盖。**
> BodyParts3D, © The Database Center for Life Science licensed under
> [CC Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)。
> 修改说明：45 个源网格合并为 19 个结构、重定心并缩放、坐标轴转为 Y-up、重算平滑法线、
> 赋予示意配色、渲染时覆盖材质。

软件中显示的所有 EEG 录制均来自 PhysioNet EEG 运动/运动想象数据集，以 **ODC-By 1.0**
分发。该数据集**不随本项目分发**；若您自行下载，归属义务由您承担：

> Schalk, G. (2009). EEG Motor Movement/Imagery Dataset (version 1.0.0).
> PhysioNet. https://doi.org/10.13026/C28G6P

完整声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [NOTICE](NOTICE) ·
许可审计见 [docs/R4-LICENCE-REVIEW.md](docs/R4-LICENCE-REVIEW.md) ·
模型溯源见 [docs/reuse/](docs/reuse/)

### 应用自身许可证

**Apache License 2.0** —— 见 [LICENSE](LICENSE)。

```
Copyright 2026 Lei Meng

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0
```

该许可覆盖 NeuroBridge Studio 源码与编译后的 Windows 应用。**不覆盖第三方组件** ——
特别是解剖脑模型（CC BY 4.0，DBCLS）**不是** Apache-2.0，**也不**属于 Lei Meng 的版权。
详见 [NOTICE](NOTICE) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## 文档

| | |
| --- | --- |
| [English](README.md) | 英文说明 |
| [INSTALL](INSTALL.md) | 安装与故障排查 |
| [QUICKSTART](QUICKSTART.md) | 五分钟上手 |
| [BUILD](BUILD.md) | 从源码构建、运行测试 |
| [DATASET](DATASET.md) | 数据、许可证、通道要求 |
| [SCIENTIFIC-LIMITATIONS](SCIENTIFIC-LIMITATIONS.md) | 这些数字意味着什么 |
| [EXPERIMENT-REPRODUCIBILITY](EXPERIMENT-REPRODUCIBILITY.md) | 重新训练与验证 |
| [KNOWN-LIMITATIONS](KNOWN-LIMITATIONS.md) | 当前已知不足 |
| [SECURITY](SECURITY.md) | 数据处理、网络、漏洞报告 |
| [CHANGELOG](CHANGELOG.md) | 变更记录 |
| [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES.md) | 第三方署名 |

---

## 状态

**0.1.0 Developer Preview** —— 已在 Windows 11 上验证：
30 分钟真实挂钟稳定性（0 次停滞、0 错误）、96 个自动化测试通过、科学审计 11/11。

已知限制：单条录制约 123 秒，因此连续播放需重新开始循环。见
[KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)。

---

## 联系方式

**开发者：** Lei Meng
**电子邮箱：** [evangel2022@163.com](mailto:evangel2022@163.com)
**仓库地址：** <https://github.com/evangel2022/NeuroBridge>
