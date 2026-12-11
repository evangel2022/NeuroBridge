# R4 — 开源许可审查报告 / Open-Source Licence Review

审查日期：2026-12-11
项目：NeuroBridge Studio 0.1.0 Developer Preview
审查范围：随发布包分发的全部第三方资产与依赖

**审查结论：无阻断性许可冲突。存在一项需用户决策的事项（§7 应用自身许可证）。**

---

## 1. 大脑模型资产 — 最重要的一项

| 项目 | 内容 |
| --- | --- |
| 文件 | `public/models/brain.glb`（5,865,004 字节） |
| SHA-256 | `1e8d62f8579c195a85cf81790cd74b7d1d158e182f418767668089e209f0c478` |
| 数据集 | BodyParts3D 4.0（2013-05-16 发布，99% 多边形简化 IS-A 归档） |
| 权利方 | © The Database Center for Life Science (DBCLS) |
| 许可证 | **CC BY 4.0**（官方归档许可，2025-02-27 更新） |
| 准备方 | organui/brain-3d（MIT，仅限其应用代码） |

### 必需署名是否保留 —— 是

`THIRD_PARTY_NOTICES.md` §1 完整保留了 CC BY 4.0 要求的署名：

> BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.

同时包含：数据集 URL、获取日期、DOI（10.1093/nar/gkn613）、许可证快照、修改说明（分组、缩放、坐标轴转换、重算法线、示例配色、OBJ→GLB）。

### 应用内署名是否可见 —— 是

设置页 → "About & attribution" → "Model provenance and licence notices" 可展开查看完整说明。

### 修改声明（CC BY 4.0 要求）—— 已提供

`docs/reuse/BRAIN-MODEL-ATTRIBUTION.md` 明确记录了 45 个源网格合并为 19 个运行时结构的全部变换，并声明 NeuroBridge 在渲染时**覆盖了 GLB 自带的材质**。

### 许可链差异是否记录 —— 是

归档中遗留的 OBJ 头部声明 CC BY-SA 2.1 Japan，而当前官方许可为 CC BY 4.0。
`docs/reuse/bodyparts3d-archive-license.html.txt` 保留了带日期的许可页面快照，差异在 `BRAIN-MODEL-ATTRIBUTION.md` 中明示，不隐藏。

### 是否存在误标为自有资产 —— 否

`THIRD_PARTY_NOTICES.md` 明确写明："The MIT licence covers OrganUI's original application code only; it does not relicense the anatomy asset, which remains CC BY 4.0."

**判定：合规，可随发布包分发。**

---

## 2. FMA 结构标识

解剖结构使用 Foundational Model of Anatomy (FMA) 标识符（如 FMA72970）。

FMA 本体由 University of Washington 的结构信息学组维护，以 **CC BY 4.0** 发布。本项目仅使用**标识符字符串**（如 "FMA72970"）作为结构名称的稳定引用，不复制本体内容。

**判定：标识符本身不构成受版权保护的表达，且即便按 CC BY 4.0 处理，署名已在 `THIRD_PARTY_NOTICES.md` 中给出。合规。**

---

## 3. Python 运行时依赖

来源：`importlib.metadata` 实际读取（`scripts/audit-python-licenses.py`），非人工猜测。

| 包 | 版本 | 许可证 | 宽松？ |
| --- | --- | --- | --- |
| numpy | 2.3.5 | BSD-3-Clause | 是 |
| scipy | 1.18.1 | BSD-3-Clause | 是 |
| scikit-learn | 1.10.0 | BSD-3-Clause | 是 |
| pyedflib | 0.1.42 | BSD-3-Clause | 是 |
| joblib | 1.6.0 | BSD-3-Clause | 是 |
| threadpoolctl | 3.8.0 | BSD-3-Clause | 是 |
| pytest（仅测试） | 9.2.0 | MIT | 是 |

