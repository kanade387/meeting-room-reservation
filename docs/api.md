# 接口与业务规则

路径统一以 `/api` 开头，JSON 使用 camelCase，成功响应为 `{"data": ...}`，失败响应为 `{"error":{"code":"TIME_CONFLICT","message":"所选会议室在该时段已被占用"}}`。登录后，浏览器通过同源会话 Cookie 发送身份。会话有效期为 8 小时，重启服务后需要重新登录。

## 接口

| 方法与路径 | 调用角色 | 输入和输出 |
| --- | --- | --- |
| `GET /api/health` | 开发自检 | 返回 `data.status`。 |
| `GET /api/rooms` | 用户、管理员 | 返回会议室数组。 |
| `GET /api/rooms/history` | 管理员 | 返回所有会议室创建记录，包括已删除记录，并附带 `createdAt` 和 `deletedAt`。旧记录的创建时间可能为 `null`。 |
| `POST /api/auth/login` | 访客 | 验证 `username, password, role`，返回 `{id, username, role}` 并设置会话 Cookie。 |
| `POST /api/auth/logout` | 所有角色 | 清除会话，返回 204。 |
| `POST /api/rooms` | 管理员 | 输入 `name, roomNumber, capacity, area, purpose`，返回新建会议室和状态码 201。 |
| `PATCH /api/rooms/:id` | 管理员 | 可传要修改的字段，返回更新后的会议室。 |
| `DELETE /api/rooms/:id` | 管理员 | 从可用目录移除会议室并释放房号，保留历史预约关联，返回 204。 |
| `GET /api/rooms/available` | 用户、管理员 | 查询参数 `meetingDate, startHour, endHour, attendeeCount`，返回符合条件的会议室数组。 |
| `POST /api/reservations` | 用户、管理员 | 输入 `roomId, meetingDate, startHour, endHour, attendeeCount, subject`，返回新建预约和状态码 201。 |
| `GET /api/reservations?scope=mine` | 用户、管理员 | 返回当前账号的预约。可使用 `status` 筛选。 |
| `GET /api/reservations?scope=all` | 管理员 | 返回所有预约。可使用 `status, usageStatus` 筛选。 |
| `GET /api/reservations/:id` | 预约人、管理员 | 返回单条预约及审批信息。 |
| `POST /api/reservations/:id/review` | 管理员 | `decision` 为 `approved` 或 `rejected`，驳回时提供 `rejectionReason`。 |
| `POST /api/reservations/:id/cancel` | 预约人 | 直接取消本人已通过预约，返回更新后的记录。 |
| `PATCH /api/reservations/:id/usage` | 管理员 | 为已结束的已通过预约登记 `usageStatus`，可取 `used` 或 `unused`。 |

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
