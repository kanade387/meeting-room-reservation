export const demoAccounts = {
  user: { id: 1, username: 'demo-user', password: 'demo123', role: 'user' },
  admin: { id: 2, username: 'demo-admin', password: 'demo123', role: 'admin' },
};

const initialRooms = [
  { id: 1, name: '晨光会议室', roomNumber: 'A101', capacity: 8, area: 24, purpose: '小组讨论' },
  { id: 2, name: '青松会议室', roomNumber: 'B201', capacity: 16, area: 48, purpose: '部门会议' },
];
const storageKey = 'meeting-room-demo-v1';

export function localDate(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-');
}

export function isEnded(reservation, now = new Date()) {
  const today = localDate(now);
  return reservation.meetingDate < today ||
    (reservation.meetingDate === today && reservation.endHour <= now.getHours());
}

function activeConflict(reservations, roomId, slot) {
  return reservations.some((item) =>
    item.roomId === roomId && item.meetingDate === slot.meetingDate &&
    ['pending', 'approved'].includes(item.status) &&
    item.startHour < slot.endHour && slot.startHour < item.endHour);
}

function validateSlot(slot) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slot.meetingDate) ||
      !Number.isInteger(slot.startHour) || !Number.isInteger(slot.endHour) ||
      slot.startHour < 0 || slot.endHour > 24 || slot.endHour <= slot.startHour) {
    throw new Error('请选择同一天内连续的整小时时段。');
  }
  if (!Number.isInteger(slot.attendeeCount) || slot.attendeeCount < 1) {
    throw new Error('请输入至少 1 人的整数人数。');
  }
}

function initialState() {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const reviewedAt = new Date(yesterday.getTime() - 86400000).toISOString();
  return {
    rooms: initialRooms,
    lastRoomId: initialRooms.length,
    lastReservationId: 1,
    reservations: [{
      id: 1, userId: 1, roomId: 1, roomName: initialRooms[0].name, meetingDate: localDate(yesterday),
      startHour: 9, endHour: 10, attendeeCount: 4, subject: '项目例会', status: 'approved',
      createdAt: reviewedAt, reviewedAt, rejectionReason: null, cancelledAt: null, usageStatus: null,
    }],
  };
}

export function createDemoApi(storage) {
  let currentUser;
  const read = () => JSON.parse(storage.getItem(storageKey)) ?? initialState();
  const write = (state) => storage.setItem(storageKey, JSON.stringify(state));

  function requireRole(role) {
    if (!currentUser || (role && currentUser.role !== role)) throw new Error('当前账号没有该权限。');
  }

  function findReservation(state, id) {
    const item = state.reservations.find((reservation) => reservation.id === id);
    if (!item) throw new Error('预约记录不存在。');
    return item;
  }

  function requireOwner(item) {
    if (item.userId !== currentUser.id) throw new Error('仅预约人可以执行该操作。');
  }

  return {
    async login({ username, password, role }) {
      const account = demoAccounts[role];
      if (!account || account.username !== username || account.password !== password) {
        throw new Error('用户名或密码不正确，请使用该入口对应的演示账号。');
      }
      currentUser = { id: account.id, username: account.username, role: account.role };
      return currentUser;
    },
    async logout() { currentUser = undefined; },
    async rooms() { requireRole(); return read().rooms.filter((room) => !room.deleted); },
    async roomHistory() {
      requireRole('admin');
      return read().rooms.slice().reverse().map((room) => ({
        ...room, createdAt: room.createdAt ?? null, deletedAt: room.deletedAt ?? null,
      }));
    },
    async available(slot) {
      requireRole();
      validateSlot(slot);
      const { rooms, reservations } = read();
      return rooms.filter((room) => !room.deleted && room.capacity >= slot.attendeeCount &&
        !activeConflict(reservations, room.id, slot));
    },
    async book(body) {
      requireRole();
      validateSlot(body);
      const state = read();
      const room = state.rooms.find((item) => item.id === body.roomId && !item.deleted);
      if (!room) throw new Error('会议室已移除，请重新筛选。');
      if (room.capacity < body.attendeeCount) throw new Error('会议人数超过该会议室容量。');
      if (activeConflict(state.reservations, room.id, body)) throw new Error('所选会议室在该时段已被占用。');
      if (!body.subject.trim()) throw new Error('请输入会议主题。');
      const reservation = {
        ...body, id: ++state.lastReservationId, userId: currentUser.id, roomName: room.name,
        status: 'pending', createdAt: new Date().toISOString(), reviewedAt: null,
        rejectionReason: null, cancelledAt: null, usageStatus: null,
      };
      state.reservations.unshift(reservation);
      write(state);
      return reservation;
    },
    async reservations({ scope, status, usageStatus }) {
      requireRole(scope === 'all' ? 'admin' : undefined);
      return read().reservations.filter((item) =>
        (scope === 'all' || item.userId === currentUser.id) &&
        (!status || item.status === status) && (!usageStatus || item.usageStatus === usageStatus));
    },
    async reservation(id) {
      requireRole();
      const item = findReservation(read(), id);
      if (currentUser.role !== 'admin') requireOwner(item);
      return item;
    },
    async review(id, { decision, rejectionReason = '' }) {
      requireRole('admin');
      const state = read();
      const item = findReservation(state, id);
      if (item.status !== 'pending') throw new Error('该预约已处理。');
      if (!['approved', 'rejected'].includes(decision)) throw new Error('请选择审批结果。');
      if (decision === 'rejected' && !rejectionReason.trim()) throw new Error('请输入驳回理由。');
      item.status = decision;
      item.reviewedAt = new Date().toISOString();
      item.rejectionReason = decision === 'rejected' ? rejectionReason.trim() : null;
      write(state);
      return item;
    },
    async cancel(id) {
      requireRole();
      const state = read();
      const item = findReservation(state, id);
      requireOwner(item);
      if (item.status !== 'approved' || item.usageStatus) throw new Error('该预约当前无法取消。');
      item.status = 'cancelled';
      item.cancelledAt = new Date().toISOString();
      write(state);
      return item;
    },
    async usage(id, { usageStatus }) {
      requireRole('admin');
      const state = read();
      const item = findReservation(state, id);
      if (item.status !== 'approved' || !isEnded(item)) throw new Error('仅可登记已结束的通过预约。');
      if (!['used', 'unused'].includes(usageStatus)) throw new Error('请选择使用情况。');
      item.usageStatus = usageStatus;
      write(state);
      return item;
    },
    async saveRoom(id, body) {
      requireRole('admin');
      const state = read();
      if (state.rooms.some((room) => !room.deleted && room.id !== id && room.roomNumber === body.roomNumber)) {
        throw new Error('该房号已存在。');
      }
      const room = id == null ? { id: ++state.lastRoomId, createdAt: new Date().toISOString() }
        : state.rooms.find((item) => item.id === id && !item.deleted);
      if (!room) throw new Error('会议室不存在。');
      Object.assign(room, body);
      if (id == null) state.rooms.push(room);
      write(state);
      return room;
    },
    async deleteRoom(id) {
      requireRole('admin');
      const state = read();
      const room = state.rooms.find((item) => item.id === id && !item.deleted);
      if (!room) throw new Error('会议室不存在。');
      room.deleted = true;
      room.deletedAt = new Date().toISOString();
      write(state);
    },
  };
}
