# 机房运维接入设计

第一期在部门门户新增「机房运维」。入口下有「报修记录」和「库存与维保」，从列表打开报修详情。济南算力中心属于中科信控。同一公司内获得运维授权的人可以查看该公司全部机房。每个公司的物料、实物、报修、截图、单据及搜索结果归属该公司空间。

## 页面和服务怎么接

- 在 `frontend/index.html` 增加导航，在 `frontend/js/main.js` 注册页面，在 `frontend/js/core/session.js` 的 `pageAllowed` 声明查看权限。具体页面、表单和事件处理放在 `frontend/js/features/operations/`。原型保留作交互参考，正式页面使用门户的导航、表单、弹窗和当前账号。
- 前端使用 `frontend/js/core/http.js` 的请求方法，复用会话、空间头和 CSRF 校验。切换空间时清除原空间的列表、搜索结果、展开行和附件预览，丢弃迟到的旧请求结果。
- 后端新增 `backend/app/features/operations/`，由 router、schemas 和 store 处理请求、校验和库存事务，在 `backend/app/main.py` 注册。库存列表按需请求，可用 `GET /api/operations/materials?q=...` 做服务端分页搜索；报修、附件、单件、出入库及返还由同一领域提供接口。工单可填写实际操作人，系统另外从登录会话记录提交账号；库存经办人从登录会话取得。
- 在 `backend/app/features/identity/access.py` 为每个方法和路径声明权限。读写均使用 `request.state.pool`；现有 `ScopedPool` 将已校验的公司空间和用户传入 PostgreSQL 事务。报表导出和附件下载同样走授权接口，文件落在空间私有目录。

## 第一期权限

| 建议权限 | 运维人员 | 吴洋（运维管理） |
| --- | --- | --- |
| `operations.read` 查看本空间报修、库存、单据和证据，导出可见报修 | 可以 | 可以 |
| `operations.report_update` 新建报修、追加现场操作和截图、提交归档 | 可以 | 可以 |
| `operations.inventory_manage` 维护物料、维保和单件信息，确认出入库、返还、盘点、冲销 | 只读 | 可以 |
| `operations.close_ticket` 复核、退回、确认归档 | 由吴洋处理 | 可以 |

以上是权限组建议值，系统管理员在现有系统管理页面按账号、空间分配。吴洋是首位业务管理人，代码按权限判断。外部运维账号只授所在空间运维组。现有超级管理员在选定空间有全权限，沿用项目已有的账号边界。

权限目录在 `backend/app/core/security.py`，系统管理权限树按服务端目录生成。新增操作需同时定义名称、动作和查看依赖。特别检查 `backend/app/features/identity/manage.py` 中基于 `ALL_ACTIONS` 派生的 readers、members、business-managers 初始组，显式排除运维模块，单独建立两类运维权限组。种子数据应保留现有人工授权。

## 六张业务表

| 表 | 记录 |
| --- | --- |
| ops_nodes | 机房、节点、在机部件清单、修订号。济南 Node 1 到 Node 16 跳过 Node 5。新增节点可套用 B200 标准配置。 |
| ops_tickets | 节点、所选部件快照、发现时间、负责人、下一步、状态。允许先按节点报修。 |
| ops_steps | 每步的实际操作人、登录账号、操作与登记时间、正文、截图清单。截图存放在本空间私有目录。 |
| ops_materials | 名称规格、单位、数量或逐件管理方式、备注。 |
| ops_units | 单件 ID、所属物料、可后补的 SN、维保方、到期日、当前状态。已登记的 SN 在同空间同物料中唯一。 |
| ops_movements | 一条实际变动及其过账后结存；可引用工单、送修原单、被冲销流水、换新前后的实物。数量型物料一笔可领用多件；逐件物料每笔对应一个实物。 |

全部六张表启用强制行级安全。跨表业务外键包含公司空间。过账时锁定物料、校验状态和数量、更新单件并追加流水，整个过程使用同一事务。客户端按单据生成请求 ID，重试同一单据返回已保存结果。按物料最新有效变动办理冲销。库存按流水计算，只统计可用、故障、待核实三种在库状态，送修中另计。厂家换新时记录两个单件编号，原件修回时复用原编号。

## 发布与验收

在 huairouCPU 的后端 Python 环境安装 pyproject.toml 声明的依赖（包括 Pillow）。迁移使用现有的管理 CLI 及部署侧私下配置的迁移连接，显式执行 `python -m app.features.identity.manage migrate`。新增迁移为 `005_operations.sql`。服务启动检查版本、校验和及六张表的强制 RLS。原型浏览器内容和测试库存不会自动导入。库房实物按双方核对的清单登记期初。

应用数据库角色为非表所有者、非超级用户、无 BYPASSRLS。迁移后核对以下最小权限；以下 psql 变量 `app_role` 应由部署人员指定为该环境实际的应用角色。若环境有宽泛的默认表授权，先收敛这六张表的授权。

```sql
REVOKE ALL ON ops_nodes,ops_tickets,ops_steps,ops_materials,ops_units,ops_movements FROM :"app_role";
GRANT SELECT ON ops_nodes,ops_tickets,ops_steps,ops_materials,ops_units,ops_movements TO :"app_role";
GRANT INSERT ON ops_nodes,ops_tickets,ops_steps,ops_materials,ops_units,ops_movements TO :"app_role";
GRANT UPDATE ON ops_nodes,ops_tickets,ops_units TO :"app_role";
-- PostgreSQL 对物料行执行 SELECT FOR UPDATE 需要至少一列的 UPDATE 权限。
GRANT UPDATE (note) ON ops_materials TO :"app_role";
GRANT EXECUTE ON FUNCTION ops_b200_parts() TO :"app_role";
```

在系统管理为指定的内部账号分配本公司的「机房运维管理」组。新建外部运维账号时勾选「仅授权所属公司的现场运维」，初始只有该公司的现场运维授权。新分组不会覆盖现有用户的授权。

回归入口为 `backend/tests/operations_check.py`，在 huairouCPU 使用一次性 PostgreSQL 测试容器和合成账号。重点核对重复过账、竞争领最后一件、原件修复、厂家换新、冲销、截图权限、跨公司搜索、归档后的写入限制。前端 PDF 使用当前账号可见的数据和受保护的截图生成。
