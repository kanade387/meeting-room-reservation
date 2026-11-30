# 接口与业务规则

本文件是三人协作时使用的初始约定。标记为“待实现”的接口用于编写页面模拟响应和后端路由。路径统一以 `/api` 开头，JSON 使用 camelCase，成功响应为 `{"data": ...}`，失败响应为 `{"error":{"code":"TIME_CONFLICT","message":"所选会议室在该时段已被占用"}}`。

## 接口

| 方法与路径 | 调用角色 | 输入和输出 | 状态 |
| --- | --- | --- | --- |
| `GET /api/health` | 开发自检 | 返回 `data.status` | 已实现 |
| `GET /api/rooms` | 用户、管理员 | 返回会议室数组。当前骨架直接开放只读列表，接入登录后增加身份校验。 | 已实现列表 |
| `POST /api/auth/login` | 访客 | `username, password, role`，返回账号 ID 和实际角色。服务端核对所选入口角色，建立会话。 | 待实现 |
| `POST /api/auth/logout` | 用户、管理员 | 清除会话。 | 待实现 |
| `POST /api/rooms` | 管理员 | `name, roomNumber, capacity, area, purpose` | 待实现 |
| `PATCH /api/rooms/:id` | 管理员 | 与新增使用相同字段，可传要修改的字段。 | 待实现 |
| `DELETE /api/rooms/:id` | 管理员 | 标记删除，保留历史预约关联。 | 待实现 |
| `GET /api/rooms/available` | 用户、管理员 | 查询参数 `meetingDate, startHour, endHour, attendeeCount`，返回符合条件的会议室数组。 | 待实现 |
| `POST /api/reservations` | 用户、管理员 | `roomId, meetingDate, startHour, endHour, attendeeCount, subject`，返回新建预约。 | 待实现 |
| `GET /api/reservations?scope=mine` | 用户、管理员 | 返回当前账号的预约。可使用 `status` 筛选。 | 待实现 |
| `GET /api/reservations?scope=all` | 管理员 | 返回所有预约。可使用 `status, usageStatus` 筛选。 | 待实现 |
| `GET /api/reservations/:id` | 预约人、管理员 | 返回单条预约及审批信息。 | 待实现 |
| `POST /api/reservations/:id/review` | 管理员 | `decision` 为 `approved` 或 `rejected`，驳回时提供 `rejectionReason`。 | 待实现 |
| `POST /api/reservations/:id/cancel` | 预约人 | 直接取消本人已通过预约，返回更新后的记录。 | 待实现 |
| `PATCH /api/reservations/:id/usage` | 管理员 | 为已结束的已通过预约登记 `usageStatus`，可取 `used` 或 `unused`。 | 待实现 |

会议室响应示例：

```json
{
  "data": [
    {
      "id": 1,
      "name": "晨光会议室",
      "roomNumber": "A101",
      "capacity": 8,
      "area": 24,
      "purpose": "小组讨论"
    }
  ]
}
```

预约响应对象包含 `id, userId, roomId, roomName, meetingDate, startHour, endHour, attendeeCount, subject, status, createdAt, reviewedAt, rejectionReason, cancelledAt, usageStatus`。审批或取消未发生时，相应时间字段为 `null`。使用情况尚未登记时，`usageStatus` 为 `null`。

## 共用规则

- 预约日期为 `YYYY-MM-DD`。开始与结束以整小时表示。同一天内结束必须晚于开始，`24` 表示当日结束。按 `[startHour, endHour)` 判定重叠，前一场的结束时间可以等于后一场的开始时间。
- 默认待审批和已通过都占用时段，驳回或取消后释放。提交时在同一写事务内重新检查会议室、时段和容量并写入。容量不足返回 `422 CAPACITY_EXCEEDED`，时间重复返回 `409 TIME_CONFLICT`，前端弹窗显示响应中的消息。
- 用户 ID 和角色均从服务端会话获取。管理员包含普通用户全部权限。审批仅作用于待审批状态，驳回须记录理由。取消保留审批信息，已登记使用的记录保持历史状态。
- 数据库使用用户、会议室、预约三张表。预约通过外键关联用户和房间，查询时组合展示字段。管理员手工登记使用情况是本项目对题目中“查看实际使用情况”的基础实现约定。