**未发现任何 copyleft 许可。** 全部为 BSD-3-Clause / MIT。

详细记录：`docs/r4-python-licenses.json`

---

## 4. npm 依赖

| 包 | 版本 | 许可证 |
| --- | --- | --- |
| react / react-dom | 19.3.1 | MIT |
| three | 0.187.0 | MIT |
| @react-three/fiber | 9.8.2 | MIT |
| @react-three/drei | 10.7.9 | MIT |
| echarts | 6.1.0 | Apache-2.0 |
| lucide-react | 1.89.0 | ISC |
| @tauri-apps/api / cli | 2.13.0 | Apache-2.0 OR MIT |
| tailwindcss | 4.3.5 | MIT |
| vite | 8.4.2 | MIT |
| typescript | 7.0.2 | Apache-2.0 |
| vitest | 5.1.2 | MIT |
| playwright-core（仅测试） | 1.65.2 | Apache-2.0 |

### 传递依赖中的 copyleft

| 包 | 许可证 | 性质 | 是否随包分发 |
| --- | --- | --- | --- |
| `lightningcss@1.33.0` | MPL-2.0 | Tailwind 的 CSS 转换器 | **否，仅构建时** |
| `lightningcss-win32-x64-msvc@1.33.0` | MPL-2.0 | 同上（原生二进制） | **否，仅构建时** |

MPL-2.0 是文件级 copyleft：只要不分发其代码即无义务，且即使分发也不影响本项目许可证。这两个包是 Vite 构建期依赖，未进入 `dist/`，未随应用分发。

其余 132 个传递依赖：MIT 107、Apache-2.0 11、Apache-2.0 OR MIT 3、BSD-3-Clause 3、ISC 5、0BSD 2、BlueOak 1。**全部宽松。**

详细记录：`docs/transitive-licenses.json`

---

## 5. Rust crate

依赖树统计（`cargo tree`）：**222 个 crate**，其中 207 个在 normal 依赖图中。

### 检测到的 MPL-2.0 crate

`cargo tree -e normal` 显示以下 crate 出现，**这些需要逐项判定**：

| crate | 版本 | 许可证 |
| --- | --- | --- |
| cssparser | 0.38.0 | MPL-2.0 |
| cssparser-macros | 0.7.1 | MPL-2.0 |
| selectors | 0.41.0 | MPL-2.0 |
| dtoa-short | 0.3.5 | MPL-2.0 |
| option-ext | 0.2.0 | MPL-2.0 |

### 判定：不随二进制分发 —— 已用两种方法独立验证

**方法一：依赖路径分析**

```
dom_query → tauri-utils
              ├── tauri-build v2.8.0  [build-dependencies]
              ├── tauri-codegen → tauri-macros (proc-macro) → tauri
              └── tauri-macros (proc-macro)
```

每一条到达 `dom_query`（`cssparser`/`selectors` 的父节点）的路径都经过 **build-dependencies** 或 **proc-macro** —— 二者都只在**编译期**运行，其代码不进入产物。

**方法二：二进制字符串扫描**（`scripts/audit-mpl-linkage.ps1`）

| crate | 特征字符串是否出现在 8.98 MB 二进制中 |
| --- | --- |
| cssparser | **absent** |
| selectors | **absent** |
| dtoa-short | **absent** |
| option-ext | **absent** |
| dom_query | **absent** |
| tauri-utils | PRESENT |
| tauri（阳性对照） | PRESENT |
| serde（阳性对照） | PRESENT |

阳性对照存在证明扫描方法有效；五个 MPL crate 全部缺失，证明其代码未编入发行版。

**结论：MPL-2.0 的五个 crate 均属于编译期工具链，不构成对发行程序的义务。**

> 说明：`cargo tree -e normal` 会沿 proc-macro 边继续展开，因此它们出现在 normal 树中；这是 Cargo 的呈现方式，不代表代码被链接。首次自动化审计因直接采信 normal 树而误报为 "NON-PERMISSIVE CRATE LINKED"，经上述两法复核后已更正。原始误报记录保留于 `docs/r4-rust-licenses.json` 以便追溯。

