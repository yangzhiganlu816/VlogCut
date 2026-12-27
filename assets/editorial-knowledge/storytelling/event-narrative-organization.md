# Event Narrative Organization（跨题材事件与叙事组织）

- **目的**：在保留真实拍摄时间序的同时，按自然日常、校园记录、旅行移动或美食制作等不同题材灵活组织事件结构，不强套高潮或三幕模板。
- **适用场景**：校园日常、松弛生活碎片、跨设备多天旅行、美食制作过程与主题记录。
- **不适用场景**：给安静记录片强行制造冲突反转，或在缺少真实拍摄时间时将文件修改时间当成真实先后顺序。
- **所需画面证据**：各事件关键候选的 `inspect.report`、`events.list` 与开场/收尾片段的真实视听证据。
- **可用 VlogCut 操作**：`events.submit`、`events.list`、`events.get`、`sequence.validate`。
- **常见错误**：事件改名导致原关系丢失；把缺少建立镜头的孤立细节直接当作事件主线而不标注内容缺口；把同文件不同高光强行绑进同一事件。
- **简洁示例**：校园Vlog先用 `hook_then_chronological` 放置有趣反应作抓手，再按真实课间→操场→食堂时序推进，并标出缺少环境建立镜头的缺口。
- **证据级别**：出版纪录片教材与 VlogCut 规范整理（`published_craft_literature_and_editorial_synthesis`）
- **来源参考**：Rabiger & Hermann *Directing the Documentary*（Focal Press/Routledge）；Bill Nichols *Introduction to Documentary*（Indiana Univ. Press）；Bordwell, Thompson & Smith *Film Art: An Introduction*；VlogCut `events.*`。
- **证据边界**：按题材灵活组织纪录结构与尊重真实时序来自纪录片与电影叙事教材，不含逐帧时间码；`hook_then_chronological` 与 `events.submit` 属 VlogCut 工程结构规范，严禁拿文件修改时间充当真实拍摄时序。

## 适用条件

适合校园日常、松弛生活碎片、跨设备多天旅行、美食制作及主题记录等跨题材素材组织；严禁对安静纪录片强套冲突反转或在缺失真实拍摄时间时误用文件修改时间排序。

## 反例与禁止

- 禁止随意更改已有事件名导致上游关联关系丢失。
- 禁止把缺少建立镜头的孤立细节直接当成完整事件主线而不标注内容缺口。
- 禁止把同一文件中互不关联的不同高光硬绑进同一事件或强套三幕高潮。

## 来源参考

- Michael Rabiger & Courtney Hermann, *Directing the Documentary*（Focal Press/Routledge，纪实结构组织）。
- Bill Nichols, *Introduction to Documentary*（Indiana Univ. Press, 2001–2017）。
- David Bordwell, Kristin Thompson & Jeff Smith, *Film Art: An Introduction*（McGraw-Hill，叙事时间与因果）。
- VlogCut 事件接口：`inspect.report`、`events.submit`、`events.list`、`events.get`、`sequence.validate`。

## 证据边界

教材提供的是纪实时间序与主题组织原则；`events.*` 字段及缺失建立镜头缺口标记为 VlogCut 工程机制，排序与因果关系仍须结合真实画面和音轨证据验证。
