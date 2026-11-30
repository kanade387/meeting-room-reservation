import { makeApi } from './api.js';
import { demoAccounts, isEnded, localDate } from './demo.js';

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const demo = params.get('mode') !== 'api';
const role = params.get('role') === 'admin' ? 'admin' : 'user';
const api = makeApi(demo, demo ? localStorage : undefined);
const statuses = { pending: '待审批', approved: '已通过', rejected: '已驳回', cancelled: '已取消' };
const usages = { used: '已使用', unused: '未使用' };
const titles = { rooms: '会议室', mine: '我的预约', all: '全部预约', manage: '管理会议室' };
const searchForm = $('#search-form');
const dialog = $('#dialog');
let user;
let view = 'rooms';
let criteria = null;
let showRoomHistory = false;
let loadId = 0;

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action, className = 'secondary') {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', (event) => run(event.currentTarget, action, '#notice'));
  return node;
}

function message(selector, text = '') {
  const node = $(selector);
  node.textContent = text;
  node.hidden = !text;
}

async function run(control, action, errorSelector) {
  control.disabled = true;
  message(errorSelector);
  try {
    await action();
  } catch (error) {
    message(errorSelector, error.message);
  } finally {
    control.disabled = false;
  }
}

function onSubmit(form, action, errorSelector) {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    run(event.submitter ?? form.querySelector('[type="submit"]'), () => action(values), errorSelector);
  });
}

const hour = (value) => `${String(value).padStart(2, '0')}:00`;
const timeslot = (item) => `${item.meetingDate} · ${hour(item.startHour)}–${hour(item.endHour)}`;
const dateTime = (value) => value ? new Date(value).toLocaleString('zh-CN') : '—';

function showDialog(title, ...content) {
  $('#dialog-title').textContent = title;
  $('#dialog-body').replaceChildren(...content);
  message('#dialog-error');
  if (!dialog.open) dialog.showModal();
}

function details(items) {
  const list = element('dl', '', 'details');
  for (const [label, value] of items) {
    list.append(element('dt', label), element('dd', String(value ?? '—')));
  }
  return list;
}

function empty(container, text) {
  container.replaceChildren(element('p', text, 'empty'));
}

function renderRooms(rooms, slot) {
  const container = $('#room-list');
  if (!rooms.length) {
    empty(container, slot ? '没有符合条件的会议室，请调整日期、时段或人数。' : '暂无会议室。');
    return;
  }
  container.replaceChildren(...rooms.map((room) => {
    const card = element('article', '', 'panel card');
    card.append(element('p', room.roomNumber, 'room-number'), element('h3', room.name),
      element('p', `${room.capacity} 人 · ${room.area} ㎡`), element('p', room.purpose));
    if (slot) card.append(button('预约', () => openBooking(room, slot), ''));
    return card;
  }));
}

function openBooking(room, slot) {
  const form = element('form');
  const label = element('label', '会议主题');
  const input = element('input');
  input.name = 'subject';
  input.required = true;
  label.append(input);
  const submit = element('button', '提交预约');
  submit.type = 'submit';
  form.append(label, submit);
  onSubmit(form, async ({ subject }) => {
    if (!subject.trim()) throw new Error('请输入会议主题。');
    await api.book({ ...slot, roomId: room.id, subject: subject.trim() });
    dialog.close();
    await navigate('mine', '预约已提交，请等待审批。');
  }, '#dialog-error');
  showDialog(`预约 ${room.name}`, details([
    ['时段', timeslot(slot)], ['人数', slot.attendeeCount],
  ]), form);
}

function table(container, columns, items, rowContent, emptyText) {
  if (!items.length) return empty(container, emptyText);
  const grid = element('table');
  const headings = grid.createTHead().insertRow();
  for (const title of columns) {
    const heading = element('th', title);
    heading.scope = 'col';
    headings.append(heading);
  }
  const body = grid.createTBody();
  for (const item of items) {
    const row = body.insertRow();
    for (const content of rowContent(item)) {
      row.insertCell().append(content);
    }
  }
  container.replaceChildren(grid);
}

function renderRecords(items) {
  table($('#record-list'), ['会议主题', '会议室', '日期与时段', '状态', '操作'], items,
    (item) => [item.subject, item.roomName, timeslot(item), element('span', statuses[item.status], `badge ${item.status}`),
      button('查看详情', async () => {
        const requestId = loadId;
        const reservation = await api.reservation(item.id);
        if (requestId === loadId) showReservation(reservation);
      })], '暂无符合条件的预约记录。');
}