其余 Rust crate：MIT OR Apache-2.0 为主（643）、MIT（274）、Apache-2.0（86）、Unicode-3.0（66）等，**全部宽松**。

---

## 6. 示例 EEG 数据集

| 项目 | 内容 |
| --- | --- |
| 数据集 | PhysioNet EEG Motor Movement/Imagery Dataset 1.0.0 |
| DOI | 10.13026/C28G6P |
| 许可证 | **Open Data Commons Attribution License v1.0 (ODC-By 1.0)** |
| 要求 | 署名；允许商用与再分发 |

ODC-By 1.0 是署名型许可，**允许随发布包分发**，需保留 Schalk (2009) 引用。

**重要：数据集不纳入 Release Candidate 分发包**（见 §8）。开发者按 `DATASET.md` 自行下载并验证 SHA-256。

---

## 7. 应用自身许可证 —— 需用户决策

**当前状态：未声明。**

- 无 `LICENSE` 文件
- `package.json` 标注 `"license": "Apache-2.0"`，但**该文件不存在**
- `README.md` 写有 "Application source: Apache-2.0"

这是一个**必须由用户决定**的事项。本次审查按授权**未添加 LICENSE 文件，未替用户选择最终许可证**。

### 现状的风险

若在无 LICENSE 文件的情况下公开发布源码仓库，默认适用"保留所有权利"——开发者**无权**复制、修改或分发代码，与 Developer Preview 的意图相悖。

### 建议（需用户批准后执行）

1. 确认最终许可证（项目方向曾指向 Apache-2.0）
2. 由用户或法务确认版权持有者名称
3. 添加 `LICENSE` 文件
4. 保持 `THIRD_PARTY_NOTICES.md` 与之并存

**在此之前，发布建议为 READY_WITH_RESERVATIONS。**

---

## 8. 发布包内容建议

**应包含：**

- `neurobridge-studio.exe`（Rust/Tauri 外壳）
- `dist/`（编译后的前端）
- `py/nb_eeg/`（EEG 处理 Python 源码）
- `public/models/brain.glb` + `docs/reuse/`（CC BY 4.0 署名链）
- `THIRD_PARTY_NOTICES.md`
- 文档（README / INSTALL / QUICKSTART / DATASET / SCIENTIFIC-LIMITATIONS 等）
- `scripts/doctor.py`、`requirements.txt`

**不应包含：**

| 内容 | 原因 |
| --- | --- |
| `data/eegmmidb/`（193 MB） | ODC-By 允许分发，但体积过大且与源码包职责无关；由开发者按文档下载 |
| `data/models/*.npz` | 由开发者按 EXPERIMENT-REPRODUCIBILITY 自行训练生成 |
| `data/eegmmidb/SHA256SUMS.txt` 等下载残留 | 可再生 |
| `.eval/`、`.eval2/`、`.backup/` | 内部开发产物 |
| `node_modules/`、`src-tauri/target/` | 构建产物 |
| `*.tsbuildinfo` | 构建缓存 |

---

## 9. 审查结论

| 项目 | 状态 |
| --- | --- |
| 大脑模型 CC BY 4.0 署名 | **合规** |
| FMA 标识引用 | **合规** |
| Python 依赖（BSD/MIT） | **合规** |
| npm 依赖（MPL 仅构建期） | **合规** |
| Rust crate（MPL 仅编译期，经验证） | **合规** |
| EEG 数据集（ODC-By 1.0） | **合规，且不随包分发** |
| 应用自身许可证 | **未声明 —— 需用户决策** |
| 第三方资产误标为自有 | **未发现** |
| 许可冲突导致需暂停的资产 | **无** |

**结论：除应用自身许可证待定外，无阻断性问题。**
