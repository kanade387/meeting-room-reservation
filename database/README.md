# 数据库与后端接入

数据库使用 Node.js 24 内置的 SQLite，文件默认位于 `database/meeting-room.sqlite`。设置 `MEETING_ROOM_DB` 可以为每位组员指定独立文件。运行 `npm run db:init` 初始化表、索引和两间样例会议室。已有数据上的重复初始化会保留记录。若 PowerShell 拦截 `npm.ps1`，可改用 `npm.cmd`。

需要联调登录和预约历史时，运行 `npm run db:demo`。此命令在本地生成预约用户 `demo-user`、管理员 `demo-admin`，两者的演示密码均为 `demo123`。同时加入待审批、已通过、已驳回、已取消、已使用和未使用的预约样例。普通初始化不创建账号。其他账号可在初始化后通过 `createAccount` 写入，密码以带随机盐的 scrypt 哈希保存。

## 接口接入

| 模块 | 导出 | 调用约定 |
| --- | --- | --- |
| `connection.js` | `openDatabase`、`initializeDatabase` | 服务启动时打开一次连接并启用外键约束，退出时关闭。 |
| `accounts.js` | `createAccount`、`findAccount`、`verifyPassword` | 登录查询拿到 `{id, username, role, passwordHash}` 后校验密码，HTTP 响应只返回身份字段。 |
| `rooms.js` | `listRooms`、`getRoom`、`createRoom`、`updateRoom`、`deleteRoom` | 房间写操作由管理员路由授权。更新支持部分字段。删除后从目录移除，原预约仍关联原会议室，房号可以重新使用。 |
| `reservations.js` | `listAvailableRooms`、`createReservation`、`listReservations`、`getReservation`、`reviewReservation`、`cancelReservation`、`recordUsage` | 预约读写所需的账号 ID 由后端会话提供。返回字段与 [接口约定](../docs/api.md) 一致。 |

数据访问函数的首个参数是数据库连接，密码校验只接收密码和哈希。房间 ID、预约 ID、用户 ID、小时和人数使用数字。参考调用方式：

```js
const account = findAccount(db, username);
const valid = account && verifyPassword(password, account.passwordHash);
const reservations = listReservations(db, session.userId, { scope: 'mine', status: 'pending' });
const approved = reviewReservation(db, session.userId, reservationId, { decision: 'approved' });
```

日期按会议地点的本地日期保存，使用登记以中国标准时间判断会议是否结束。审批与取消等事件时间以 UTC 保存。待审批和已通过的预约占用时段，已驳回和已取消的预约释放时段。预约提交使用 `BEGIN IMMEDIATE` 在同一写事务内完成容量和重叠检查及插入。审批通过时会再次校验房间是否存在、容量是否足够。预约人可直接取消本人已通过且尚未登记使用情况的预约。审批时间和历史记录均会保留。

对于业务异常，后端可以按 `DataError.code` 映射 HTTP 响应。建议将 `TIME_CONFLICT`、`INVALID_RESERVATION_STATE`、`ROOM_NUMBER_EXISTS` 映射为 409，将 `CAPACITY_EXCEEDED` 和无效输入映射为 422，将 `*_NOT_FOUND` 映射为 404，将 `FORBIDDEN` 映射为 403。

运行 `npm run db:test` 验证初始化、外键、权限、状态流转及两条独立连接同抢时段。测试使用临时数据库。