function showReservation(item) {
  const content = [details([
    ['会议室', item.roomName], ['时段', timeslot(item)], ['人数', item.attendeeCount],
    ['预约状态', statuses[item.status]], ['提交时间', dateTime(item.createdAt)],
    ['审批时间', dateTime(item.reviewedAt)], ['驳回理由', item.rejectionReason],
    ['取消时间', dateTime(item.cancelledAt)],
    ['使用情况', usages[item.usageStatus] ?? (item.status === 'approved' ? '待登记' : '—')],
  ])];
  if (user.role === 'admin' && item.status === 'pending') content.push(reviewForm(item));
  if (user.role === 'admin' && item.status === 'approved' && isEnded(item)) content.push(usageForm(item));
  if (item.userId === user.id && item.status === 'approved' && !item.usageStatus) {
    content.push(confirmForm('取消预约', '取消后，该时段将重新开放预约。', () => api.cancel(item.id)));
  }
  showDialog(item.subject, ...content);
}

function reviewForm(item) {
  const form = element('form');
  const label = element('label', '审批结果');
  const decision = element('select');
  decision.name = 'decision';
  decision.add(new Option('通过', 'approved'));
  decision.add(new Option('驳回', 'rejected'));
  label.append(decision);
  const reasonLabel = element('label', '驳回理由');
  const reason = element('textarea');
  reason.name = 'rejectionReason';
  reasonLabel.append(reason);
  function syncDecision() {
    const rejected = decision.value === 'rejected';
    reasonLabel.hidden = !rejected;
    reason.disabled = !rejected;
    reason.required = rejected;
  }
  decision.addEventListener('change', syncDecision);
  syncDecision();
  const submit = element('button', '提交审批');
  submit.type = 'submit';
  form.append(label, reasonLabel, submit);
  onSubmit(form, async (values) => {
    if (values.decision === 'rejected' && !values.rejectionReason.trim()) throw new Error('请输入驳回理由。');
    await api.review(item.id, values);
    await finish('审批结果已保存。');
  }, '#dialog-error');
  return form;
}

function usageForm(item) {
  const form = element('form');
  const label = element('label', '登记使用情况');
  const select = element('select');
  select.name = 'usageStatus';
  select.required = true;
  select.add(new Option('请选择', ''));
  for (const [value, text] of Object.entries(usages)) select.add(new Option(text, value));
  select.value = item.usageStatus ?? '';
  label.append(select);
  const submit = element('button', '保存使用情况');
  submit.type = 'submit';
  form.append(label, submit);
  onSubmit(form, async (body) => {
    await api.usage(item.id, body);
    await finish('使用情况已保存。');
  }, '#dialog-error');
  return form;
}

async function finish(text) {
  dialog.close();
  await navigate(view, text);
}

function confirmForm(label, text, action) {
  const form = element('form');
  const submit = element('button', label, 'danger');
  submit.type = 'submit';
  form.append(element('p', text), submit);
  onSubmit(form, async () => {
    await action();
    await finish(`${label}成功。`);
  }, '#dialog-error');
  return form;
}

function renderManage(rooms) {
  table($('#manage-list'), ['会议室', '房号', '容纳人数', '面积', '用途', '操作'], rooms, (room) => {
    const actions = element('div', '', 'actions');
    actions.append(button('编辑', () => roomForm(room)), button('删除', () => {
      showDialog(`删除 ${room.name}`, confirmForm('删除会议室', '删除后，此会议室将从目录里移除，历史预约仍可查询。',
        () => api.deleteRoom(room.id)));
    }, 'danger'));
    return [room.name, room.roomNumber, String(room.capacity), `${room.area} ㎡`, room.purpose, actions];
  }, '暂无会议室。');
}

function renderRoomHistory(rooms) {
  table($('#manage-list'), ['会议室', '房号', '容纳人数', '面积', '用途', '状态', '创建时间', '删除时间'],
    rooms, (room) => {
      const deleted = Boolean(room.deletedAt || room.deleted);
      return [
        room.name, room.roomNumber, String(room.capacity), `${room.area} ㎡`, room.purpose,
        element('span', deleted ? '已删除' : '在用', deleted ? 'badge' : 'badge approved'),
        room.createdAt ? dateTime(room.createdAt) : '未记录',
        room.deletedAt ? dateTime(room.deletedAt) : (deleted ? '未记录' : '—'),
      ];
    }, '暂无会议室创建记录。');
}

function roomForm(room) {
  const form = $('#room-form-template').content.firstElementChild.cloneNode(true);
  if (room) {
    for (const field of form.querySelectorAll('input')) field.value = room[field.name];
  }
  onSubmit(form, async (values) => {
    const body = {
      name: values.name.trim(), roomNumber: values.roomNumber.trim(),
      capacity: Number(values.capacity), area: Number(values.area), purpose: values.purpose.trim(),
    };
    if (!body.name || !body.roomNumber || !body.purpose) throw new Error('请填写名称、房号和用途。');
    await api.saveRoom(room?.id, body);
    await finish('会议室已保存。');
  }, '#dialog-error');
  showDialog(room ? '编辑会议室' : '添加会议室', form);
}

async function navigate(next, notice = '') {
  const requestId = ++loadId;
  if (view !== next) {
    $('#status-filter').value = '';
    $('#usage-filter').value = '';
  }
  view = next;
  $('#page-title').textContent = titles[next];
  for (const page of document.querySelectorAll('[data-page]')) page.hidden = !page.dataset.page.split(' ').includes(next);
  for (const tab of document.querySelectorAll('[data-view]')) {
    if (tab.dataset.view === next) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  $('#usage-filter-label').hidden = next !== 'all';
  const container = $(next === 'rooms' ? '#room-list' : next === 'manage' ? '#manage-list' : '#record-list');
  message('#notice', notice);
  empty(container, '正在加载…');
  try {
    if (next === 'rooms') {
      const slot = criteria;
      $('#room-list-title').textContent = slot ? '可用会议室' : '所有会议室';
      $('#clear-search').hidden = !slot;
      const rooms = slot ? await api.available(slot) : await api.rooms();
      if (requestId === loadId) renderRooms(rooms, slot);
    } else if (next === 'manage') {
      const history = showRoomHistory;
      $('#manage-active').setAttribute('aria-pressed', String(!history));
      $('#manage-history').setAttribute('aria-pressed', String(history));
      $('#add-room').hidden = history;
      const rooms = history ? await api.roomHistory() : await api.rooms();
      if (requestId === loadId) {
        if (history) renderRoomHistory(rooms);
        else renderManage(rooms);
      }
    } else {
      const filters = { scope: next };
      if ($('#status-filter').value) filters.status = $('#status-filter').value;
      if (next === 'all' && $('#usage-filter').value) filters.usageStatus = $('#usage-filter').value;
      const items = await api.reservations(filters);
      if (requestId === loadId) renderRecords(items);
    }
  } catch (error) {
    if (requestId === loadId) empty(container, error.message);
  }
}

async function login(values) {
  user = await api.login({ ...values, role });
  $('#login-form').reset();
  $('#login').hidden = true;
  $('#workspace').hidden = false;
  $('#logout').hidden = false;
  $('#identity').textContent = user.role === 'admin' ? '会议室管理员' : '预约用户';
  for (const control of document.querySelectorAll('[data-admin]')) control.hidden = user.role !== 'admin';
  await navigate('rooms');
}

$('#login-title').textContent = role === 'admin' ? '会议室管理员登录' : '预约用户登录';
$('#mode-label').textContent = demo ? '演示模式 · 数据保存在此浏览器' : '接口模式';
$('#mode-link').href = demo ? `?mode=api&role=${role}` : `?role=${role}`;
$('#mode-link').textContent = demo ? '切换到接口模式' : '切换到演示模式';
for (const entry of ['user', 'admin']) {
  const link = $(`#${entry}-entry`);
  link.href = `?role=${entry}${demo ? '' : '&mode=api'}`;
  if (entry === role) link.setAttribute('aria-current', 'page');
}
$('#demo-login').hidden = !demo;
$('#demo-login').addEventListener('click', (event) =>
  run(event.currentTarget, () => {
    const { username, password } = demoAccounts[role];
    return login({ username, password });
  }, '#login-error'));
onSubmit($('#login-form'), login, '#login-error');

$('#logout').addEventListener('click', (event) => run(event.currentTarget, async () => {
  await api.logout();
  ++loadId;
  user = undefined;
  criteria = null;
  showRoomHistory = false;
  $('#workspace').hidden = true;
  $('#logout').hidden = true;
  $('#login').hidden = false;
}, '#notice'));

for (const tab of document.querySelectorAll('[data-view]')) {
  tab.addEventListener('click', () => navigate(tab.dataset.view));
}
$('#status-filter').addEventListener('change', () => navigate(view));
$('#usage-filter').addEventListener('change', () => navigate(view));
$('#close-dialog').addEventListener('click', () => dialog.close());
$('#add-room').addEventListener('click', () => roomForm());
$('#manage-active').addEventListener('click', () => {
  showRoomHistory = false;
  navigate('manage');
});
$('#manage-history').addEventListener('click', () => {
  showRoomHistory = true;
  navigate('manage');
});
$('#clear-search').addEventListener('click', () => {
  criteria = null;
  navigate('rooms');
});

const dateInput = searchForm.elements.namedItem('meetingDate');
dateInput.value = localDate();
const startInput = searchForm.elements.namedItem('startHour');
const endInput = searchForm.elements.namedItem('endHour');
for (let value = 0; value <= 24; value += 1) {
  if (value < 24) startInput.add(new Option(hour(value), value));
  if (value > 0) endInput.add(new Option(hour(value), value));
}
startInput.value = '9';
endInput.value = '10';
onSubmit(searchForm, async (values) => {
  const startHour = Number(values.startHour);
  const endHour = Number(values.endHour);
  if (endHour <= startHour) throw new Error('结束时间必须晚于开始时间。');
  criteria = { meetingDate: values.meetingDate, startHour, endHour, attendeeCount: Number(values.attendeeCount) };
  await navigate('rooms');
}, '#notice');
